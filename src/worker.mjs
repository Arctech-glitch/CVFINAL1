import { handleAuthConfigRequest } from './handlers/auth-config.mjs';
import { handleAuthSessionRequest } from './handlers/auth-session.mjs';
import { handleCvsRequest } from './handlers/cvs.mjs';
import { handleExtractRequest } from './handlers/extract.mjs';
import { handleExtractionsRequest } from './handlers/extractions.mjs';
import { handleUserRequest } from './handlers/user.mjs';

const API_ROUTES = Object.freeze({
  '/api/extract': handleExtractRequest,
  '/api/auth-config': handleAuthConfigRequest,
  '/api/auth-session': handleAuthSessionRequest,
  '/api/user': handleUserRequest,
  '/api/cvs': handleCvsRequest,
  '/api/extractions': handleExtractionsRequest,
});

function normalizePathname(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.replace(/\/+$/, '') || '/';
}

/**
 * Cloudflare Workers + Static Assets entrypoint for CVForge.
 *
 * - Static files under `./public` are served directly from Cloudflare's edge
 *   without invoking this Worker except on `/api/*` (`run_worker_first: ["/api/*"]`).
 * - `/api/*` routes execute here with explicit Cloudflare `env` bindings.
 */
export async function handleWorkerFetch(request, env = {}, options = {}) {
  const url = new URL(request.url);
  const path = normalizePathname(url.pathname);

  if (path === '/api' || path.startsWith('/api/')) {
    const routeHandler = API_ROUTES[path];
    if (!routeHandler) {
      return Response.json(
        { error: 'API endpoint not found.', code: 'http/not-found' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return routeHandler(request, { env, ...options });
  }

  if (env && typeof env.ASSETS?.fetch === 'function') {
    return env.ASSETS.fetch(request);
  }

  return new Response('Not Found', { status: 404 });
}

export default {
  async fetch(request, env, _ctx) {
    return handleWorkerFetch(request, env);
  },
};
