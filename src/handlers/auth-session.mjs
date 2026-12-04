import { AuthVerificationError, verifyFirebaseIdToken } from '../../lib/firebase-auth-verify.mjs';
import { resolveRuntimeEnv } from './env.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export async function handleAuthSessionRequest(request, options = {}) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed. Use GET.' }, 405);
  }

  const env = resolveRuntimeEnv(options.env);
  const authHeader = request.headers.get('authorization') || '';
  try {
    const user = await verifyFirebaseIdToken(authHeader, {
      env,
      ...(options.authOptions || {}),
    });
    return json({ authenticated: true, user }, 200);
  } catch (err) {
    if (err instanceof AuthVerificationError) {
      return json({ authenticated: false, error: err.message, code: err.code }, err.status);
    }
    return json({ authenticated: false, error: 'Authentication verification failed.' }, 500);
  }
}

export default async function authSessionHandler(request, options = {}) {
  return handleAuthSessionRequest(request, options);
}
