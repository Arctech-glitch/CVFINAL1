import { AuthVerificationError, verifyFirebaseIdToken } from '../../lib/firebase-auth-verify.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export default async function authSession(request) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed. Use GET.' }, 405);
  }

  const authHeader = request.headers.get('authorization') || '';
  try {
    const user = await verifyFirebaseIdToken(authHeader, { env: process.env });
    return json({ authenticated: true, user }, 200);
  } catch (err) {
    if (err instanceof AuthVerificationError) {
      return json({ authenticated: false, error: err.message, code: err.code }, err.status);
    }
    return json({ authenticated: false, error: 'Authentication verification failed.' }, 500);
  }
}
