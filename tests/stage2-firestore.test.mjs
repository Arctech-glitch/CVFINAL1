import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createSign, generateKeyPairSync, X509Certificate } from 'node:crypto';

import { EXPECTED_FIREBASE_PROJECT_ID } from '../lib/firebase-config.mjs';
import { clearCertCacheForTesting } from '../lib/firebase-auth-verify.mjs';
import {
  clearTokenCacheForTesting,
  createFirestoreClient,
  decodeFirestoreFields,
  encodeFirestoreFields,
} from '../lib/firestore-rest.mjs';
import {
  sanitizeCVObject,
  sanitizeExtractedData,
  scrubSensitiveIdentifiers,
} from '../lib/sanitize.mjs';
import { handleUserRequest } from '../netlify/functions/user.mjs';
import { handleCvsRequest } from '../netlify/functions/cvs.mjs';
import { handleExtractionsRequest } from '../netlify/functions/extractions.mjs';
import { DEFAULT_CV_DATA } from '../public/js/state.js';

// --- RSA X.509 & JWT test helpers ---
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
function createTestIdTokenSigner() {
  const now = Date.now();
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const algId = derNode(
    0x30,
    Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b, 0x05, 0x00])
  );
  const cnOid = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]);
  const cnVal = derNode(0x0c, Buffer.from('securetoken.system.gserviceaccount.com', 'utf8'));
  const name = derNode(0x30, derNode(0x31, derNode(0x30, Buffer.concat([cnOid, cnVal]))));
  const version = derNode(0xa0, Buffer.from([0x02, 0x01, 0x02]));
  const serial = Buffer.from([0x02, 0x01, 0x01]);
  const validity = derNode(
    0x30,
    Buffer.concat([
      derGeneralizedTime(new Date(now - 3600_000)),
      derGeneralizedTime(new Date(now + 86400_000)),
    ])
  );
  const tbs = derNode(0x30, Buffer.concat([version, serial, algId, name, validity, name, spkiDer]));
  const sig = createSign('RSA-SHA256').update(tbs).end().sign(privateKey);
  const certDer = derNode(
    0x30,
    Buffer.concat([tbs, algId, derNode(0x03, Buffer.concat([Buffer.from([0x00]), sig]))])
  );
  const certPem = `-----BEGIN CERTIFICATE-----\n${certDer.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  assert.ok(new X509Certificate(certPem).publicKey);
  return { privateKey, certPem };
}

const tokenSigner = createTestIdTokenSigner();
const serviceAccountKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT_B64 = Buffer.from(
  JSON.stringify({
    type: 'service_account',
    project_id: EXPECTED_FIREBASE_PROJECT_ID,
    private_key_id: 'sa-key-1',
    private_key: serviceAccountKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    client_email: 'cvforge-server@cvforge-2c4c1.iam.gserviceaccount.com',
    token_uri: 'https://oauth2.googleapis.com/token',
  }),
  'utf8'
).toString('base64');

const TEST_ENV = {
  FIREBASE_PROJECT_ID: 'cvforge-2c4c1',
  FIREBASE_WEB_API_KEY: 'AIzaSyStage2TestWebKey',
  FIREBASE_SERVICE_ACCOUNT_B64: SERVICE_ACCOUNT_B64,
};

function mintUserToken({ uid, email, name = 'Test User', emailVerified = true }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'stage2-kid', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${EXPECTED_FIREBASE_PROJECT_ID}`,
      aud: EXPECTED_FIREBASE_PROJECT_ID,
      sub: uid,
      user_id: uid,
      email,
      email_verified: emailVerified,
      name,
      auth_time: nowSec - 30,
      iat: nowSec - 30,
      exp: nowSec + 3570,
      firebase: { sign_in_provider: 'password' },
    })
  ).toString('base64url');
  const sig = createSign('RSA-SHA256')
    .update(`${header}.${payload}`)
    .end()
    .sign(tokenSigner.privateKey)
    .toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeAuthOptions(directory) {
  return {
    certsOverride: { 'stage2-kid': tokenSigner.certPem },
    fetchImpl: async (url, init) => {
      const u = String(url);
      if (u.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
        const { idToken } = JSON.parse(init.body);
        const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
        const acct = directory[payload.sub];
        if (!acct) {
          return new Response(JSON.stringify({ error: { message: 'USER_NOT_FOUND' } }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            users: [
              {
                localId: payload.sub,
                email: acct.email,
                emailVerified: acct.emailVerified,
                displayName: acct.name,
                disabled: Boolean(acct.disabled),
                validSince: '1000',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected auth fetch: ${u}`);
    },
  };
}

/**
 * In-memory mock implementing the exact createFirestoreClient interface
 * to test domain contract, ownership, immutability, and server timestamps.
 */
function createMemoryFirestoreStore(seed = {}) {
  const collections = structuredClone(seed);
  let clockCounter = 1;
  const nextIso = () => new Date(Date.UTC(2026, 11, 3, 2, 0, clockCounter++)).toISOString();

  return {
    collections,
    async getDocument(collection, docId) {
      const doc = collections[collection]?.[docId];
      return doc ? structuredClone({ id: docId, ...doc }) : null;
    },
    async createDocument(collection, docId, fieldsObj, serverTimestampFields = []) {
      collections[collection] ||= {};
      if (collections[collection][docId]) {
        throw new Error('Already exists');
      }
      const record = structuredClone(fieldsObj);
      const ts = nextIso();
      for (const f of serverTimestampFields) {
        record[f] = ts;
      }
      collections[collection][docId] = record;
      return structuredClone({ id: docId, ...record });
    },
    async updateDocument(collection, docId, fieldsObj, fieldPathsToUpdate, serverTimestampFields = []) {
      const existing = collections[collection]?.[docId];
      if (!existing) throw new Error('Not found');
      for (const path of fieldPathsToUpdate) {
        existing[path] = structuredClone(fieldsObj[path]);
      }
      const ts = nextIso();
      for (const f of serverTimestampFields) {
        existing[f] = ts;
      }
      return structuredClone({ id: docId, ...existing });
    },
    async deleteDocument(collection, docId) {
      if (collections[collection]) {
        delete collections[collection][docId];
      }
      return true;
    },
    async queryByOwner(collection, userId, limit = 50) {
      const map = collections[collection] || {};
      return Object.entries(map)
        .filter(([, v]) => v.userId === userId)
        .slice(0, limit)
        .map(([id, v]) => structuredClone({ id, ...v }));
    },
  };
}

test('Sanitizer scrubs Aadhaar, PAN, labelled government IDs, and unknown properties while keeping CV facts intact', () => {
  assert.equal(
    scrubSensitiveIdentifiers('PAN: ABCDE1234F | Aadhaar: 2345 6789 0123 | Passport: J8374651 | B.Tech 9.2 CGPA'),
    'PAN: [REDACTED_PAN] | Aadhaar: [REDACTED_AADHAAR] | [REDACTED_ID] | B.Tech 9.2 CGPA'
  );
  assert.equal(
    scrubSensitiveIdentifiers('Unlabelled numbers 3456 7890 1234 and ZYXWV9876K here'),
    'Unlabelled numbers [REDACTED_AADHAAR] and [REDACTED_PAN] here'
  );

  const sanitizedExt = sanitizeExtractedData({
    name: 'Aarav Mehta',
    title: 'Backend Engineer',
    email: 'aarav@example.com',
    phone: '+91 98765 43210',
    location: 'Bengaluru',
    summary: 'Built scalable APIs. PAN ABCDE1234F and 4567 8901 2345.',
    skills: ['Node.js', 'PostgreSQL'],
    education: [{ degree: 'B.E.', institution: 'VTU', year: '2022', score: '8.8 CGPA', rawBlob: 'DROP_ME' }],
    rawPrompt: 'MUST_NOT_PERSIST',
    inline_data: { data: 'BASE64_DOC_BYTES' },
    aadhaarNumber: '234567890123',
  });

  assert.equal(sanitizedExt.name, 'Aarav Mehta');
  assert.equal(sanitizedExt.phone, '+91 98765 43210');
  assert.match(sanitizedExt.summary, /\[REDACTED_PAN\]/);
  assert.match(sanitizedExt.summary, /\[REDACTED_AADHAAR\]/);
  assert.equal('rawPrompt' in sanitizedExt, false);
  assert.equal('inline_data' in sanitizedExt, false);
  assert.equal('aadhaarNumber' in sanitizedExt, false);
  assert.equal('rawBlob' in sanitizedExt.education[0], false);

  // Aadhaar accidentally placed in phone without '+' prefix is scrubbed out
  const extWithAadhaarPhone = sanitizeExtractedData({
    name: 'Test',
    phone: '2345 6789 0123',
  });
  assert.equal(extWithAadhaarPhone.phone, '');

  // sanitizeCVObject strips unsafe photo URLs and strips photo completely when stripPhoto: true
  const sampleWithJsPhoto = structuredClone(DEFAULT_CV_DATA);
  sampleWithJsPhoto.personal.photo = { url: 'javascript:alert(1)', shape: 'circle' };
  const cleanCv = sanitizeCVObject(sampleWithJsPhoto);
  assert.equal(cleanCv.personal.photo, undefined);

  const sampleWithDataPhoto = structuredClone(DEFAULT_CV_DATA);
  sampleWithDataPhoto.personal.photo = {
    url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    shape: 'circle',
  };
  const cvKeepPhoto = sanitizeCVObject(sampleWithDataPhoto, { stripPhoto: false });
  assert.ok(cvKeepPhoto.personal.photo?.url.startsWith('data:image/png;base64,'));
  const cvStripPhoto = sanitizeCVObject(sampleWithDataPhoto, { stripPhoto: true });
  assert.equal(cvStripPhoto.personal.photo, undefined);
});

test('Firestore REST client signs OAuth2 JWT assertion, encodes/decodes values, and executes atomic commits', async () => {
  clearTokenCacheForTesting();
  const roundTrip = decodeFirestoreFields(
    encodeFirestoreFields({
      userId: 'u1',
      count: 3,
      ratio: 1.25,
      active: true,
      empty: null,
      tags: ['a', 'b'],
      nested: { title: 'Engineer' },
    })
  );
  assert.deepEqual(roundTrip, {
    userId: 'u1',
    count: 3,
    ratio: 1.25,
    active: true,
    empty: null,
    tags: ['a', 'b'],
    nested: { title: 'Engineer' },
  });

  let oauthCalled = 0;
  let commitPayload = null;

  const client = createFirestoreClient({
    env: TEST_ENV,
    fetchImpl: async (url, init) => {
      const u = String(url);
      if (u === 'https://oauth2.googleapis.com/token') {
        oauthCalled += 1;
        assert.match(init.body, /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/);
        return new Response(JSON.stringify({ access_token: 'ya29.mock-sa-token', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.endsWith('/documents:commit')) {
        assert.equal(init.headers.Authorization, 'Bearer ya29.mock-sa-token');
        commitPayload = JSON.parse(init.body);
        return new Response(JSON.stringify({ writeResults: [{}] }), { status: 200 });
      }
      if (u.endsWith('/documents/users/uid-1')) {
        return new Response(
          JSON.stringify({
            name: 'projects/cvforge-2c4c1/databases/(default)/documents/users/uid-1',
            fields: {
              name: { stringValue: 'Priya' },
              email: { stringValue: 'priya@example.com' },
              status: { stringValue: 'active' },
              createdAt: { timestampValue: '2026-12-03T02:00:00.000Z' },
            },
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected Firestore REST URL: ${u}`);
    },
  });

  const created = await client.createDocument(
    'users',
    'uid-1',
    { name: 'Priya', email: 'priya@example.com', status: 'active' },
    ['createdAt']
  );

  assert.equal(oauthCalled, 1);
  assert.equal(commitPayload.writes[0].currentDocument.exists, false);
  assert.deepEqual(commitPayload.writes[0].updateTransforms, [
    { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
  ]);
  assert.equal(created.id, 'uid-1');
  assert.equal(created.name, 'Priya');

  // Missing FIREBASE_SERVICE_ACCOUNT_B64 fails with 503 without leaking secrets
  const unconfiguredClient = createFirestoreClient({ env: { FIREBASE_PROJECT_ID: 'cvforge-2c4c1' } });
  await assert.rejects(
    () => unconfiguredClient.getDocument('users', 'uid-1'),
    (err) => err.status === 503 && err.code === 'firestore/not-configured'
  );
});

test('/api/user creates and updates profile, enforces email verification, and ignores client role/uid spoofing', async () => {
  clearCertCacheForTesting();
  const directory = {
    'uid-alice': { email: 'alice@example.com', name: 'Alice', emailVerified: true },
    'uid-unverified': { email: 'unv@example.com', name: 'Unverified', emailVerified: false },
  };
  const authOptions = makeAuthOptions(directory);
  const store = createMemoryFirestoreStore({
    users: {
      'uid-preexisting': {
        name: 'Existing User',
        email: 'existing@example.com',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'active',
        role: 'reviewer-badge', // Display-only field already in Firestore
      },
    },
  });
  directory['uid-preexisting'] = {
    email: 'existing@example.com',
    name: 'Existing User',
    emailVerified: true,
  };

  // Unverified user rejected with 403
  const unvToken = mintUserToken({
    uid: 'uid-unverified',
    email: 'unv@example.com',
    emailVerified: false,
  });
  const unvRes = await handleUserRequest(
    new Request('http://localhost/api/user', {
      method: 'POST',
      headers: { Authorization: `Bearer ${unvToken}` },
      body: JSON.stringify({ name: 'Unverified' }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(unvRes.status, 403);
  assert.equal((await unvRes.json()).code, 'auth/email-not-verified');

  // Verified user attempting to inject role:'admin' and spoof uid/email -> ignored!
  const aliceToken = mintUserToken({ uid: 'uid-alice', email: 'alice@example.com', name: 'Alice' });
  const createRes = await handleUserRequest(
    new Request('http://localhost/api/user', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        name: 'Alice Sharma',
        role: 'admin',
        uid: 'uid-victim',
        email: 'spoof@example.com',
      }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(createRes.status, 200);
  const { profile } = await createRes.json();
  assert.equal(profile.id, 'uid-alice');
  assert.equal(profile.name, 'Alice Sharma');
  assert.equal(profile.email, 'alice@example.com');
  assert.equal(profile.status, 'active');
  assert.ok(profile.createdAt);
  assert.equal('role' in profile, false);

  // Pre-existing user update preserves createdAt and display-only role without overwriting them
  const preToken = mintUserToken({ uid: 'uid-preexisting', email: 'existing@example.com' });
  const updRes = await handleUserRequest(
    new Request('http://localhost/api/user', {
      method: 'POST',
      headers: { Authorization: `Bearer ${preToken}` },
      body: JSON.stringify({ name: 'Updated Name', role: 'superadmin' }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(updRes.status, 200);
  const updatedProfile = (await updRes.json()).profile;
  assert.equal(updatedProfile.name, 'Updated Name');
  assert.equal(updatedProfile.createdAt, '2026-01-01T00:00:00.000Z');
  assert.equal(updatedProfile.role, 'reviewer-badge');
});

test('/api/cvs supports multiple CVs per user and strictly blocks cross-user read, update, and delete', async () => {
  clearCertCacheForTesting();
  const directory = {
    'uid-alice': { email: 'alice@example.com', name: 'Alice', emailVerified: true },
    'uid-bob': { email: 'bob@example.com', name: 'Bob', emailVerified: true },
  };
  const authOptions = makeAuthOptions(directory);
  const store = createMemoryFirestoreStore();

  const aliceToken = mintUserToken({ uid: 'uid-alice', email: 'alice@example.com' });
  const bobToken = mintUserToken({ uid: 'uid-bob', email: 'bob@example.com' });

  // Alice saves two distinct CVs (even if both started from default-cv locally, server generates unique IDs)
  const cvPayload1 = structuredClone(DEFAULT_CV_DATA);
  cvPayload1.title = 'Alice Platform CV';
  const res1 = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({ cvData: cvPayload1 }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(res1.status, 201);
  const cv1 = (await res1.json()).cv;

  const cvPayload2 = structuredClone(DEFAULT_CV_DATA);
  cvPayload2.title = 'Alice Backend CV';
  cvPayload2.templateId = 'nordic-minimal';
  const res2 = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({ cvData: cvPayload2 }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(res2.status, 201);
  const cv2 = (await res2.json()).cv;
  assert.notEqual(cv1.id, cv2.id);
  assert.equal(cv1.userId, 'uid-alice');
  assert.equal(cv2.templateId, 'nordic-minimal');

  // Alice lists her CVs -> sees both, newest first
  const listAlice = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'GET',
      headers: { Authorization: `Bearer ${aliceToken}` },
    }),
    { env: TEST_ENV, store, authOptions }
  );
  const aliceCvs = (await listAlice.json()).cvs;
  assert.equal(aliceCvs.length, 2);
  assert.equal(aliceCvs[0].id, cv2.id);

  // Bob lists his CVs -> sees 0 (complete data isolation)
  const listBob = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'GET',
      headers: { Authorization: `Bearer ${bobToken}` },
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal((await listBob.json()).cvs.length, 0);

  // Bob tries GET, PUT, and DELETE on Alice's cv1 -> all rejected with 403 ownership/forbidden
  const bobGet = await handleCvsRequest(
    new Request(`http://localhost/api/cvs?id=${cv1.id}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${bobToken}` },
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(bobGet.status, 403);
  assert.equal((await bobGet.json()).code, 'ownership/forbidden');

  const bobPut = await handleCvsRequest(
    new Request(`http://localhost/api/cvs?id=${cv1.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: JSON.stringify({ cvData: cvPayload1 }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(bobPut.status, 403);

  const bobDel = await handleCvsRequest(
    new Request(`http://localhost/api/cvs?id=${cv1.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bobToken}` },
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(bobDel.status, 403);

  // Alice updates cv1 -> createdAt stays immutable, updatedAt advances, title updates
  const origCreatedAt = cv1.createdAt;
  cvPayload1.title = 'Alice Principal CV v2';
  const alicePut = await handleCvsRequest(
    new Request(`http://localhost/api/cvs?id=${cv1.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({ cvData: cvPayload1 }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(alicePut.status, 200);
  const updatedCv1 = (await alicePut.json()).cv;
  assert.equal(updatedCv1.cvData.title, 'Alice Principal CV v2');
  assert.equal(updatedCv1.createdAt, origCreatedAt);
  assert.notEqual(updatedCv1.updatedAt, origCreatedAt);

  // Alice deletes cv1 -> succeeds
  const aliceDel = await handleCvsRequest(
    new Request(`http://localhost/api/cvs?id=${cv1.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${aliceToken}` },
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(aliceDel.status, 200);
  assert.equal((await store.getDocument('cvs', cv1.id)), null);
});

test('/api/extractions enforces explicit consent, sanitizes PII, updates reviewedData, and links to saved CVs', async () => {
  clearCertCacheForTesting();
  const directory = {
    'uid-alice': { email: 'alice@example.com', name: 'Alice', emailVerified: true },
    'uid-bob': { email: 'bob@example.com', name: 'Bob', emailVerified: true },
  };
  const authOptions = makeAuthOptions(directory);
  const store = createMemoryFirestoreStore();
  const aliceToken = mintUserToken({ uid: 'uid-alice', email: 'alice@example.com' });
  const bobToken = mintUserToken({ uid: 'uid-bob', email: 'bob@example.com' });

  const rawExtract = {
    name: 'Alice Verma',
    title: 'Data Engineer',
    email: 'alice@example.com',
    summary: 'Experienced engineer. Aadhaar: 2345 6789 0123, PAN: ABCDE1234F.',
    skills: 'Python, Spark',
    rawDocumentPrompt: 'SHOULD_BE_STRIPPED',
  };

  // Declined / missing consent -> 400 consent/required and zero Firestore records written
  const declinedRes = await handleExtractionsRequest(
    new Request('http://localhost/api/extractions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        consentAccepted: false,
        extractedData: rawExtract,
      }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(declinedRes.status, 400);
  assert.equal((await declinedRes.json()).code, 'consent/required');
  assert.equal(Object.keys(store.collections.extractions || {}).length, 0);

  // Accepted explicit consent -> 201 with sanitized extractedData and promptVersionId: 'builtin'
  const consentedRes = await handleExtractionsRequest(
    new Request('http://localhost/api/extractions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({
        consentAccepted: true,
        extractedData: rawExtract,
        documentCategory: 'resume, education',
        durationMs: 1840,
      }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(consentedRes.status, 201);
  const extRecord = (await consentedRes.json()).extraction;
  assert.equal(extRecord.userId, 'uid-alice');
  assert.equal(extRecord.status, 'extracted');
  assert.equal(extRecord.promptVersionId, 'untracked-client');
  assert.equal(extRecord.documentCategory, 'resume, education');
  assert.equal(extRecord.durationMs, 1840);
  assert.equal('rawDocumentPrompt' in extRecord.extractedData, false);
  assert.equal(extRecord.extractedData.summary.includes('2345 6789 0123'), false);
  assert.equal(extRecord.extractedData.summary.includes('ABCDE1234F'), false);

  // Bob cannot read or PATCH Alice's extraction, nor link Alice's extractionId to Bob's CV
  const bobPatch = await handleExtractionsRequest(
    new Request(`http://localhost/api/extractions?id=${extRecord.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: JSON.stringify({ consentAccepted: true, reviewedData: DEFAULT_CV_DATA }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(bobPatch.status, 403);

  const bobCrossLinkCv = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}` },
      body: JSON.stringify({ cvData: DEFAULT_CV_DATA, extractionId: extRecord.id }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(bobCrossLinkCv.status, 403);

  // Alice updates reviewedData and then saves a CV linked to extRecord.id
  const alicePatch = await handleExtractionsRequest(
    new Request(`http://localhost/api/extractions?id=${extRecord.id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({ consentAccepted: true, reviewedData: DEFAULT_CV_DATA }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(alicePatch.status, 200);
  assert.equal((await alicePatch.json()).extraction.status, 'reviewed');

  const aliceLinkedCvRes = await handleCvsRequest(
    new Request('http://localhost/api/cvs', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
      body: JSON.stringify({ cvData: DEFAULT_CV_DATA, extractionId: extRecord.id }),
    }),
    { env: TEST_ENV, store, authOptions }
  );
  assert.equal(aliceLinkedCvRes.status, 201);
  assert.equal((await aliceLinkedCvRes.json()).cv.extractionId, extRecord.id);
});

test('Stage 2 boundaries: proposed firestore.rules, zero storage dependencies, and protected files unchanged', () => {
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.equal(/allow\s+read,\s*write:\s*if\s+true/i.test(rules), false);
  assert.match(rules, /match \/users\/\{uid\}/);
  assert.match(rules, /match \/cvs\/\{cvId\}/);
  assert.match(rules, /match \/extractions\/\{extractionId\}/);
  assert.match(rules, /match \/prompt_versions\/\{versionId\}/);
  assert.match(rules, /match \/app_config\/\{configId\}/);
  assert.match(rules, /match \/audit_logs\/\{logId\}/);
  assert.match(rules, /match \/extraction_logs\/\{logId\}/);
  assert.equal(/match \/documents\//.test(rules), false);

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['dotenv', 'express', 'mammoth', 'multer']);

  // Verify protected files have zero Git diff on feature/firebase-r2
  const protectedFiles = [
    'netlify/functions/extract.mjs',
    'public/js/pages/editor.js',
    'public/js/pages/marketing.js',
    'public/js/templates.js',
    'public/js/renderer.js',
    'public/styles/cv-renderer.css',
    'public/styles/tokens.css',
  ];
  const diffOut = execFileSync('git', ['diff', '--name-only', '--', ...protectedFiles], {
    cwd: process.cwd(),
    encoding: 'utf8',
  }).trim();
  assert.equal(diffOut, '');
});
