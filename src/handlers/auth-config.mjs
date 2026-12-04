import { getPublicAuthConfig } from '../../lib/firebase-config.mjs';
import { resolveRuntimeEnv } from './env.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export async function handleAuthConfigRequest(request, options = {}) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed. Use GET.' }, 405);
  }
  const env = resolveRuntimeEnv(options.env);
  const result = getPublicAuthConfig(env);
  if (result.error) {
    return json({ configured: false, error: result.error }, 503);
  }
  return json(result, 200);
}

export default async function authConfigHandler(request, options = {}) {
  return handleAuthConfigRequest(request, options);
}
