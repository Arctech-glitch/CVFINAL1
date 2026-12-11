import { randomUUID } from 'node:crypto';
import { AuthVerificationError, requireVerifiedEmail } from './firebase-auth-verify.mjs';
import { createFirestoreClient, FirestoreServiceError } from './firestore-rest.mjs';
import {
  isValidFirestoreDocId,
  sanitizeCVObject,
  sanitizeExtractedData,
  scrubSensitiveIdentifiers,
  ValidationError,
} from './sanitize.mjs';

export class OwnershipError extends Error {
  constructor(message = 'You do not have permission to access this record.') {
    super(message);
    this.name = 'OwnershipError';
    this.status = 403;
    this.code = 'ownership/forbidden';
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Requested record was not found.', code = 'firestore/not-found') {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
    this.code = code;
  }
}

function generateServerRecordId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function deriveProfileName(verifiedUser, requestedName) {
  const cleaned = scrubSensitiveIdentifiers(requestedName ?? '', 120);
  if (cleaned) return cleaned;
  const fromToken = scrubSensitiveIdentifiers(verifiedUser.name || '', 120);
  if (fromToken) return fromToken;
  const emailPrefix = String(verifiedUser.email || '').split('@')[0] || 'CVForge User';
  return scrubSensitiveIdentifiers(emailPrefix, 120) || 'CVForge User';
}

function assertOwner(doc, verifiedUid, notFoundMessage, notFoundCode) {
  if (!doc) {
    throw new NotFoundError(notFoundMessage, notFoundCode);
  }
  if (doc.userId !== verifiedUid) {
    throw new NotFoundError(notFoundMessage, notFoundCode);
  }
  return doc;
}

function sortIsoDescending(items, field) {
  return [...items].sort((a, b) => {
    const ta = Date.parse(a?.[field] || '') || 0;
    const tb = Date.parse(b?.[field] || '') || 0;
    return tb - ta;
  });
}

/**
 * Syncs or retrieves users/{uid} following docs/firebase-contract.md:
 * Required: name, email, createdAt
 * Optional: status, role (display-only; never client-writable, never grants authorization)
 */
export async function syncUserProfile(verifiedUser, body = {}, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  const uid = verifiedUser.uid;
  if (!isValidFirestoreDocId(uid)) {
    throw new ValidationError('Invalid authenticated UID format.', 400, 'validation/invalid-uid');
  }

  const existing = await store.getDocument('users', uid);
  const resolvedName =
    body?.name !== undefined
      ? deriveProfileName(verifiedUser, body.name)
      : existing?.name || deriveProfileName(verifiedUser, '');
  const resolvedEmail = String(verifiedUser.email || existing?.email || '').trim();
  if (!resolvedEmail) {
    throw new ValidationError('Verified account email is required.', 400, 'validation/missing-email');
  }

  if (!existing) {
    return store.createDocument(
      'users',
      uid,
      {
        name: resolvedName,
        email: resolvedEmail,
        status: 'active',
      },
      ['createdAt']
    );
  }

  // Update only name and email; preserve createdAt, status, and any existing display-only role
  return store.updateDocument(
    'users',
    uid,
    {
      name: resolvedName,
      email: resolvedEmail,
    },
    ['name', 'email'],
    []
  );
}

export async function getUserProfile(verifiedUser, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  const existing = await store.getDocument('users', verifiedUser.uid);
  if (existing) return existing;
  return syncUserProfile(verifiedUser, {}, store);
}

/**
 * Saved CVs: cvs/{id}
 * Required: userId, cvData, templateId, createdAt, updatedAt
 * Optional: extractionId (string | null), status (string)
 */
export async function listUserCVs(verifiedUser, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  const docs = await store.queryByOwner('cvs', verifiedUser.uid, 50);
  // Defensive double-filter on userId
  const owned = docs.filter((d) => d.userId === verifiedUser.uid);
  return sortIsoDescending(owned, 'updatedAt');
}

export async function getUserCV(verifiedUser, cvId, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  if (!isValidFirestoreDocId(cvId)) {
    throw new ValidationError('Invalid CV ID.', 400, 'validation/invalid-cv-id');
  }
  const doc = await store.getDocument('cvs', cvId);
  return assertOwner(doc, verifiedUser.uid, 'Saved CV not found.', 'cv/not-found');
}

async function resolveVerifiedExtractionLink(verifiedUid, rawExtractionId, store) {
  if (rawExtractionId === null || rawExtractionId === undefined || rawExtractionId === '') {
    return null;
  }
  const extId = String(rawExtractionId).trim();
  if (!isValidFirestoreDocId(extId)) {
    throw new ValidationError('Invalid extractionId format.', 400, 'validation/invalid-extraction-id');
  }
  const extDoc = await store.getDocument('extractions', extId);
  assertOwner(extDoc, verifiedUid, 'Linked extraction record not found.', 'extraction/not-found');
  return extId;
}

export async function createUserCV(verifiedUser, body = {}, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  const newCvId = generateServerRecordId('cv');
  const cvData = sanitizeCVObject(body.cvData, { forcedId: newCvId });
  const extractionId = await resolveVerifiedExtractionLink(
    verifiedUser.uid,
    body.extractionId,
    store
  );

  return store.createCVWithAllowance(
    verifiedUser.uid,
    newCvId,
    {
      userId: verifiedUser.uid,
      cvData,
      templateId: cvData.templateId,
      extractionId,
      status: 'saved',
    }
  );
}

export async function updateUserCV(verifiedUser, cvId, body = {}, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  if (!isValidFirestoreDocId(cvId)) {
    throw new ValidationError('Invalid CV ID.', 400, 'validation/invalid-cv-id');
  }

  const existing = await store.getDocument('cvs', cvId);
  assertOwner(existing, verifiedUser.uid, 'Saved CV not found.', 'cv/not-found');

  const cvData = sanitizeCVObject(body.cvData, { forcedId: cvId });
  const extractionId = existing.extractionId ?? null;

  return store.updateDocument(
    'cvs',
    cvId,
    {
      cvData,
      templateId: cvData.templateId,
      extractionId,
      status: 'saved',
    },
    ['cvData', 'templateId', 'extractionId', 'status'],
    ['updatedAt']
  );
}

export async function deleteUserCV(verifiedUser, cvId, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  if (!isValidFirestoreDocId(cvId)) {
    throw new ValidationError('Invalid CV ID.', 400, 'validation/invalid-cv-id');
  }

  const existing = await store.getDocument('cvs', cvId);
  assertOwner(existing, verifiedUser.uid, 'Saved CV not found.', 'cv/not-found');
  await store.deleteDocument('cvs', cvId);
  return { deleted: true, id: cvId };
}

/**
 * Sanitized Extractions: extractions/{id}
 * Subject to EXPLICIT user consent (consentAccepted === true).
 * Required: userId, extractedData, status, createdAt
 * Optional: reviewedData, model, promptVersionId, documentCategory, durationMs
 */
export async function createConsentedExtraction(
  verifiedUser,
  body = {},
  store = createFirestoreClient()
) {
  requireVerifiedEmail(verifiedUser);

  if (body?.consentAccepted !== true) {
    throw new ValidationError(
      'Explicit user consent is required before persisting extracted information.',
      400,
      'consent/required'
    );
  }

  const extractedData = sanitizeExtractedData(body.extractedData);
  const reviewedData =
    body.reviewedData && typeof body.reviewedData === 'object'
      ? sanitizeCVObject(body.reviewedData, { stripPhoto: true })
      : undefined;

  const documentCategory = body.documentCategory
    ? scrubSensitiveIdentifiers(body.documentCategory, 120)
    : undefined;

  let durationMs;
  if (body.durationMs !== undefined && body.durationMs !== null) {
    const num = Number(body.durationMs);
    if (Number.isFinite(num) && num >= 0 && num <= 600_000) {
      durationMs = Math.round(num);
    }
  }

  const newExtractionId = generateServerRecordId('ext');
  const fields = {
    userId: verifiedUser.uid,
    extractedData,
    status: reviewedData ? 'reviewed' : 'extracted',
    promptVersionId: 'untracked-client',
    ...(reviewedData ? { reviewedData } : {}),
    ...(documentCategory ? { documentCategory } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
  };

  return store.createDocument('extractions', newExtractionId, fields, ['createdAt']);
}

export async function updateConsentedExtractionReview(
  verifiedUser,
  extractionId,
  body = {},
  store = createFirestoreClient()
) {
  requireVerifiedEmail(verifiedUser);

  if (body?.consentAccepted !== true) {
    throw new ValidationError(
      'Explicit user consent is required before updating extracted information.',
      400,
      'consent/required'
    );
  }

  if (!isValidFirestoreDocId(extractionId)) {
    throw new ValidationError('Invalid extraction ID.', 400, 'validation/invalid-extraction-id');
  }

  const existing = await store.getDocument('extractions', extractionId);
  assertOwner(existing, verifiedUser.uid, 'Extraction record not found.', 'extraction/not-found');

  const reviewedData = sanitizeCVObject(body.reviewedData, { stripPhoto: true });

  return store.updateDocument(
    'extractions',
    extractionId,
    {
      reviewedData,
      status: 'reviewed',
    },
    ['reviewedData', 'status'],
    []
  );
}

export async function listUserExtractions(verifiedUser, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  const docs = await store.queryByOwner('extractions', verifiedUser.uid, 30);
  const owned = docs.filter((d) => d.userId === verifiedUser.uid);
  return sortIsoDescending(owned, 'createdAt');
}

export async function getUserExtraction(verifiedUser, extractionId, store = createFirestoreClient()) {
  requireVerifiedEmail(verifiedUser);
  if (!isValidFirestoreDocId(extractionId)) {
    throw new ValidationError('Invalid extraction ID.', 400, 'validation/invalid-extraction-id');
  }
  const doc = await store.getDocument('extractions', extractionId);
  return assertOwner(doc, verifiedUser.uid, 'Extraction record not found.', 'extraction/not-found');
}

import { HttpError } from './cf-security.mjs';

export function mapStage2Error(err) {
  if(err instanceof HttpError && Number.isInteger(err.status) && err.status>=400 && err.status<500){
    return {status:err.status,body:{error:err.message,code:'security/request-denied'}};
  }
  if (
    err instanceof AuthVerificationError ||
    err instanceof ValidationError ||
    err instanceof OwnershipError ||
    err instanceof NotFoundError ||
    err instanceof FirestoreServiceError
  ) {
    return {
      status: err.status || 500,
      body: { error: err.message, code: err.code || 'error' },
    };
  }
  return {
    status: 500,
    body: { error: 'Cloud Firestore request could not be completed.', code: 'server/internal-error' },
  };
}
