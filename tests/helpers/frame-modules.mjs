// Lets node:test import FRAME's TypeScript sources directly, so tests execute the real code
// instead of pattern-matching its text.
//
// - `cloudflare:workers` resolves to a stub whose `env` is the object exported here as
//   `workerEnv`; a test assigns `workerEnv.DB = ...` to provide a D1 database.
// - `next/headers` resolves to a stub that returns the headers set with `signIn` / `signOut`,
//   which is how the Sites platform tells the app who the signed-in user is.
// - Relative imports written without an extension (the bundler style used across the app)
//   fall back to the matching `.ts` file.
// - `.tsx` files are compiled with the TypeScript compiler so components can be rendered.
//
// Requires Node.js 22.15 or newer (module.registerHooks and TypeScript type stripping).
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const workerEnv = {};
globalThis.__frameWorkerEnv = workerEnv;
globalThis.__frameRequestHeaders = new Headers();

const STUBS = {
  "cloudflare:workers": "export const env=globalThis.__frameWorkerEnv;",
  "next/headers": "export async function headers(){return globalThis.__frameRequestHeaders}",
  "next/navigation": "export function redirect(path){throw Object.assign(new Error('NEXT_REDIRECT'),{path})}",
};

if (typeof nodeModule.registerHooks !== "function") {
  throw new Error("FRAME unit tests need Node.js 22.15 or newer (module.registerHooks is unavailable).");
}

nodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      const relative = specifier.startsWith("./") || specifier.startsWith("../");
      if (!relative || error?.code !== "ERR_MODULE_NOT_FOUND" || /\.[cm]?[jt]sx?$/.test(specifier)) throw error;
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(`${specifier}.tsx`, context);
      }
    }
  },
  load(url, context, nextLoad) {
    if (!url.endsWith(".tsx")) return nextLoad(url, context);
    const source = readFileSync(fileURLToPath(url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: fileURLToPath(url),
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

/** Makes the next request look like it comes from this signed-in user. */
export function signIn(user = { userId: "user-test", email: "tester@example.com" }) {
  globalThis.__frameRequestHeaders = new Headers({
    "oai-authenticated-user-id": user.userId,
    "oai-authenticated-user-email": user.email,
  });
  return user;
}

export function signOut() {
  globalThis.__frameRequestHeaders = new Headers();
}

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
