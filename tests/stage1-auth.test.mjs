import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { Duplex } from 'node:stream';
import { createSign, generateKeyPairSync, X509Certificate } from 'node:crypto';

import { EXPECTED_FIREBASE_PROJECT_ID, getPublicAuthConfig } from '../lib/firebase-config.mjs';
import {
  AuthVerificationError,
  clearCertCacheForTesting,
  extractBearerToken,
  requireVerifiedEmail,
  verifyFirebaseIdToken,
} from '../lib/firebase-auth-verify.mjs';
import authConfigHandler from '../lib/api/auth-config.mjs';
import authSessionHandler from '../lib/api/auth-session.mjs';
import {
  EXPECTED_PROJECT_ID,
  FIREBASE_WEB_SDK_VERSION,
  mapFirebaseAuthError,
} from '../public/js/auth.js';
import {
  DEFAULT_CV_DATA,
  mapBackendExtractToCVData,
  normalizeCVData,
} from '../public/js/state.js';

// --- Minimal ASN.1 DER helper to mint genuine RSA-2048 X.509 certificates for offline cryptographic tests ---
function derLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derNode(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derGeneralizedTime(date) {
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const str =
    `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derNode(0x18, Buffer.from(str, 'ascii'));
}

function createSelfSignedRsaCert({ notBefore, notAfter }) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });

  // sha256WithRSAEncryption (1.2.840.113549.1.1.11) + NULL
  const algId = derNode(
    0x30,
    Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00])
  );
  // CN=securetoken.system.gserviceaccount.com
  const cnOid = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]);
  const cnVal = derNode(0x0c, Buffer.from('securetoken.system.gserviceaccount.com', 'utf8'));
  const name = derNode(0x30, derNode(0x31, derNode(0x30, Buffer.concat([cnOid, cnVal]))));

  const version = derNode(0xa0, Buffer.from([0x02, 0x01, 0x02]));
  const serial = Buffer.from([0x02, 0x01, 0x01]);
  const validity = derNode(
    0x30,
    Buffer.concat([derGeneralizedTime(notBefore), derGeneralizedTime(notAfter)])
  );

  const tbs = derNode(
    0x30,
    Buffer.concat([version, serial, algId, name, validity, name, spkiDer])
  );

  const signer = createSign('RSA-SHA256');
  signer.update(tbs);
  signer.end();
  const sig = signer.sign(privateKey);
  const sigBitString = derNode(0x03, Buffer.concat([Buffer.from([0x00]), sig]));

  const certDer = derNode(0x30, Buffer.concat([tbs, algId, sigBitString]));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  // Sanity check that Node's OpenSSL X509Certificate parser accepts it
  const parsed = new X509Certificate(certPem);
  assert.ok(parsed.publicKey);

  return { privateKey, certPem };
}

function signJwt(header, payload, privateKey) {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${h}.${p}`;
  const s = createSign('RSA-SHA256').update(input).end().sign(privateKey).toString('base64url');
  return `${input}.${s}`;
}

const FIXED_NOW_MS = Date.UTC(2026, 11, 3, 0, 0, 0);
const FIXED_NOW_SEC = Math.floor(FIXED_NOW_MS / 1000);

const primarySigner = createSelfSignedRsaCert({
  notBefore: new Date(FIXED_NOW_MS - 86400_000),
  notAfter: new Date(FIXED_NOW_MS + 86400_000),
});
const attackerSigner = createSelfSignedRsaCert({
  notBefore: new Date(FIXED_NOW_MS - 86400_000),
  notAfter: new Date(FIXED_NOW_MS + 86400_000),
});
const expiredCertSigner = createSelfSignedRsaCert({
  notBefore: new Date(FIXED_NOW_MS - 172800_000),
  notAfter: new Date(FIXED_NOW_MS - 3600_000),
});

function makeValidPayload(overrides = {}) {
  return {
    iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
    aud: EXPECTED_FIREBASE_PROJECT_ID,
    sub: 'uid-alice-123',
    user_id: 'uid-alice-123',
    email: 'alice@example.com',
    email_verified: true,
    name: 'Alice Example',
    auth_time: FIXED_NOW_SEC - 120,
    iat: FIXED_NOW_SEC - 120,
    exp: FIXED_NOW_SEC + 3480,
    firebase: { sign_in_provider: 'password' },
    ...overrides,
  };
}

function makeMockFetch({ certsMap, lookupResponse, onCertsFetch } = {}) {
  return async (url) => {
    const u = String(url);
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      if (onCertsFetch) onCertsFetch();
      const map = typeof certsMap === 'function' ? certsMap() : certsMap || { 'kid-1': primarySigner.certPem };
      return new Response(JSON.stringify(map), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
      });
    }
    if (u.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const result = lookupResponse || {
        status: 200,
        body: {
          users: [
            {
              localId: 'uid-alice-123',
              email: 'alice@example.com',
              emailVerified: true,
              displayName: 'Alice Example',
              disabled: false,
              validSince: String(FIXED_NOW_SEC - 600),
              providerUserInfo: [{ providerId: 'password' }],
            },
          ],
        },
      };
      return new Response(JSON.stringify(result.body), {
        status: result.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };
}

const TEST_ENV = {
  FIREBASE_PROJECT_ID: 'cvforge-2c4c1',
  FIREBASE_WEB_API_KEY: 'AIzaSyTestPublicWebKeyPlaceholder',
  FIREBASE_SERVICE_ACCOUNT_B64: 'SHOULD_NEVER_APPEAR_IN_PUBLIC_CONFIG',
  GEMINI_API_KEY: 'SHOULD_NEVER_APPEAR_IN_PUBLIC_CONFIG',
};

test('getPublicAuthConfig returns exact CvForge-Web public config and never leaks secrets', async () => {
  const unconfigured = getPublicAuthConfig({});
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.firebaseConfig, undefined);

  const configured = getPublicAuthConfig(TEST_ENV);
  assert.equal(configured.configured, true);
  assert.deepEqual(configured.firebaseConfig, {
    apiKey: 'AIzaSyTestPublicWebKeyPlaceholder',
    authDomain: 'cvforge-2c4c1.firebaseapp.com',
    projectId: 'cvforge-2c4c1',
    messagingSenderId: '905499661877',
    appId: '1:905499661877:web:11a39ae9bf39b33c09037c',
  });
  const serialized = JSON.stringify(configured);
  assert.equal(serialized.includes('SHOULD_NEVER_APPEAR_IN_PUBLIC_CONFIG'), false);
  assert.equal(serialized.includes('storageBucket'), false);

  const mismatch = getPublicAuthConfig({
    FIREBASE_PROJECT_ID: 'wrong-project',
    FIREBASE_WEB_API_KEY: 'AIzaSyTest',
  });
  assert.equal(mismatch.configured, false);
  assert.ok(mismatch.error);
});

test('auth-config Netlify function enforces GET and Cache-Control: no-store', async () => {
  const postRes = await authConfigHandler(new Request('http://localhost/api/auth-config', { method: 'POST' }));
  assert.equal(postRes.status, 405);

  const getRes = await authConfigHandler(new Request('http://localhost/api/auth-config', { method: 'GET' }));
  assert.equal(getRes.headers.get('cache-control'), 'no-store');
  assert.ok([200, 503].includes(getRes.status));
});

test('verifyFirebaseIdToken succeeds for cryptographically valid, active, non-revoked token', async () => {
  clearCertCacheForTesting();
  const token = signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, makeValidPayload(), primarySigner.privateKey);
  const user = await verifyFirebaseIdToken(`Bearer ${token}`, {
    env: TEST_ENV,
    fetchImpl: makeMockFetch(),
    nowMs: FIXED_NOW_MS,
  });

  assert.equal(user.uid, 'uid-alice-123');
  assert.equal(user.email, 'alice@example.com');
  assert.equal(user.emailVerified, true);
  assert.equal(user.name, 'Alice Example');
  assert.equal(user.signInProvider, 'password');
  assert.doesNotThrow(() => requireVerifiedEmail(user));
});

test('verifyFirebaseIdToken distinguishes unverified email accounts and requireVerifiedEmail enforces verification', async () => {
  clearCertCacheForTesting();
  const token = signJwt(
    { alg: 'RS256', kid: 'kid-1', typ: 'JWT' },
    makeValidPayload({ email_verified: false }),
    primarySigner.privateKey
  );
  const user = await verifyFirebaseIdToken(`Bearer ${token}`, {
    env: TEST_ENV,
    nowMs: FIXED_NOW_MS,
    fetchImpl: makeMockFetch({
      lookupResponse: {
        status: 200,
        body: {
          users: [
            {
              localId: 'uid-alice-123',
              email: 'alice@example.com',
              emailVerified: false,
              displayName: 'Alice Unverified',
              disabled: false,
              validSince: String(FIXED_NOW_SEC - 600),
            },
          ],
        },
      },
    }),
  });

  assert.equal(user.emailVerified, false);
  assert.throws(
    () => requireVerifiedEmail(user),
    (err) => err instanceof AuthVerificationError && err.status === 403 && err.code === 'auth/email-not-verified'
  );
});

test('verifyFirebaseIdToken rejects forged or tampered tokens even when claims look valid', async () => {
  clearCertCacheForTesting();
  // Signed by attacker key, not Google's cert
  const forged = signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, makeValidPayload(), attackerSigner.privateKey);
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`Bearer ${forged}`, {
        env: TEST_ENV,
        fetchImpl: makeMockFetch(),
        nowMs: FIXED_NOW_MS,
      }),
    (err) => err instanceof AuthVerificationError && err.status === 401 && err.code === 'auth/invalid-signature'
  );

  // Validly signed token whose payload is subsequently mutated
  const valid = signJwt({ alg: 'RS256', kid: 'kid-1', typ: 'JWT' }, makeValidPayload(), primarySigner.privateKey);
  const [h, , s] = valid.split('.');
  const mutatedPayload = Buffer.from(JSON.stringify(makeValidPayload({ sub: 'uid-admin-spoof', user_id: 'uid-admin-spoof' }))).toString('base64url');
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`Bearer ${h}.${mutatedPayload}.${s}`, {
        env: TEST_ENV,
        fetchImpl: makeMockFetch(),
        nowMs: FIXED_NOW_MS,
      }),
    (err) => err instanceof AuthVerificationError && err.status === 401 && err.code === 'auth/invalid-signature'
  );
});

test('verifyFirebaseIdToken rejects alg:none, wrong audience, wrong issuer, and expired tokens', async () => {
  clearCertCacheForTesting();
  const noneAlg = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'kid-1' })).toString('base64url')}.${Buffer.from(JSON.stringify(makeValidPayload())).toString('base64url')}.sig`;
  await assert.rejects(
    () => verifyFirebaseIdToken(`Bearer ${noneAlg}`, { env: TEST_ENV, fetchImpl: makeMockFetch(), nowMs: FIXED_NOW_MS }),
    (err) => err.status === 401 && err.code === 'auth/invalid-header'
  );

  const wrongAud = signJwt(
    { alg: 'RS256', kid: 'kid-1' },
    makeValidPayload({ aud: 'another-firebase-project' }),
    primarySigner.privateKey
  );
  await assert.rejects(
    () => verifyFirebaseIdToken(`Bearer ${wrongAud}`, { env: TEST_ENV, fetchImpl: makeMockFetch(), nowMs: FIXED_NOW_MS }),
    (err) => err.status === 401 && err.code === 'auth/invalid-audience'
  );

  const wrongIss = signJwt(
    { alg: 'RS256', kid: 'kid-1' },
    makeValidPayload({ iss: 'https://securetoken.google.com/another-firebase-project' }),
    primarySigner.privateKey
  );
  await assert.rejects(
    () => verifyFirebaseIdToken(`Bearer ${wrongIss}`, { env: TEST_ENV, fetchImpl: makeMockFetch(), nowMs: FIXED_NOW_MS }),
    (err) => err.status === 401 && err.code === 'auth/invalid-issuer'
  );

  const expired = signJwt(
    { alg: 'RS256', kid: 'kid-1' },
    makeValidPayload({ exp: FIXED_NOW_SEC - 1 }),
    primarySigner.privateKey
  );
  await assert.rejects(
    () => verifyFirebaseIdToken(`Bearer ${expired}`, { env: TEST_ENV, fetchImpl: makeMockFetch(), nowMs: FIXED_NOW_MS }),
    (err) => err.status === 401 && err.code === 'auth/id-token-expired'
  );
});

test('verifyFirebaseIdToken enforces disabled-account and validSince token revocation checks', async () => {
  clearCertCacheForTesting();
  const token = signJwt({ alg: 'RS256', kid: 'kid-1' }, makeValidPayload(), primarySigner.privateKey);

  // Disabled account -> 403
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`Bearer ${token}`, {
        env: TEST_ENV,
        nowMs: FIXED_NOW_MS,
        fetchImpl: makeMockFetch({
          lookupResponse: {
            status: 200,
            body: {
              users: [
                {
                  localId: 'uid-alice-123',
                  email: 'alice@example.com',
                  emailVerified: true,
                  disabled: true,
                  validSince: String(FIXED_NOW_SEC - 600),
                },
              ],
            },
          },
        }),
      }),
    (err) => err.status === 403 && err.code === 'auth/user-disabled'
  );

  // Revoked session (validSince newer than token iat/auth_time) -> 401
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`Bearer ${token}`, {
        env: TEST_ENV,
        nowMs: FIXED_NOW_MS,
        fetchImpl: makeMockFetch({
          lookupResponse: {
            status: 200,
            body: {
              users: [
                {
                  localId: 'uid-alice-123',
                  email: 'alice@example.com',
                  emailVerified: true,
                  disabled: false,
                  validSince: String(FIXED_NOW_SEC - 10), // token iat/auth_time was FIXED_NOW_SEC - 120
                },
              ],
            },
          },
        }),
      }),
    (err) => err.status === 401 && err.code === 'auth/id-token-revoked'
  );
});

test('verifyFirebaseIdToken handles key rotation cache refresh and rejects expired signing certs', async () => {
  clearCertCacheForTesting();
  let certFetchCount = 0;
  let rotated = false;
  const fetchImpl = makeMockFetch({
    onCertsFetch: () => {
      certFetchCount += 1;
    },
    certsMap: () =>
      rotated
        ? { 'kid-rotated': primarySigner.certPem }
        : { 'kid-old': attackerSigner.certPem },
  });

  // Prime cache with kid-old
  const oldToken = signJwt({ alg: 'RS256', kid: 'kid-old' }, makeValidPayload(), attackerSigner.privateKey);
  await verifyFirebaseIdToken(`Bearer ${oldToken}`, { env: TEST_ENV, fetchImpl, nowMs: FIXED_NOW_MS });
  assert.equal(certFetchCount, 1);

  // Rotate key to kid-rotated; verifier should refresh once and succeed
  rotated = true;
  const rotatedToken = signJwt({ alg: 'RS256', kid: 'kid-rotated' }, makeValidPayload(), primarySigner.privateKey);
  const user = await verifyFirebaseIdToken(`Bearer ${rotatedToken}`, { env: TEST_ENV, fetchImpl, nowMs: FIXED_NOW_MS });
  assert.equal(user.uid, 'uid-alice-123');
  assert.equal(certFetchCount, 2);

  // Expired X.509 certificate rejected
  const expiredCertToken = signJwt({ alg: 'RS256', kid: 'kid-exp' }, makeValidPayload(), expiredCertSigner.privateKey);
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(`Bearer ${expiredCertToken}`, {
        env: TEST_ENV,
        nowMs: FIXED_NOW_MS,
        certsOverride: { 'kid-exp': expiredCertSigner.certPem },
        fetchImpl: makeMockFetch(),
      }),
    (err) => err.status === 401 && err.code === 'auth/expired-cert'
  );
});

test('auth-session Netlify function verifies full Bearer token flow end-to-end and rejects missing headers', async () => {
  const postRes = await authSessionHandler(new Request('http://localhost/api/auth-session', { method: 'POST' }));
  assert.equal(postRes.status, 405);

  const origEnvKey = process.env.FIREBASE_WEB_API_KEY;
  const origEnvProj = process.env.FIREBASE_PROJECT_ID;
  const origFetch = globalThis.fetch;

  try {
    process.env.FIREBASE_PROJECT_ID = 'cvforge-2c4c1';
    process.env.FIREBASE_WEB_API_KEY = 'AIzaSyTestPublicWebKeyPlaceholder';
    clearCertCacheForTesting();
    const realNowMs = Date.now();
    const realNowSec = Math.floor(realNowMs / 1000);
    const liveCert = createSelfSignedRsaCert({
      notBefore: new Date(realNowMs - 3600_000),
      notAfter: new Date(realNowMs + 3600_000),
    });
    globalThis.fetch = makeMockFetch({
      certsMap: { 'kid-live': liveCert.certPem },
      lookupResponse: {
        status: 200,
        body: {
          users: [
            {
              localId: 'uid-alice-123',
              email: 'alice@example.com',
              emailVerified: true,
              displayName: 'Alice Example',
              disabled: false,
              validSince: String(realNowSec - 600),
              providerUserInfo: [{ providerId: 'google.com' }],
            },
          ],
        },
      },
    });

    const missingHeaderRes = await authSessionHandler(
      new Request('http://localhost/api/auth-session', { method: 'GET' })
    );
    assert.equal(missingHeaderRes.status, 401);
    const missingBody = await missingHeaderRes.json();
    assert.equal(missingBody.authenticated, false);
    assert.equal(missingBody.code, 'auth/missing-token');

    const validToken = signJwt(
      { alg: 'RS256', kid: 'kid-live', typ: 'JWT' },
      makeValidPayload({
        auth_time: realNowSec - 60,
        iat: realNowSec - 60,
        exp: realNowSec + 3540,
        firebase: { sign_in_provider: 'google.com' },
      }),
      liveCert.privateKey
    );

    const okRes = await authSessionHandler(
      new Request('http://localhost/api/auth-session', {
        method: 'GET',
        headers: { Authorization: `Bearer ${validToken}` },
      })
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okBody = await okRes.json();
    assert.equal(okBody.authenticated, true);
    assert.equal(okBody.user.uid, 'uid-alice-123');
    assert.equal(okBody.user.emailVerified, true);
    assert.equal(okBody.user.signInProvider, 'google.com');
  } finally {
    globalThis.fetch = origFetch;
    if (origEnvKey === undefined) delete process.env.FIREBASE_WEB_API_KEY;
    else process.env.FIREBASE_WEB_API_KEY = origEnvKey;
    if (origEnvProj === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = origEnvProj;
  }
});

test('Frontend auth constants and guest CV state helpers preserve safeguards and compatibility', () => {
  assert.match(FIREBASE_WEB_SDK_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(FIREBASE_WEB_SDK_VERSION, '11.6.0');
  assert.equal(EXPECTED_PROJECT_ID, 'cvforge-2c4c1');
  assert.match(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }), /not yet authorized/i);

  // Guest CV state normalization and backend extract mapping remain intact
  const normalized = normalizeCVData(DEFAULT_CV_DATA);
  assert.equal(normalized.templateId, 'silicon-modern');
  assert.ok(Array.isArray(normalized.experience) && normalized.experience.length > 0);

  const mapped = mapBackendExtractToCVData(
    {
      name: 'Riya Patel',
      title: 'Frontend Engineer',
      email: 'riya@example.com',
      skills: 'JavaScript, HTML, CSS',
      education: [{ degree: 'B.Tech', institution: 'IIT', year: '2024', score: '9.1 CGPA' }],
    },
    'nordic-minimal'
  );
  assert.equal(mapped.personal.fullName, 'Riya Patel');
  assert.equal(mapped.templateId, 'nordic-minimal');
  assert.deepEqual(mapped.skills, ['JavaScript', 'HTML', 'CSS']);
});

test('Cloudflare-only runtime protects auth and extraction routes', async () => {
  for(const file of ['server.js','netlify.toml','netlify']) assert.equal(existsSync(new URL('../'+file,import.meta.url)),false);
  const {onRequest}=await import('../functions/api/[[path]].js');
  const env={FIREBASE_PROJECT_ID:'cvforge-2c4c1',FIREBASE_WEB_API_KEY:'AIzaSySyntheticTestWebApiKey'};
  const send=(path,method='GET')=>onRequest({request:new Request('http://localhost'+path,{method}),env});
  const config=await send('/api/auth-config');
  assert.equal(config.status,200);
  assert.equal(config.headers.get('cache-control'),'no-store');
  assert.equal((await config.json()).firebaseConfig.projectId,'cvforge-2c4c1');
  assert.equal((await send('/api/auth-session')).status,401);
  assert.equal((await send('/api/extract','POST')).status,401);
  assert.equal((await send('/api/admin')).status,401);
  assert.equal((await send('/api/nonexistent')).status,404);
});
