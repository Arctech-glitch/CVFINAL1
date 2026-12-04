import { verifyFirebaseIdToken } from '../../lib/firebase-auth-verify.mjs';
import { createFirestoreClient } from '../../lib/firestore-rest.mjs';
import {
  getUserProfile,
  mapStage2Error,
  syncUserProfile,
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

export async function handleUserRequest(request, options = {}) {
  const env = resolveRuntimeEnv(options.env);
  const store = options.store || createFirestoreClient({ env, fetchImpl: options.firestoreFetchImpl });

  if (!['GET', 'POST', 'PUT', 'PATCH'].includes(request.method)) {
    return json({ error: 'Method not allowed.', code: 'http/method-not-allowed' }, 405);
  }

  try {
    const verifiedUser = await verifyFirebaseIdToken(
      request.headers.get('authorization') || '',
      { env, ...(options.authOptions || {}) }
    );

    if (request.method === 'GET') {
      const profile = await getUserProfile(verifiedUser, store);
      return json({ profile }, 200);
    }

    const body = await parseJsonBody(request);
    const profile = await syncUserProfile(verifiedUser, body, store);
    return json({ profile }, 200);
  } catch (err) {
    const mapped = mapStage2Error(err);
    return json(mapped.body, mapped.status);
  }
}

export default async function userHandler(request, options = {}) {
  return handleUserRequest(request, options);
}
