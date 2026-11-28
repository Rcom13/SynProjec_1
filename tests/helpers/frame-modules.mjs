// Lets node:test import FRAME's TypeScript sources directly, so tests execute the real code
// instead of pattern-matching its text.
//
// - `cloudflare:workers` resolves to a stub whose `env` is the object exported here as
//   `workerEnv`; a test assigns `workerEnv.DB = ...` to provide a fake D1 database.
// - Relative imports written without an extension (the bundler style used across the app)
//   fall back to the matching `.ts` file.
//
// Requires Node.js 22.15 or newer (module.registerHooks and TypeScript type stripping).
import * as nodeModule from "node:module";

export const workerEnv = {};
globalThis.__frameWorkerEnv = workerEnv;

const WORKERS_STUB = "data:text/javascript,export const env=globalThis.__frameWorkerEnv;";

if (typeof nodeModule.registerHooks !== "function") {
  throw new Error("FRAME unit tests need Node.js 22.15 or newer (module.registerHooks is unavailable).");
}

nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "cloudflare:workers") return { url: WORKERS_STUB, shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      const relative = specifier.startsWith("./") || specifier.startsWith("../");
      if (relative && error?.code === "ERR_MODULE_NOT_FOUND" && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw error;
    }
  },
});

/** Minimal in-memory stand-in for the D1 `api_rate_limits` table. */
export function fakeRateLimitDb() {
  const buckets = new Map();
  const deletes = [];
  return {
    buckets,
    deletes,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              const [bucket, expiresAt] = args;
              const count = (buckets.get(bucket)?.count || 0) + 1;
              buckets.set(bucket, { count, expiresAt });
              return { count };
            },
            async run() {
              if (/^DELETE FROM api_rate_limits/.test(sql)) {
                deletes.push(args[0]);
                for (const [bucket, row] of buckets) if (row.expiresAt < args[0]) buckets.delete(bucket);
              }
              return { success: true };
            },
          };
        },
      };
    },
  };
}
