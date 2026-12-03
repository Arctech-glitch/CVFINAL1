import { getPublicAuthConfig } from '../../lib/firebase-config.mjs';

const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });

export default async function authConfig(request) {
  if (request.method !== 'GET') {
    return json({ error: 'Method not allowed. Use GET.' }, 405);
  }
  const result = getPublicAuthConfig(process.env);
  if (result.error) {
    return json({ configured: false, error: result.error }, 503);
  }
  return json(result, 200);
}
