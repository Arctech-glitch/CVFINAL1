import { createVerify, X509Certificate } from 'node:crypto';
import { EXPECTED_FIREBASE_PROJECT_ID } from './firebase-config.mjs';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const IDENTITY_TOOLKIT_LOOKUP_URL =
  'https://identitytoolkit.googleapis.com/v1/accounts:lookup';

const MAX_TOKEN_LENGTH = 16384;
const CLOCK_SKEW_SECONDS = 30;
const DEFAULT_CERT_TTL_MS = 300 * 1000;
const MAX_CERT_TTL_MS = 3600 * 1000;

let cachedCerts = null;
let cachedCertsExpiresAt = 0;

export class AuthVerificationError extends Error {
  constructor(message, status = 401, code = 'auth/unauthorized') {
    super(message);
    this.name = 'AuthVerificationError';
    this.status = status;
    this.code = code;
  }
}

export function clearCertCacheForTesting() {
  cachedCerts = null;
  cachedCertsExpiresAt = 0;
}

export function extractBearerToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') {
    throw new AuthVerificationError('Missing Authorization header.', 401, 'auth/missing-token');
  }
  const trimmed = authHeader.trim();
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match) {
    throw new AuthVerificationError(
      'Authorization header must use Bearer <token> format.',
      401,
      'auth/invalid-header'
    );
  }
  const token = match[1];
  if (token.length > MAX_TOKEN_LENGTH) {
    throw new AuthVerificationError('Token exceeds maximum allowed size.', 401, 'auth/invalid-token');
  }
  return token;
}

function decodeJwtJsonPart(segment, label) {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new AuthVerificationError(`Malformed JWT ${label}.`, 401, 'auth/malformed-token');
  }
  try {
    const jsonText = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Not a JSON object');
    }
    return parsed;
  } catch {
    throw new AuthVerificationError(`Invalid JWT ${label}.`, 401, 'auth/malformed-token');
  }
}

function parseMaxAgeMs(cacheControlHeader) {
  if (!cacheControlHeader) return DEFAULT_CERT_TTL_MS;
  const match = /max-age=(\d+)/i.exec(cacheControlHeader);
  if (!match) return DEFAULT_CERT_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_CERT_TTL_MS;
  return Math.min(seconds * 1000, MAX_CERT_TTL_MS);
}

async function fetchGooglePublicCerts(fetchImpl, nowMs, forceRefresh = false) {
  if (!forceRefresh && cachedCerts && nowMs < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  let response;
  try {
    response = await fetchImpl(GOOGLE_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new AuthVerificationError(
      'Unable to reach Google signing certificate endpoint.',
      503,
      'auth/cert-fetch-failed'
    );
  }

  if (!response.ok) {
    throw new AuthVerificationError(
      'Failed to load Google signing certificates.',
      503,
      'auth/cert-fetch-failed'
    );
  }

  let certs;
  try {
    certs = await response.json();
  } catch {
    throw new AuthVerificationError(
      'Invalid certificate payload from signing endpoint.',
      503,
      'auth/cert-fetch-failed'
    );
  }

  if (!certs || typeof certs !== 'object' || Array.isArray(certs)) {
    throw new AuthVerificationError(
      'Malformed signing certificates map.',
      503,
      'auth/cert-fetch-failed'
    );
  }

  const ttlMs = parseMaxAgeMs(response.headers?.get?.('cache-control'));
  cachedCerts = certs;
  cachedCertsExpiresAt = nowMs + ttlMs;
  return certs;
}

function verifyRs256Signature(signingInput, encodedSignature, certPem, nowMs) {
  if (!encodedSignature || !/^[A-Za-z0-9_-]+$/.test(encodedSignature)) {
    throw new AuthVerificationError('Malformed JWT signature.', 401, 'auth/invalid-signature');
  }

  let x509;
  try {
    x509 = new X509Certificate(certPem);
  } catch {
    throw new AuthVerificationError('Invalid signing certificate.', 503, 'auth/invalid-cert');
  }

  const validFromMs = Date.parse(x509.validFrom);
  const validToMs = Date.parse(x509.validTo);
  if (
    (Number.isFinite(validFromMs) && nowMs + CLOCK_SKEW_SECONDS * 1000 < validFromMs) ||
    (Number.isFinite(validToMs) && nowMs - CLOCK_SKEW_SECONDS * 1000 > validToMs)
  ) {
    throw new AuthVerificationError('Signing certificate is outside validity window.', 401, 'auth/expired-cert');
  }

  const signatureBuffer = Buffer.from(encodedSignature, 'base64url');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(signingInput);
  verifier.end();

  const valid = verifier.verify(x509.publicKey, signatureBuffer);
  if (!valid) {
    throw new AuthVerificationError(
      'Cryptographic signature verification failed.',
      401,
      'auth/invalid-signature'
    );
  }
}

function validateFirebaseClaims(payload, expectedProjectId, nowSec) {
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;

  if (payload.aud !== expectedProjectId) {
    throw new AuthVerificationError('Invalid token audience.', 401, 'auth/invalid-audience');
  }

  if (payload.iss !== expectedIssuer) {
    throw new AuthVerificationError('Invalid token issuer.', 401, 'auth/invalid-issuer');
  }

  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new AuthVerificationError('Invalid token subject.', 401, 'auth/invalid-subject');
  }

  if (payload.user_id !== undefined && payload.user_id !== payload.sub) {
    throw new AuthVerificationError('Token user_id claim mismatch.', 401, 'auth/invalid-subject');
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    throw new AuthVerificationError('Firebase ID token has expired.', 401, 'auth/id-token-expired');
  }

  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat > nowSec + CLOCK_SKEW_SECONDS
  ) {
    throw new AuthVerificationError('Invalid token issued-at timestamp.', 401, 'auth/invalid-iat');
  }

  if (
    typeof payload.auth_time !== 'number' ||
    !Number.isFinite(payload.auth_time) ||
    payload.auth_time > nowSec + CLOCK_SKEW_SECONDS
  ) {
    throw new AuthVerificationError('Invalid token auth_time claim.', 401, 'auth/invalid-auth-time');
  }
}

async function lookupAccountState(idToken, apiKey, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(
      `${IDENTITY_TOOLKIT_LOOKUP_URL}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(10000),
      }
    );
  } catch {
    throw new AuthVerificationError(
      'Unable to reach Firebase Authentication verification service.',
      503,
      'auth/lookup-unavailable'
    );
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const errMsg = String(body?.error?.message || '');
    if (
      response.status === 400 &&
      (errMsg.includes('INVALID_ID_TOKEN') ||
        errMsg.includes('TOKEN_EXPIRED') ||
        errMsg.includes('USER_NOT_FOUND') ||
        errMsg.includes('CREDENTIAL_TOO_OLD_LOGIN_AGAIN'))
    ) {
      throw new AuthVerificationError(
        'Session is invalid or expired. Please sign in again.',
        401,
        'auth/invalid-session'
      );
    }
    if (errMsg.includes('USER_DISABLED')) {
      throw new AuthVerificationError(
        'This user account has been disabled.',
        403,
        'auth/user-disabled'
      );
    }
    throw new AuthVerificationError(
      'Authentication verification service failed.',
      503,
      'auth/lookup-failed'
    );
  }

  const userRecord = Array.isArray(body?.users) ? body.users[0] : null;
  if (!userRecord || typeof userRecord.localId !== 'string') {
    throw new AuthVerificationError('Authenticated user record not found.', 401, 'auth/user-not-found');
  }
  return userRecord;
}

/**
 * Cryptographically verifies a Firebase ID token (RS256 against Google Secure Token X.509 certs),
 * validates audience/issuer/subject/expiry/auth_time for project cvforge-2c4c1,
 * and checks live account disabled + token revocation (validSince) via Google Identity Toolkit.
 */
export async function verifyFirebaseIdToken(authHeaderOrToken, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const nowMs = typeof options.nowMs === 'number' ? options.nowMs : Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  const configuredProjectId = String(env.FIREBASE_PROJECT_ID || EXPECTED_FIREBASE_PROJECT_ID).trim();
  if (configuredProjectId !== EXPECTED_FIREBASE_PROJECT_ID) {
    throw new AuthVerificationError(
      'Server Firebase project configuration mismatch.',
      503,
      'auth/project-mismatch'
    );
  }

  const apiKey = String(env.FIREBASE_WEB_API_KEY || '').trim();
  if (!apiKey) {
    throw new AuthVerificationError(
      'Firebase Authentication is not configured on the server.',
      503,
      'auth/not-configured'
    );
  }

  const rawInput = typeof authHeaderOrToken === 'string' ? authHeaderOrToken.trim() : '';
  if (!rawInput) {
    throw new AuthVerificationError('Missing Authorization header.', 401, 'auth/missing-token');
  }

  const idToken =
    options.allowRawToken && !/^Bearer\b/i.test(rawInput)
      ? rawInput
      : extractBearerToken(rawInput);

  const segments = idToken.split('.');
  if (segments.length !== 3) {
    throw new AuthVerificationError('JWT must contain 3 segments.', 401, 'auth/malformed-token');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = segments;
  const header = decodeJwtJsonPart(encodedHeader, 'header');
  const payload = decodeJwtJsonPart(encodedPayload, 'payload');

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new AuthVerificationError(
      'Unsupported JWT algorithm or missing key ID.',
      401,
      'auth/invalid-header'
    );
  }

  // Validate claims first, then enforce cryptographic RS256 verification before trusting any claim.
  validateFirebaseClaims(payload, EXPECTED_FIREBASE_PROJECT_ID, nowSec);

  let certs = options.certsOverride || (await fetchGooglePublicCerts(fetchImpl, nowMs, false));
  let certPem = certs[header.kid];
  if (!certPem && !options.certsOverride) {
    certs = await fetchGooglePublicCerts(fetchImpl, nowMs, true);
    certPem = certs[header.kid];
  }

  if (!certPem || typeof certPem !== 'string') {
    throw new AuthVerificationError(
      'Unknown signing key ID for Firebase ID token.',
      401,
      'auth/unknown-kid'
    );
  }

  verifyRs256Signature(`${encodedHeader}.${encodedPayload}`, encodedSignature, certPem, nowMs);

  // Live Identity Toolkit lookup for disabled-account and session-revocation (validSince) enforcement
  const userRecord = await lookupAccountState(idToken, apiKey, fetchImpl);

  if (userRecord.localId !== payload.sub) {
    throw new AuthVerificationError('Token subject does not match account.', 401, 'auth/uid-mismatch');
  }

  if (userRecord.disabled === true) {
    throw new AuthVerificationError(
      'This user account has been disabled.',
      403,
      'auth/user-disabled'
    );
  }

  const validSinceSec = Number(userRecord.validSince);
  if (
    Number.isFinite(validSinceSec) &&
    validSinceSec > 0 &&
    (payload.auth_time < validSinceSec || payload.iat < validSinceSec)
  ) {
    throw new AuthVerificationError(
      'Session has been revoked. Please sign in again.',
      401,
      'auth/id-token-revoked'
    );
  }

  const providerFromClaim = payload.firebase?.sign_in_provider;
  const providerFromLookup = Array.isArray(userRecord.providerUserInfo)
    ? userRecord.providerUserInfo[0]?.providerId
    : undefined;

  return {
    uid: payload.sub,
    email: String(userRecord.email || payload.email || ''),
    emailVerified: Boolean(userRecord.emailVerified),
    name: String(userRecord.displayName || payload.name || ''),
    signInProvider: String(providerFromClaim || providerFromLookup || 'unknown'),
    issuedAt: payload.iat,
    expiresAt: payload.exp,
    authTime: payload.auth_time,
    secondFactor: typeof payload.firebase?.sign_in_second_factor === 'string' && !!payload.firebase.sign_in_second_factor,
  };
}

export function requireVerifiedEmail(verifiedUser) {
  if (!verifiedUser?.emailVerified) {
    throw new AuthVerificationError(
      'Please verify your email address before using cloud features.',
      403,
      'auth/email-not-verified'
    );
  }
  return verifiedUser;
}
