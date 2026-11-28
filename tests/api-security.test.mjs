import assert from "node:assert/strict";
import test from "node:test";
import { fakeRateLimitDb, workerEnv } from "./helpers/frame-modules.mjs";

const security = await import("../app/api-security.ts");
const { MODEL_PROVIDERS, resolveProvider } = await import("../app/model-providers.ts");
const { chatGPTSignInPath, chatGPTSignOutPath } = await import("../app/chatgpt-auth.ts");
const { CONTENT_SECURITY_POLICY, secureResponse } = await import("../worker/security-headers.ts");

const SITE = "https://frame.example.com";

test("isSafePublicHttps accepts only plain public HTTPS addresses", () => {
  for (const allowed of ["https://api.openai.com/v1", "https://api.example.co.uk:443/v1/", "https://8.8.8.8/v1"]) {
    assert.equal(security.isSafePublicHttps(allowed), true, allowed);
  }
  for (const blocked of [
    "http://api.openai.com/v1",
    "https://user:secret@api.openai.com/v1",
    "https://api.openai.com:8443/v1",
    "https://api.openai.com/v1?key=1",
    "https://api.openai.com/v1#frag",
    "https://localhost/v1",
    "https://app.localhost/v1",
    "https://intranet/v1",
    "https://service.internal/v1",
    "https://printer.local/v1",
    "https://metadata.google.internal/computeMetadata",
    "https://127.0.0.1/v1",
    "https://10.1.2.3/v1",
    "https://172.16.0.9/v1",
    "https://192.168.1.1/v1",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/v1",
    "https://[::1]/v1",
    "https://[fd00::1]/v1",
    "https://[fe80::1]/v1",
    "https://[::ffff:10.0.0.1]/v1",
    "ftp://example.com/file",
    "not a url",
    "",
  ]) {
    assert.equal(security.isSafePublicHttps(blocked), false, blocked);
  }
});

test("matchesTrustedProviderHost pins official providers to their own host", () => {
  assert.equal(security.matchesTrustedProviderHost("https://api.openai.com/v1", "https://api.openai.com/v1"), true);
  assert.equal(security.matchesTrustedProviderHost("https://API.OpenAI.com/v2", "https://api.openai.com/v1"), true);
  assert.equal(security.matchesTrustedProviderHost("https://evil.example.com/v1", "https://api.openai.com/v1"), false);
  assert.equal(security.matchesTrustedProviderHost("https://api.openai.com.evil.example.com/v1", "https://api.openai.com/v1"), false);
  assert.equal(security.matchesTrustedProviderHost("https://gateway.example.com/v1", ""), true);
  assert.equal(security.matchesTrustedProviderHost("https://10.0.0.5/v1", ""), false);
});

test("safeModelId rejects path traversal and control characters", () => {
  assert.equal(security.safeModelId("gpt-4.1-mini"), true);
  assert.equal(security.safeModelId("black-forest-labs/flux:1.1"), true);
  for (const blocked of ["", "../secret", "model name", "model?x=1", "a".repeat(181), "模型"]) {
    assert.equal(security.safeModelId(blocked), false, blocked);
  }
});

test("rejectCrossSiteMutation only lets same-origin browser requests through", async () => {
  const request = headers => new Request(`${SITE}/api/generate`, { method: "POST", headers });

  assert.equal(security.rejectCrossSiteMutation(request({ "sec-fetch-site": "same-origin", origin: SITE })), null);
  assert.equal(security.rejectCrossSiteMutation(request({ origin: SITE })), null);
  assert.equal(security.rejectCrossSiteMutation(request({ "sec-fetch-site": "same-origin" })), null);

  for (const headers of [
    { "sec-fetch-site": "cross-site", origin: "https://evil.example.com" },
    { "sec-fetch-site": "same-site", origin: "https://other.example.com" },
    { "sec-fetch-site": "none" },
    { origin: "https://evil.example.com" },
    { origin: "null" },
    {},
  ]) {
    const response = security.rejectCrossSiteMutation(request(headers));
    assert.equal(response?.status, 403, JSON.stringify(headers));
    const body = await response.json();
    assert.equal(body.code, "AUTH-1003");
    assert.match(body.requestId, /^[0-9a-f-]{36}$/);
  }
});

test("readJsonBody enforces content type, size, and JSON syntax", async () => {
  const request = (body, headers = { "content-type": "application/json; charset=utf-8" }) => new Request(`${SITE}/api/generate`, { method: "POST", headers, body });

  assert.deepEqual(await security.readJsonBody(request('{"idea":"雨夜"}'), 1024), { idea: "雨夜" });
  await assert.rejects(security.readJsonBody(request("{}", { "content-type": "text/plain" }), 1024), { name: "RequestValidationError", status: 415 });
  await assert.rejects(security.readJsonBody(request(JSON.stringify({ pad: "x".repeat(200) })), 100), { name: "RequestValidationError", status: 413 });
  // Multi-byte text is measured in bytes, not characters.
  await assert.rejects(security.readJsonBody(request(JSON.stringify({ pad: "雨".repeat(40) })), 100), { name: "RequestValidationError", status: 413 });
  await assert.rejects(security.readJsonBody(request("{not json"), 1024), { name: "RequestValidationError", status: 400 });
});

test("enforceRateLimit counts per user and scope and answers 429 past the limit", async t => {
  const db = fakeRateLimitDb();
  workerEnv.DB = db;
  t.mock.method(Math, "random", () => 0.99);

  for (let call = 1; call <= 3; call += 1) assert.equal(await security.enforceRateLimit("user-a", "story", 3, 600), null);
  const limited = await security.enforceRateLimit("user-a", "story", 3, 600);
  assert.equal(limited.status, 429);
  const retryAfter = Number(limited.headers.get("retry-after"));
  assert.ok(retryAfter >= 1 && retryAfter <= 600);
  assert.equal((await limited.json()).code, "RATE-3008");

  // Another user and another scope each have their own bucket.
  assert.equal(await security.enforceRateLimit("user-b", "story", 3, 600), null);
  assert.equal(await security.enforceRateLimit("user-a", "image", 3, 600), null);
  assert.equal(db.buckets.size, 3);
  // The raw user id never appears in a bucket name.
  for (const bucket of db.buckets.keys()) assert.doesNotMatch(bucket, /user-[ab]/);
});

test("expired rate-limit buckets are swept for every user, on a sample of requests", async t => {
  const db = fakeRateLimitDb();
  workerEnv.DB = db;
  const now = Math.floor(Date.now() / 1000);
  db.buckets.set("stale:bucket", { count: 9, expiresAt: now - 7200 });
  db.buckets.set("recent:bucket", { count: 9, expiresAt: now - 60 });

  const random = t.mock.method(Math, "random", () => 0.99);
  const users = Array.from({ length: 40 }, (_, index) => `user-${index}`);
  for (const user of users) await security.enforceRateLimit(user, "story", 10, 600);
  assert.equal(db.deletes.length, 0, "no sweep when the sample is not drawn");
  assert.ok(db.buckets.has("stale:bucket"));

  // Whichever user happens to make the sampled request triggers the sweep.
  random.mock.mockImplementation(() => 0);
  for (const user of users) await security.enforceRateLimit(user, "story", 10, 600);
  assert.equal(db.deletes.length, users.length);
  assert.equal(db.buckets.has("stale:bucket"), false);
  assert.ok(db.buckets.has("recent:bucket"), "buckets younger than an hour are kept");

  assert.ok(security.RATE_LIMIT_SWEEP_CHANCE > 0 && security.RATE_LIMIT_SWEEP_CHANCE <= 0.05);
});

test("a failing sweep never fails the request", async t => {
  const db = fakeRateLimitDb();
  const prepare = db.prepare.bind(db);
  db.prepare = sql => /^DELETE/.test(sql) ? { bind: () => ({ run: async () => { throw new Error("D1 unavailable"); } }) } : prepare(sql);
  workerEnv.DB = db;
  t.mock.method(Math, "random", () => 0);
  assert.equal(await security.enforceRateLimit("user-a", "story", 3, 600), null);
});

test("apiReply labels errors with a code and request id and never caches", async () => {
  const ok = security.apiReply({ status: "succeeded" });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.deepEqual(await ok.json(), { status: "succeeded" });

  const custom = await security.apiReply({ error: "x", code: "CFG-2006" }, 400).json();
  assert.equal(custom.code, "CFG-2006");
  assert.equal((await security.apiReply({ error: "x" }, 401).json()).code, "AUTH-1001");
  assert.equal((await security.apiReply({ error: "x" }, 502).json()).code, "SYS-5001");
});

test("resolveProvider trusts the selected provider and only inspects the host for custom endpoints", () => {
  assert.equal(resolveProvider("openai", "https://api.openai.com/v1").protocol, "openai");
  assert.equal(resolveProvider("anthropic", "https://api.anthropic.com/v1").protocol, "anthropic");
  assert.equal(resolveProvider("gemini", "https://generativelanguage.googleapis.com/v1beta").protocol, "gemini");
  assert.equal(resolveProvider("openrouter", "https://openrouter.ai/api/v1").id, "openrouter");

  const gateway = resolveProvider("custom", "https://gateway.example.com/v1");
  assert.equal(gateway.id, "custom");
  assert.equal(gateway.protocol, "openai-compatible");
  assert.equal(resolveProvider("custom", "https://API.Anthropic.com/v1").id, "anthropic");
  assert.equal(resolveProvider("custom", "https://anthropic.com.evil.example.com/v1").id, "custom");
  assert.equal(resolveProvider("custom", "not a url").id, "custom");
  assert.equal(resolveProvider("custom", "").id, "custom");

  // Every official provider is reachable over public HTTPS and pinned to its own host.
  for (const provider of MODEL_PROVIDERS.filter(item => item.id !== "custom")) {
    assert.equal(security.isSafePublicHttps(provider.baseUrl), true, provider.id);
    assert.equal(resolveProvider("custom", provider.baseUrl).id, provider.id);
  }
});

test("sign-in and sign-out links only return to pages on this site", () => {
  assert.equal(chatGPTSignInPath("/"), "/signin-with-chatgpt?return_to=%2F");
  assert.equal(chatGPTSignInPath("/?draft=1#result"), "/signin-with-chatgpt?return_to=%2F%3Fdraft%3D1%23result");
  assert.equal(chatGPTSignOutPath(), "/signout-with-chatgpt?return_to=%2F");
  for (const hostile of ["https://evil.example.com/", "//evil.example.com/", "/\\evil.example.com", "javascript:alert(1)", "evil", "/signin-with-chatgpt", "/signout-with-chatgpt?x=1", "/callback"]) {
    assert.equal(chatGPTSignInPath(hostile), "/signin-with-chatgpt?return_to=%2F", hostile);
  }
});

test("every response carries the security headers and a same-origin-only policy", async () => {
  const page = secureResponse(new Response("<html></html>", { headers: { "content-type": "text/html; charset=utf-8" } }), new URL(`${SITE}/`));
  assert.equal(await page.text(), "<html></html>");
  assert.equal(page.headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.headers.get("strict-transport-security"), /max-age=31536000/);
  assert.match(page.headers.get("permissions-policy"), /camera=\(\).*microphone=\(\).*clipboard-write=\(self\)/);
  assert.equal(page.headers.get("cache-control"), "no-store", "pages are never cached");

  const directives = Object.fromEntries(CONTENT_SECURITY_POLICY.split("; ").map(item => { const [name, ...values] = item.split(" "); return [name, values]; }));
  assert.deepEqual(directives["default-src"], ["'self'"]);
  assert.deepEqual(directives["connect-src"], ["'self'"], "the browser only talks to this site");
  assert.deepEqual(directives["frame-src"], ["'none'"]);
  assert.deepEqual(directives["frame-ancestors"], ["'none'"]);
  assert.deepEqual(directives["object-src"], ["'none'"]);
  assert.ok(!CONTENT_SECURITY_POLICY.includes("unsafe-eval"));
  assert.ok(!/\bhttps:|\bwss:/.test(CONTENT_SECURITY_POLICY), "no blanket third-party sources");

  const api = secureResponse(Response.json({ ok: true }, { status: 201, headers: { "cache-control": "public, max-age=60" } }), new URL(`${SITE}/api/generate`));
  assert.equal(api.status, 201);
  assert.equal(api.headers.get("cache-control"), "no-store");
  const asset = secureResponse(new Response("body{}", { headers: { "content-type": "text/css" } }), new URL(`${SITE}/assets/app.css`));
  assert.equal(asset.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(asset.headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
});
