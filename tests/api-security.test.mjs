import assert from "node:assert/strict";
import test from "node:test";
import { fakeRateLimitDb, workerEnv } from "./helpers/frame-modules.mjs";

const security = await import("../app/api-security.ts");
const { remoteImageAsDataUrl, safeBflPollingUrl } = await import("../app/remote-image.ts");
const { isSameOriginComfyRequest } = await import("../worker/comfy-origin.ts");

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

test("safeRemoteHttps allows signed result links but keeps the address checks", () => {
  const runway = "https://dnznrvs05pmza.cloudfront.net/outputs/image.png?_jwt=eyJhbGciOi.payload.sig";
  const bfl = "https://delivery-us1.bfl.ai/results/ab/cd/sample.jpeg?se=2026-11-28T10%3A00%3A00Z&sig=abc%2Bdef";
  assert.equal(security.safeRemoteHttps(runway), runway);
  assert.equal(security.safeRemoteHttps(bfl), bfl);
  assert.equal(security.safeRemoteHttps("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png");

  for (const blocked of [
    "https://cdn.example.com/a.png?x=1#frag",
    "https://169.254.169.254/latest/meta-data?token=1",
    "https://localhost/a.png?sig=1",
    "http://cdn.example.com/a.png?sig=1",
    "https://user:pw@cdn.example.com/a.png?sig=1",
    "https://cdn.example.com:8443/a.png?sig=1",
    "",
    "   ",
    null,
    undefined,
    42,
  ]) {
    assert.equal(security.safeRemoteHttps(blocked), null, String(blocked));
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

const imageResponse = (body = new Uint8Array([137, 80, 78, 71]), headers = { "content-type": "image/png" }, status = 200) => new Response(body, { status, headers });

test("remoteImageAsDataUrl downloads signed provider results", async () => {
  const requested = [];
  const fetchImpl = async (url, init) => { requested.push({ url, redirect: init.redirect }); return imageResponse(); };
  const signed = "https://dnznrvs05pmza.cloudfront.net/outputs/image.png?_jwt=token.payload.sig";

  assert.equal(await remoteImageAsDataUrl(signed, fetchImpl), "data:image/png;base64,iVBORw==");
  assert.deepEqual(requested, [{ url: signed, redirect: "manual" }]);
});

test("remoteImageAsDataUrl follows safe redirects and refuses unsafe ones", async () => {
  const hops = {
    "https://cdn.example.com/start?sig=1": new Response(null, { status: 302, headers: { location: "/final.webp?sig=2" } }),
    "https://cdn.example.com/final.webp?sig=2": imageResponse(new Uint8Array([1, 2, 3]), { "content-type": "image/webp; charset=binary" }),
  };
  assert.equal(await remoteImageAsDataUrl("https://cdn.example.com/start?sig=1", async url => hops[url]), "data:image/webp;base64,AQID");

  const toMetadata = async () => new Response(null, { status: 302, headers: { location: "https://169.254.169.254/latest/meta-data?x=1" } });
  let calls = 0;
  await assert.rejects(remoteImageAsDataUrl("https://cdn.example.com/a.png", async (...args) => { calls += 1; return toMetadata(...args); }), /IMAGE_URL_UNSAFE/);
  assert.equal(calls, 1, "the private address is never requested");

  await assert.rejects(remoteImageAsDataUrl("https://10.0.0.8/a.png?sig=1", async () => imageResponse()), /IMAGE_URL_UNSAFE/);
  await assert.rejects(remoteImageAsDataUrl("https://cdn.example.com/a.png", async () => new Response(null, { status: 302 })), /IMAGE_REDIRECT_INVALID/);
  await assert.rejects(remoteImageAsDataUrl("https://cdn.example.com/a.png", async url => new Response(null, { status: 302, headers: { location: `${url}0` } })), /IMAGE_REDIRECT_LIMIT/);
});

test("remoteImageAsDataUrl rejects failed, non-image, and oversized downloads", async () => {
  const url = "https://cdn.example.com/a.png?sig=1";
  await assert.rejects(remoteImageAsDataUrl(url, async () => imageResponse(null, {}, 403)), /IMAGE_DOWNLOAD_FAILED/);
  await assert.rejects(remoteImageAsDataUrl(url, async () => imageResponse("<svg/>", { "content-type": "image/svg+xml" })), /IMAGE_FORMAT_INVALID/);
  await assert.rejects(remoteImageAsDataUrl(url, async () => imageResponse("<html>", { "content-type": "text/html" })), /IMAGE_FORMAT_INVALID/);
  await assert.rejects(remoteImageAsDataUrl(url, async () => imageResponse(new Uint8Array(4), { "content-type": "image/png", "content-length": String(21 * 1024 * 1024) })), /IMAGE_TOO_LARGE/);
  await assert.rejects(remoteImageAsDataUrl(url, async () => imageResponse(new Uint8Array(20 * 1024 * 1024 + 1))), /IMAGE_TOO_LARGE/);
});

test("safeBflPollingUrl accepts Black Forest Labs polling links with their query", () => {
  const polling = "https://api.us1.bfl.ai/v1/get_result?id=3f1c9a52-7d2e-4b6a-9c1d-0e5f8a7b6c4d";
  assert.equal(safeBflPollingUrl(polling), polling);
  assert.equal(safeBflPollingUrl("https://bfl.ai/v1/get_result?id=1"), "https://bfl.ai/v1/get_result?id=1");
  for (const blocked of ["https://api.bfl.ai.evil.example.com/v1/get_result?id=1", "https://evilbfl.ai/v1/get_result?id=1", "http://api.bfl.ai/v1/get_result?id=1", "https://api.bfl.ai/v1/get_result?id=1#x", ""]) {
    assert.equal(safeBflPollingUrl(blocked), null, blocked);
  }
});

test("the ComfyUI proxy only serves same-origin browser requests", () => {
  const request = (method, headers, path = "/comfy/api/prompt") => new Request(`${SITE}${path}`, { method, headers });

  // Requests made by the embedded ComfyUI frontend.
  assert.equal(isSameOriginComfyRequest(request("POST", { "sec-fetch-site": "same-origin", origin: SITE })), true);
  assert.equal(isSameOriginComfyRequest(request("POST", { origin: SITE })), true);
  assert.equal(isSameOriginComfyRequest(request("GET", { "sec-fetch-site": "same-origin" }, "/comfy/api/object_info")), true);
  assert.equal(isSameOriginComfyRequest(request("GET", { upgrade: "websocket", origin: SITE }, "/comfy/ws")), true);
  // A person opening an output link directly, and browsers that send no fetch metadata on reads.
  assert.equal(isSameOriginComfyRequest(request("GET", { "sec-fetch-site": "none" }, "/comfy/api/view?filename=a.png")), true);
  assert.equal(isSameOriginComfyRequest(request("GET", {}, "/comfy/api/view?filename=a.png")), true);

  for (const [method, headers, path] of [
    ["POST", { "sec-fetch-site": "cross-site", origin: "https://evil.example.com" }],
    ["POST", { origin: "https://evil.example.com" }],
    ["POST", { "sec-fetch-site": "same-site", origin: "https://sibling.example.com" }],
    ["POST", { "sec-fetch-site": "none" }],
    ["POST", {}],
    ["DELETE", { origin: "null" }],
    ["GET", { "sec-fetch-site": "cross-site" }, "/comfy/api/view?filename=a.png"],
    ["GET", { upgrade: "websocket", origin: "https://evil.example.com" }, "/comfy/ws"],
    ["GET", { upgrade: "websocket" }, "/comfy/ws"],
    ["GET", { upgrade: "websocket", "sec-fetch-site": "none" }, "/comfy/ws"],
  ]) {
    assert.equal(isSameOriginComfyRequest(request(method, headers, path)), false, `${method} ${JSON.stringify(headers)}`);
  }
});
