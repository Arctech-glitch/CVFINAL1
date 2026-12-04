import { verifyFirebaseIdToken } from '../../lib/firebase-auth-verify.mjs';
import { createFirestoreClient } from '../../lib/firestore-rest.mjs';
import {
  createConsentedExtraction,
  getUserExtraction,
  listUserExtractions,
  mapStage2Error,
  updateConsentedExtractionReview,
} from '../../lib/firestore-service.mjs';
import { ValidationError } from '../../lib/sanitize.mjs';
import { resolveRuntimeEnv } from './env.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

async function parseJsonBody(request) {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    return parsed;
  } catch {
    throw new ValidationError('Invalid JSON request body.', 400, 'validation/invalid-json');
  }
}

export async function handleExtractionsRequest(request, options = {}) {
  const env = resolveRuntimeEnv(options.env);
  const store = options.store || createFirestoreClient({ env, fetchImpl: options.firestoreFetchImpl });

  if (!['GET', 'POST', 'PATCH'].includes(request.method)) {
    return json({ error: 'Method not allowed.', code: 'http/method-not-allowed' }, 405);
  }

  try {
    const verifiedUser = await verifyFirebaseIdToken(
      request.headers.get('authorization') || '',
      { env, ...(options.authOptions || {}) }
    );

    const url = new URL(request.url);
    const id = (url.searchParams.get('id') || '').trim();

    if (request.method === 'GET') {
      if (id) {
        const extraction = await getUserExtraction(verifiedUser, id, store);
        return json({ extraction }, 200);
      }
      const extractions = await listUserExtractions(verifiedUser, store);
      return json({ extractions }, 200);
    }

    if (request.method === 'POST') {
      const body = await parseJsonBody(request);
      const extraction = await createConsentedExtraction(verifiedUser, body, store);
      return json({ extraction }, 201);
    }

    if (request.method === 'PATCH') {
      if (!id) {
        throw new ValidationError(
          'Query parameter id is required for updating reviewed extraction data.',
          400,
          'validation/missing-id'
        );
      }
      const body = await parseJsonBody(request);
      const extraction = await updateConsentedExtractionReview(verifiedUser, id, body, store);
      return json({ extraction }, 200);
    }

    return json({ error: 'Method not allowed.' }, 405);
  } catch (err) {
    const mapped = mapStage2Error(err);
    return json(mapped.body, mapped.status);
  }
}

export default async function extractionsHandler(request, options = {}) {
  return handleExtractionsRequest(request, options);
}
