/**
 * Resolves runtime environment variables across Cloudflare Workers (`env` bindings)
 * and Node.js (`process.env`), giving precedence to explicit Worker `env` bindings.
 * Never mutates bindings or logs secret values.
 */
export function resolveRuntimeEnv(workerEnv) {
  const procEnv = typeof process !== 'undefined' && process?.env ? process.env : {};
  if (!workerEnv || typeof workerEnv !== 'object') {
    return procEnv;
  }
  return new Proxy(workerEnv, {
    get(target, prop) {
      if (typeof prop !== 'string') return Reflect.get(target, prop);
      const val = target[prop];
      if (val !== undefined) return val;
      return procEnv[prop];
    },
  });
}
