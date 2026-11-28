// Runs the model configuration and generation handlers against the real migrations.
// Only three things are simulated: the platform's sign-in headers, the D1 engine (Node's
// SQLite), and the model provider on the other end of fetch().
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { beforeEach } from "node:test";
import { createD1 } from "./helpers/d1-sqlite.mjs";
import { signIn, signOut, workerEnv } from "./helpers/frame-modules.mjs";

process.env.FRAME_KEY_ENCRYPTION_SECRET = randomBytes(32).toString("base64");

const modelConfig = await import("../app/api/model-config/route.ts");
const generate = await import("../app/api/generate/route.ts");
const generateImage = await import("../app/api/generate-image/route.ts");
const { formatPrompt } = await import("../app/prompt-output.ts");

const SITE = "https://frame.example.com";
const API_KEY = "sk-test-0123456789abcdef";
const PNG = `data:image/png;base64,${Buffer.from("fake image bytes").toString("base64")}`;

const storyPackage = {
  visualAnalysis: "参考图中的宇航员穿白色宇航服。",
  story: {
    title: "月球温室",
    logline: "宇航员发现一朵花。",
    hook: "他摘下手套。",
    direction: "镜头拉远。",
    intent: { subject: "宇航员", goal: "触碰花", obstacle: "无", turn: "摘下手套", outcome: "地球升起" },
    structure: [{ title: "发现", description: "他走近花。", time: "0-4s" }],
  },
  shots: [{ id: 1, time: "0-4s", shot: "特写", visual: "宇航员走近花。", camera: "缓慢拉远。", audio: "风声。", prompt: "宇航员摘下手套，伸手触碰花瓣。超高细节。" }],
};

function storyWithShots(count) {
  const remaining = [
    ["中景", "宇航员侧身挤过温室门。", "固定平视", "银白宇航服擦过温室门框，他停在门内，朝玻璃柜低头。"],
    ["过肩", "宇航员发现玻璃柜里有一朵花。", "固定过肩，窄景深", "越过宇航员的右肩，冷色顶光落在玻璃柜内部，一朵花从裂开的土表探出来。"],
    ["近景", "宇航员伸手抹去面罩上的雾。", "平视近景，浅景深", "宇航员用左手抹开面罩上的白雾，眨一下眼，视线重新落到柜子里。"],
    ["微距", "花瓣在指尖碰到时轻颤。", "固定微距对着花沿", "赤裸的指尖从画面左侧靠近，刚碰到花沿，花瓣先向右弯再弹回。"],
    ["远景", "地球从温室破窗外升起。", "低机位固定广角", "宇航员收回手，抬头看向破窗外。蓝色的地球从地平线上升起，反光落上面罩。"],
  ].map(([shot, visual, camera, prompt]) => ({ ...storyPackage.shots[0], shot, visual, camera, prompt }));
  return { ...storyPackage, shots: [...storyPackage.shots, ...remaining].slice(0, count) };
}

const providerReplies = {
  "chat/completions": (story = storyPackage) => Response.json({ choices: [{ message: { content: JSON.stringify(story) } }] }),
  responses: () => Response.json({ output_text: JSON.stringify(storyPackage) }),
  messages: () => Response.json({ content: [{ type: "text", text: `\`\`\`json\n${JSON.stringify(storyPackage)}\n\`\`\`` }] }),
  generateContent: () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(storyPackage) }] } }] }),
};

/** Replaces fetch() with a model provider that records what it was sent. */
function mockProvider(t, reply) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), headers: new Headers(init.headers), body: JSON.parse(init.body) });
    const brief = calls.at(-1).body.messages?.[1]?.content?.[0]?.text ?? "";
    if (reply) return reply(String(url), brief, calls.length);
    const kind = Object.keys(providerReplies).find(name => String(url).includes(name));
    const count = Number(brief.match(/镜头数量：恰好 (\d+) 个/)?.[1] ?? 1);
    return providerReplies[kind](storyWithShots(count));
  });
  return calls;
}

const post = (path, body, headers = { origin: SITE, "sec-fetch-site": "same-origin" }) =>
  new Request(`${SITE}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

const saveConfig = (config = {}) => modelConfig.POST(post("/api/model-config", { providerId: "openrouter", apiBaseUrl: "https://openrouter.ai/api/v1", model: "qwen/qwen-vl-max", apiKey: API_KEY, ...config }));

const storyRequest = (overrides = {}) => ({
  mode: "story",
  locale: "zh-CN",
  idea: "一位宇航员在废弃的月球温室里，发现一朵刚刚绽放的花。",
  genre: "视频提示词优化",
  style: "电影写实",
  duration: 4,
  platform: "RunningHub / 通用视频画布 · 16:9",
  videoModel: "通用视频模型",
  lockCharacters: true,
  referenceImages: [],
  referenceImage: null,
  referenceNotes: "输出可直接用于视频模型的动态提示词。",
  ...overrides,
});

const runGenerate = (overrides, headers) => generate.POST(post("/api/generate", storyRequest(overrides), headers));

beforeEach(() => {
  workerEnv.DB = createD1();
  delete process.env.SITE_MAINTENANCE_MODE;
  delete process.env.SITE_MAINTENANCE_OWNER_EMAILS;
  signIn();
});

test("model configuration is stored encrypted and never returned", async () => {
  const saved = await saveConfig();
  assert.equal(saved.status, 200);
  const summary = (await saved.json()).config;
  assert.deepEqual({ ...summary, updatedAt: undefined }, { providerId: "openrouter", apiBaseUrl: "https://openrouter.ai/api/v1", model: "qwen/qwen-vl-max", hasApiKey: true, updatedAt: undefined });

  const row = workerEnv.DB.sqlite.prepare("SELECT * FROM model_configs").get();
  assert.equal(row.user_id, "user-test");
  assert.doesNotMatch(JSON.stringify(row), new RegExp(API_KEY));
  assert.doesNotMatch(Buffer.from(row.encrypted_api_key, "base64").toString("latin1"), /sk-test/);

  const read = await modelConfig.GET();
  const readBody = JSON.stringify(await read.json());
  assert.match(readBody, /"hasApiKey":true/);
  assert.doesNotMatch(readBody, /sk-test|encrypted|keyIv/i);
});

test("the model can be changed without re-entering the key, but a new endpoint needs a new key", async () => {
  await saveConfig();
  const sameEndpoint = await saveConfig({ model: "openai/gpt-4o-mini", apiKey: undefined });
  assert.equal(sameEndpoint.status, 200);
  assert.equal((await sameEndpoint.json()).config.model, "openai/gpt-4o-mini");

  const newEndpoint = await saveConfig({ providerId: "deepseek", apiBaseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", apiKey: undefined });
  assert.equal(newEndpoint.status, 400);
  assert.equal(workerEnv.DB.sqlite.prepare("SELECT provider_id FROM model_configs").get().provider_id, "openrouter", "the stored key is not moved to another host");
});

test("saved providers keep their own model and key when switching, scoped to the signed-in account", async t => {
  const router = { providerId: "openrouter", apiBaseUrl: "https://openrouter.ai/api/v1" };
  const openai = { providerId: "openai", apiBaseUrl: "https://api.openai.com/v1" };
  const secondKey = "sk-test-openai-second-key";
  const configPost = (body) => modelConfig.POST(post("/api/model-config", body));

  assert.equal((await saveConfig()).status, 200);
  const saved = await configPost({ ...openai, model: "gpt-4o", apiKey: secondKey });
  assert.equal(saved.status, 200);
  const state = await saved.json();
  assert.equal(state.config.model, "gpt-4o");
  assert.deepEqual(state.connections.map(({ model }) => model), ["gpt-4o", "qwen/qwen-vl-max"]);
  assert.doesNotMatch(JSON.stringify(state), /sk-test|encrypted|keyIv/i);

  const inactive = workerEnv.DB.sqlite.prepare("SELECT * FROM saved_model_connections").get();
  assert.equal(inactive.provider_id, router.providerId);
  assert.doesNotMatch(JSON.stringify(inactive), /sk-test/);

  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
    if (String(url).endsWith("/models/user")) return Response.json({ data: [{ id: "qwen/qwen-vl-max" }] });
    return providerReplies["chat/completions"]();
  });
  const discovered = await configPost({ ...router, action: "discover" });
  assert.equal(discovered.status, 200);
  assert.equal((await (await modelConfig.GET()).json()).config.providerId, "openai", "discovery doesn't activate an inactive connection");

  signIn({ userId: "user-other", email: "other@example.com" });
  assert.deepEqual(await (await modelConfig.GET()).json(), { config: null, connections: [] });
  assert.equal((await configPost({ ...router, action: "activate" })).status, 404);
  assert.equal((await configPost({ ...router, action: "discover" })).status, 400);
  assert.equal(calls.length, 1);

  signIn();
  const switched = await configPost({ ...router, action: "activate" });
  assert.equal(switched.status, 200);
  assert.equal((await switched.json()).config.model, "qwen/qwen-vl-max");
  assert.equal(calls.length, 1, "switching doesn't contact the provider");
  assert.equal((await runGenerate()).status, 200);
  assert.deepEqual(calls, [
    { url: "https://openrouter.ai/api/v1/models/user", auth: `Bearer ${API_KEY}` },
    { url: "https://openrouter.ai/api/v1/chat/completions", auth: `Bearer ${API_KEY}` },
  ]);

  const updated = await configPost({ ...openai, model: "gpt-4o-mini" });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).config.model, "gpt-4o-mini");
  assert.equal((await configPost({ providerId: "custom", apiBaseUrl: "https://another.example.com/v1", action: "activate" })).status, 404);
  assert.deepEqual((await (await modelConfig.GET()).json()).connections.map(({ model }) => model), ["gpt-4o-mini", "qwen/qwen-vl-max"]);
});

test("image discovery and generation reuse a saved OpenAI key without switching the text provider", async t => {
  const connection = { providerId: "openai", apiBaseUrl: "https://api.openai.com/v1" };
  const imageKey = "sk-test-image-fixture-key";
  const imageModel = "gpt-image-2.6-flare";
  const imageBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=", "base64");
  assert.equal((await saveConfig({ ...connection, model: "gpt-6-sol", apiKey: imageKey })).status, 200);
  assert.equal((await saveConfig()).status, 200);

  let badImage = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${imageKey}`);
    assert.equal(init.redirect, "manual");
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: imageModel }, { id: "gpt-6-sol" }] });
    assert.equal(String(url), "https://api.openai.com/v1/images/generations");
    assert.deepEqual(JSON.parse(init.body), { model: imageModel, prompt: "雨后唱片店", size: "1536x1024", n: 1, quality: "medium", output_format: "png" });
    return Response.json({ data: [{ b64_json: badImage ? "not-an-image" : imageBytes.toString("base64") }] });
  });

  const discover = (action) => modelConfig.POST(post("/api/model-config", { ...connection, action }));
  assert.deepEqual((await (await discover("discover-image")).json()).models.map(item => item.id), [imageModel]);
  assert.deepEqual((await (await discover("discover")).json()).models.map(item => item.id), ["gpt-6-sol"]);
  const runImage = () => generateImage.POST(post("/api/generate-image", { ...connection, prompt: " 雨后唱片店 ", model: imageModel, size: "1536x1024" }));
  const result = await runImage();
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("content-type"), "image/png");
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), imageBytes);
  assert.equal((await (await modelConfig.GET()).json()).config.providerId, "openrouter");

  badImage = true;
  assert.equal((await runImage()).status, 502);
});

test("Grok uses its own image catalog and sends only cited images in cue order", async t => {
  const connection = { providerId: "xai", apiBaseUrl: "https://api.x.ai/v1" };
  const model = "grok-imagine-image-2.0";
  const key = "xai-test-image-fixture-key";
  const images = [10, 20, 30].map(number => ({ number, data: `data:image/png;base64,${Buffer.from(`image-${number}`).toString("base64")}` }));
  await saveConfig({ providerId: "openai", apiBaseUrl: "https://api.openai.com/v1", model: "gpt-6-sol" });
  assert.equal((await saveConfig({ ...connection, model: "grok-4.7", apiKey: key })).status, 200);
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new Headers(init.headers).get("authorization"), `Bearer ${key}`);
    assert.equal(init.redirect, "manual");
    if (String(url).endsWith("/image-generation-models")) return Response.json({ models: [{ id: model }, { id: "grok-4.7" }, { id: "gpt-image-2" }] });
    assert.equal(String(url), "https://api.x.ai/v1/images/edits");
    const body = JSON.parse(init.body);
    seen.push(body);
    assert.equal(body.response_format, "b64_json");
    assert.equal(body.aspect_ratio, "2:3");
    return Response.json({ data: [{ b64_json: Buffer.from([255, 216, 255, 224, 0, 0]).toString("base64") }] });
  });
  const catalog = await modelConfig.POST(post("/api/model-config", { ...connection, action: "discover-image" }));
  assert.deepEqual((await catalog.json()).models, [{ id: model, label: model }]);
  const run = (overrides) => generateImage.POST(post("/api/generate-image", { ...connection, model, size: "1024x1536", ...overrides }));
  assert.equal((await run({ mode: "multi", referenceImages: images, prompt: "把 @图片30 的伞放到 @图片10 的街道。" })).headers.get("content-type"), "image/jpeg");
  assert.deepEqual(seen[0].images, [images[2], images[0]].map(({ data }) => ({ type: "image_url", url: data })));
  assert.match(seen[0].prompt, /第1张参考图 的伞放到 第2张参考图 的街道/);
  assert.doesNotMatch(seen[0].prompt, /@图片/);
  assert.equal((await run({ mode: "single", referenceImages: [images[1]], prompt: "把背景改成雨夜。" })).status, 200);
  assert.deepEqual(seen[1].image, { type: "image_url", url: images[1].data });
  assert.equal(seen[1].images, undefined);
  assert.equal((await run({ mode: "multi", referenceImages: images, prompt: "雨夜。" })).status, 400);
  assert.equal((await run({ mode: "multi", referenceImages: images, prompt: "特写 @图片9 的雨伞。" })).status, 400);
  assert.equal((await run({ mode: "text", model: "gpt-image-2", prompt: "雨夜。" })).status, 400);
  assert.equal(seen.length, 2);
});

test("OpenAI editing sends cited images as multipart files, while plain generation stays JSON", async t => {
  const connection = { providerId: "openai", apiBaseUrl: "https://api.openai.com/v1" };
  const model = "gpt-image-2.6-flare";
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=";
  await saveConfig({ ...connection, model: "gpt-6-sol" });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/images/edits");
    assert.equal(new Headers(init.headers).get("content-type"), null, "the runtime sets the multipart boundary");
    const files = init.body.getAll("image[]");
    assert.deepEqual(await Promise.all(files.map(async file => Buffer.from(await file.arrayBuffer()).toString())), ["foreground", "backdrop"]);
    assert.match(init.body.get("prompt"), /第1张参考图.*第2张参考图/);
    return Response.json({ data: [{ b64_json: png }] });
  });
  const response = await generateImage.POST(post("/api/generate-image", {
    ...connection, model, mode: "multi", size: "1024x1024", prompt: "把 @图片2 的人物放进 @图片1 的场景。",
    referenceImages: ["backdrop", "foreground"].map((value, index) => ({ number: index + 1, data: `data:image/png;base64,${Buffer.from(value).toString("base64")}` })),
  }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
});

test("image generation validates account ownership, origin, and model inputs before calling a provider", async t => {
  const calls = mockProvider(t);
  const input = { providerId: "openai", apiBaseUrl: "https://api.openai.com/v1", prompt: "蓝色雨伞", model: "gpt-image-2.6-flare", size: "1024x1024" };
  const runImage = (body = input, headers) => generateImage.POST(post("/api/generate-image", body, headers));
  assert.equal((await runImage()).status, 400, "no stored OpenAI key for this account");
  assert.equal((await runImage(input, { origin: "https://another.example.com" })).status, 403);
  assert.equal((await runImage({ ...input, size: "4k" })).status, 400);
  assert.equal((await runImage({ ...input, model: "gpt-6-sol" })).status, 400);
  assert.equal((await runImage({ ...input, apiBaseUrl: "https://gateway.example.com/v1" })).status, 400);
  signOut();
  assert.equal((await runImage()).status, 401);
  assert.equal(calls.length, 0);
});

test("model configuration rejects unsafe or mismatched endpoints", async () => {
  for (const config of [
    { providerId: "unknown-provider" },
    { providerId: "openai", apiBaseUrl: "https://evil.example.com/v1" },
    { providerId: "custom", apiBaseUrl: "http://gateway.example.com/v1" },
    { providerId: "custom", apiBaseUrl: "https://192.168.1.10/v1" },
    { providerId: "custom", apiBaseUrl: "https://localhost/v1" },
    { providerId: "custom", apiBaseUrl: "https://gateway.example.com/v1?key=1" },
    { model: "../../etc/passwd" },
    { model: "" },
    { apiKey: "short" },
  ]) {
    const response = await saveConfig(config);
    assert.equal(response.status, 400, JSON.stringify(config));
  }
  assert.equal(workerEnv.DB.sqlite.prepare("SELECT count(*) AS n FROM model_configs").get().n, 0);

  const custom = await saveConfig({ providerId: "custom", apiBaseUrl: "https://gateway.example.com/v1/", model: "gpt-4o-mini" });
  assert.equal(custom.status, 200);
  assert.equal((await custom.json()).config.apiBaseUrl, "https://gateway.example.com/v1");
});

test("account APIs require a signed-in, same-origin request", async t => {
  const calls = mockProvider(t);
  await saveConfig();

  for (const headers of [{ origin: "https://evil.example.com", "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "none" }, {}]) {
    assert.equal((await runGenerate({}, headers)).status, 403);
    assert.equal((await modelConfig.POST(post("/api/model-config", { providerId: "openai", model: "gpt-4o", apiKey: API_KEY }, headers))).status, 403);
    assert.equal((await modelConfig.DELETE(new Request(`${SITE}/api/model-config`, { method: "DELETE", headers }))).status, 403);
  }

  signOut();
  assert.equal((await runGenerate()).status, 401);
  assert.equal((await saveConfig()).status, 401);
  assert.equal((await modelConfig.GET()).status, 401);
  assert.equal(calls.length, 0, "nothing reaches the model provider");
});

test("each account only reads and deletes its own configuration", async () => {
  await saveConfig();
  signIn({ userId: "user-other", email: "other@example.com" });
  assert.equal((await (await modelConfig.GET()).json()).config, null);
  await modelConfig.DELETE(new Request(`${SITE}/api/model-config`, { method: "DELETE", headers: { origin: SITE } }));
  assert.equal(workerEnv.DB.sqlite.prepare("SELECT count(*) AS n FROM model_configs").get().n, 1);

  signIn();
  const deleted = await modelConfig.DELETE(new Request(`${SITE}/api/model-config`, { method: "DELETE", headers: { origin: SITE } }));
  assert.deepEqual(await deleted.json(), { deleted: true });
  assert.equal(workerEnv.DB.sqlite.prepare("SELECT count(*) AS n FROM model_configs").get().n, 0);
});

test("generation needs a saved model configuration", async t => {
  const calls = mockProvider(t);
  const response = await runGenerate();
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /API Key/);
  assert.equal(calls.length, 0);
});

test("generation returns compacted shots and sends the brief to the configured model", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  const response = await runGenerate({ duration: 4 });
  assert.equal(response.status, 200);
  const data = await response.json();

  assert.equal(data.shots.length, 1);
  assert.equal(data.shots[0].prompt, "宇航员摘下手套，伸手触碰花瓣。", "filler the user never asked for is removed");
  assert.equal(data.story.title, "月球温室");
  assert.deepEqual(data.story.structure, [["发现", "他走近花。"]]);
  assert.equal(data.visualAnalysis, "", "no visual analysis is reported without a reference image");
  assert.equal(data.generatedBy, "qwen/qwen-vl-max");
  assert.deepEqual(data.provider, { id: "openrouter", name: "OpenRouter" });
  assert.doesNotMatch(JSON.stringify(data), /sk-test/);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(calls[0].headers.get("authorization"), `Bearer ${API_KEY}`);
  assert.equal(calls[0].body.model, "qwen/qwen-vl-max");
  const [system, user] = calls[0].body.messages;
  assert.match(system.content, /本次输出语言：简体中文/);
  assert.match(system.content, /启用 FRAME 叙事对齐规则/, "the narrative-first rules are part of the system prompt");
  const brief = user.content[0].text;
  assert.match(brief, /不可偏离的创作合同/);
  assert.deepEqual(data.quality, { score: 91, warnings: ["已删除 1 处无关修饰"], removedClauses: 1 });
  assert.match(brief, /核心创意：一位宇航员在废弃的月球温室里/);
  assert.match(brief, /成片时长：4 秒/);
  assert.match(brief, /镜头数量：恰好 1 个/);
  assert.match(brief, /参考图片：未提供/);
});

test("duration must be a whole number of seconds from 1 to 30", async t => {
  const calls = mockProvider(t);
  await saveConfig();

  for (const [duration, shots] of [[1, 1], [4, 1], [5, 2], [8, 2], [15, 3], [22, 4], [26, 5], [30, 6]]) {
    const response = await runGenerate({ duration });
    assert.equal(response.status, 200, `duration ${duration}`);
    const brief = calls.at(-1).body.messages[1].content[0].text;
    assert.ok(brief.includes(`成片时长：${duration} 秒`) && brief.includes(`镜头数量：恰好 ${shots} 个\n`));
    const output = (await response.json()).shots;
    assert.equal(output.length, shots);
    let previousEnd = 0;
    for (const { time } of output) {
      const [start, end] = time.slice(0, -1).split("–").map(Number);
      assert.equal(start, previousEnd);
      assert.ok(end > start);
      previousEnd = end;
    }
    assert.equal(previousEnd, duration);
  }

  const accepted = calls.length;
  for (const duration of [0, 31, -3, 1.5, "5", null, undefined, Number.NaN]) {
    assert.equal((await runGenerate({ duration })).status, 400, `duration ${String(duration)}`);
  }
  assert.equal(calls.length, accepted, "rejected requests never reach the model");
});

test("a 30-second storyboard repairs an underfilled reply and keeps all six shots separate", async t => {
  const previous = { ...storyPackage, shots: [{ ...storyPackage.shots[0], time: "0–30s" }] };
  const expected = storyWithShots(6);
  const calls = mockProvider(t, (_url, _brief, attempt) => providerReplies["chat/completions"](attempt === 1 ? previous : expected));
  await saveConfig();

  const response = await runGenerate({ duration: 30 });
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  const planned = calls[0].body.messages[1].content[0].text;
  const repair = calls[1].body.messages[1].content[0].text;
  assert.match(planned, /第 1 镜 0–5s，.*第 6 镜 25–30s/);
  assert.match(planned, /动作怎样推进、何种变化或反应成为结束画面/);
  assert.match(repair, /上次结果镜头数量不符/);
  const { shots } = await response.json();
  assert.deepEqual(shots.map(({ time }) => time), ["0–5s", "5–10s", "10–15s", "15–20s", "20–25s", "25–30s"]);
  assert.deepEqual(shots.map(({ id }) => id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(shots.slice(1).map(({ prompt }) => prompt), expected.shots.slice(1).map(({ prompt }) => prompt));
  assert.deepEqual(formatPrompt(shots, "zh-CN", 30, "16:9").split("\n\n").slice(1).map(section => section.split("]")[0]), shots.map(({ time }) => `[${time}`));
});

test("duplicated shot text is never accepted as a multi-shot storyboard", async t => {
  const repeated = Array.from({ length: 6 }, (_, index) => ({ ...storyPackage.shots[0], id: index + 1 }));
  const calls = mockProvider(t, () => providerReplies["chat/completions"]({ ...storyPackage, shots: repeated }));
  await saveConfig();

  const response = await runGenerate({ duration: 30 });
  assert.equal(response.status, 502);
  assert.equal(calls.length, 2);
  assert.match((await response.json()).error, /生成 6 条独立分镜/);
});

test("the model is told to keep the camera still unless a move has a reason", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  const sentTo = () => ({ system: calls.at(-1).body.messages[0].content, brief: calls.at(-1).body.messages[1].content[0].text });

  // No camera style from an older client: the default applies.
  assert.equal((await runGenerate({ duration: 10 })).status, 200);
  const { system, brief } = sentTo();
  assert.match(system, /启用 FRAME 镜头语言规则/);
  assert.match(system, /固定机位是默认/);
  assert.match(system, /光必须有来源/);
  assert.match(system, /先在 direction 中定下全片影像方案/);
  assert.match(brief, /镜头风格：跟随创意。/);
  assert.match(brief, /direction：用两到三句写全片影像方案/);
  for (const stale of ["一次必要镜头", "只在确有必要时用一个短分句体现", "只写一个能帮助看清动作的可执行镜头"]) {
    assert.ok(!system.includes(stale) && !brief.includes(stale), `the old rule “${stale}” is gone`);
  }
  // The directing rules live on the server; nothing is smuggled in as a note about reference images.
  assert.match(brief, /用户对参考图的补充：输出可直接用于视频模型的动态提示词。\n/);

  for (const [cameraStyle, rule] of [["still", "全片使用三脚架固定机位"], ["handheld", "全片手持或肩扛"], ["tracking", "使用稳定器或轨道"], ["auto", "由内容决定拍法"]]) {
    assert.equal((await runGenerate({ cameraStyle })).status, 200, cameraStyle);
    assert.ok(sentTo().brief.includes(rule), `${cameraStyle} sends its own camera rule`);
  }

  // Model guides match on the family name the user typed, not on one exact spelling.
  for (const [videoModel, guide] of [["Seedance", "人物身份锚点"], ["seedance 2.0 pro", "人物身份锚点"], ["Wan 2.2", "主体与外观、场景、动作过程"], ["可灵 3.0", "对象反应"], ["Veo 3.1", "subject + action"], ["某个新模型", "使用可迁移的结构"], ["Swan Lake", "使用可迁移的结构"]]) {
    assert.equal((await runGenerate({ videoModel })).status, 200, videoModel);
    const applied = sentTo().brief.split("\n").find(line => line.startsWith("目标模型表达规则："));
    assert.ok(applied.includes(guide), `${videoModel} → ${applied}`);
  }
});

test("a full camera description and the film-wide plan reach the user intact", async t => {
  const camera = "中景 · 平视略低 · 50mm 标准镜头，浅景深 · 三脚架固定。镜头不动，只有他呼出的雾气和摘手套的动作在画面里变化；在他指尖停住的那一拍开始极慢推近约二十厘米，触到花瓣时停住，停在花瓣颤动的画面上。";
  const direction = "全片以固定机位为主，只在他伸手的一刻让镜头动一次。50mm 平视，贴近人的观看距离。光只来自温室破损的顶窗，冷的硬侧光，阴影不补。";
  const shotPrompt = "穿白色旧宇航服的宇航员停在一株花前，隔着起雾的面罩看了两秒，慢慢摘下右手手套。温室顶窗破口投下一道冷的硬侧光，只照亮他的手和花瓣边缘，其余沉在阴影里。固定机位，50mm 平视中景，人物在画面右侧，花在左前景虚焦。";
  const rich = structuredClone(storyWithShots(3));
  rich.story.direction = direction;
  rich.shots[0] = { ...rich.shots[0], camera, prompt: shotPrompt };
  mockProvider(t, () => Response.json({ choices: [{ message: { content: JSON.stringify(rich) } }] }));
  await saveConfig();

  const data = await (await runGenerate({ duration: 10 })).json();
  assert.ok(camera.length > 100 && shotPrompt.length > 100);
  assert.equal(data.shots[0].camera, camera, "the move's trigger and end frame are not cut off");
  assert.equal(data.shots[0].prompt, shotPrompt);
  assert.equal(data.story.direction, direction);
});

test("up to six reference images are sent to the model with their roles", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  const reference = index => ({ data: PNG, name: `ref-${index}.png`, role: index === 1 ? "主体 / 人物" : "场景 / 环境", note: `保留特征 ${index}` });

  const six = Array.from({ length: 6 }, (_, index) => reference(index + 1));
  const response = await runGenerate({ duration: 30, referenceImages: six, referenceImage: null });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).visualAnalysis, "参考图中的宇航员穿白色宇航服。");
  const content = calls[0].body.messages[1].content;
  assert.equal(content.filter(part => part.type === "image_url").length, 6);
  for (let index = 1; index <= 6; index += 1) {
    assert.ok(content[0].text.includes(`参考图 ${index}｜文件：ref-${index}.png｜职责：${index === 1 ? "主体 / 人物" : "场景 / 环境"}｜用户要求：保留特征 ${index}`));
  }

  // The single-image field used by older clients still works.
  assert.equal((await runGenerate({ referenceImages: undefined, referenceImage: PNG })).status, 200);
  assert.equal(calls[1].body.messages[1].content.filter(part => part.type === "image_url").length, 1);

  for (const referenceImages of [
    Array.from({ length: 7 }, (_, index) => reference(index + 1)),
    [{ ...reference(1), data: "data:image/svg+xml;base64,PHN2Zy8+" }],
    [{ ...reference(1), data: "https://example.com/a.png" }],
    [{ ...reference(1), data: "data:image/png;base64,not base64 !!" }],
    [{ ...reference(1), data: `data:image/png;base64,${"A".repeat(6_000_000)}` }],
    [null],
    ["data:image/png;base64,AAAA"],
    [{ name: "missing-data.png" }],
  ]) {
    assert.equal((await runGenerate({ referenceImages })).status, 413);
  }
  assert.equal(calls.length, 2);
});

test("scoped images are read independently per shot before directing the text-only storyboard", async t => {
  await saveConfig();
  const referenceImages = [2, 4, 8, 9].map(number => ({ number, data: `data:image/png;base64,${Buffer.from(`fixture-${number}`).toString("base64")}` }));
  const image = (number) => referenceImages.find(item => item.number === number).data;
  const vision = [];
  let final;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { messages } = JSON.parse(init.body);
    const [text, ...attachments] = messages[1].content;
    const send = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
    if (attachments.length) {
      vision.push({ brief: text.text, images: attachments.map(item => item.image_url.url) });
      return send({ visualDetails: text.text.includes("唱片店") ? "女孩穿深红双排扣外套，唱片店门口有木框玻璃窗。" : "透明雨伞有细黑色伞骨。" });
    }
    final = { system: messages[0].content, brief: text.text, attachments };
    return send({ ...storyPackage, shots: [
      { id: 1, time: "0–3s", shot: "店门", camera: "固定中景", audio: "门铃响。", visual: "穿深红外套的女孩进门。", prompt: "穿深红双排扣外套的女孩推开唱片店木框玻璃门，门铃轻响。" },
      { id: 2, time: "3–6s", shot: "伞骨", camera: "沿伞沿横移", audio: "水滴落下。", visual: "细黑色伞骨清晰可见。", prompt: "镜头沿透明伞面横移，细黑色伞骨露出，水珠落下。" },
      { id: 3, time: "6–10s", shot: "水面", camera: "固定近景", audio: "雨声减弱。", visual: "水洼里的涟漪散开。", prompt: "水洼里的涟漪慢慢散开，路面恢复平静。" },
    ] });
  });
  const result = await runGenerate({ duration: 10, cameraStyle: "still", referenceScope: "scenes", referenceImages, idea: "@图片2 的女孩走进 @图片4 的唱片店。\n特写 @图片8 的雨伞，镜头沿伞沿缓慢横移。\n水洼里的涟漪慢慢散开。" });
  assert.equal(result.status, 200);
  assert.equal(vision.length, 2);
  assert.deepEqual(vision.find(item => item.brief.includes("唱片店")).images, [image(2), image(4)]);
  assert.deepEqual(vision.find(item => item.brief.includes("雨伞")).images, [image(8)]);
  assert.ok(!vision.some(item => item.images.includes(image(9))));
  assert.deepEqual(final.attachments, []);
  assert.doesNotMatch(final.brief, /@图片|多图必须逐张分析/);
  assert.match(final.brief, /第 1 镜｜女孩走进 唱片店。\n仅此镜使用的可见特征：女孩穿深红/);
  assert.match(final.brief, /第 2 镜｜特写 雨伞，镜头沿伞沿缓慢横移。\n仅此镜使用的可见特征：透明雨伞/);
  assert.match(final.brief, /第 3 镜｜水洼里的涟漪慢慢散开。\n本镜按文字生成/);
  assert.match(final.system, /启用 FRAME 镜头语言规则/);
  assert.match(final.brief, /全片使用三脚架固定机位/);
  const output = await result.json();
  assert.match(output.shots[1].prompt, /透明伞面.*细黑色伞骨/);
  assert.doesNotMatch(JSON.stringify(output), /@图片/);
});

test("scoped input rejects stale references and sends no images for plain text", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  const scoped = { referenceScope: "scenes", referenceImages: [{ number: 2, data: PNG }] };
  assert.equal((await runGenerate({ ...scoped, idea: "特写 @图片1 的杯子。" })).status, 400);
  assert.equal((await runGenerate({ ...scoped, idea: "特写 @图2 的杯子。" })).status, 400);
  assert.equal((await runGenerate({ ...scoped, idea: "特写 @图片2 的杯子。\n镜头回到人物。", duration: 4 })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await runGenerate({ ...scoped, idea: "镜头固定，水面恢复平静。" })).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.messages[1].content.length, 1);
});

test("long storyboards keep each image anchor inside the shots for its input paragraph", async t => {
  const calls = mockProvider(t, (_url, brief) => providerReplies["chat/completions"](
    brief.includes("附件依次对应") ? { visualDetails: "温室的门有灰白色金属门框。" } : storyWithShots(6),
  ));
  await saveConfig();
  const result = await runGenerate({
    duration: 30,
    referenceScope: "scenes",
    referenceImages: [{ number: 2, data: PNG }],
    idea: "宇航员走进 @图片2 的温室。\n他伸手碰花，最后抬头。",
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 2);
  const final = calls[1].body.messages[1].content;
  assert.equal(final.length, 1);
  assert.match(final[0].text, /第 1 段（第 1–3 镜）｜宇航员走进 温室。\n仅此段使用的可见特征：温室的门有灰白色金属门框。/);
  assert.match(final[0].text, /第 2 段（第 4–6 镜）｜他伸手碰花，最后抬头。\n本段按文字生成。/);
  assert.match(final[0].text, /可见特征限于所属段落指定的镜头/);
  assert.doesNotMatch(final[0].text, /@图片/);
});

test("a scoped model reply containing an unresolved image marker is rejected", async t => {
  await saveConfig();
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { messages } = JSON.parse(init.body);
    const value = messages[1].content.length > 1 ? { visualDetails: "透明雨伞有细黑伞骨。" }
      : { ...storyPackage, shots: [{ ...storyPackage.shots[0], prompt: "特写 @图片2 里的雨伞。" }] };
    return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
  });
  const response = await runGenerate({ referenceScope: "scenes", referenceImages: [{ number: 2, data: PNG }], idea: "特写 @图片2 的雨伞。" });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /写成画面描述/);
});

test("malformed requests are refused with a 4xx, never a server error", async t => {
  const calls = mockProvider(t);
  await saveConfig();

  for (const body of ["null", "[]", '"story"', "42", "{not json"]) {
    assert.equal((await generate.POST(post("/api/generate", body))).status, 400, body);
  }
  for (const overrides of [
    { mode: "image-prompt" }, { mode: "pose-estimation" }, { mode: "idea-mentor" }, { mode: undefined },
    { idea: "" }, { idea: "   " }, { idea: 42 }, { idea: null }, { idea: ["a"] }, { idea: "字".repeat(801) },
    { genre: 7 }, { style: null }, { platform: "x".repeat(1001) }, { videoModel: {} },
    { referenceNotes: 5 }, { referenceNotes: "x".repeat(2001) },
    { cameraStyle: "drone-orbit" }, { cameraStyle: 3 }, { cameraStyle: "" },
  ]) {
    assert.equal((await runGenerate(overrides)).status, 400, JSON.stringify(overrides).slice(0, 60));
  }
  assert.equal((await generate.POST(post("/api/generate", storyRequest(), { origin: SITE, "content-type": "text/plain" }))).status, 415);
  assert.equal(calls.length, 0);
});

test("the provider the user selected decides the wire protocol", async t => {
  const calls = mockProvider(t);
  const cases = [
    // An OpenAI-compatible gateway serving a model that merely has a famous name.
    { config: { providerId: "custom", apiBaseUrl: "https://gateway.example.com/v1", model: "gpt-4o-mini" }, url: "https://gateway.example.com/v1/chat/completions", auth: ["authorization", `Bearer ${API_KEY}`] },
    { config: { providerId: "custom", apiBaseUrl: "https://gateway.example.com/v1", model: "claude-sonnet-4" }, url: "https://gateway.example.com/v1/chat/completions", auth: ["authorization", `Bearer ${API_KEY}`] },
    { config: { providerId: "openrouter", apiBaseUrl: "https://openrouter.ai/api/v1", model: "anthropic/claude-sonnet-4" }, url: "https://openrouter.ai/api/v1/chat/completions", auth: ["authorization", `Bearer ${API_KEY}`] },
    { config: { providerId: "openai", apiBaseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }, url: "https://api.openai.com/v1/responses", auth: ["authorization", `Bearer ${API_KEY}`] },
    { config: { providerId: "anthropic", apiBaseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-4" }, url: "https://api.anthropic.com/v1/messages", auth: ["x-api-key", API_KEY] },
    { config: { providerId: "gemini", apiBaseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash" }, url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", auth: ["x-goog-api-key", API_KEY] },
    // "Custom" pointed at an official host speaks that host's protocol.
    { config: { providerId: "custom", apiBaseUrl: "https://api.anthropic.com/v1", model: "claude-sonnet-4" }, url: "https://api.anthropic.com/v1/messages", auth: ["x-api-key", API_KEY] },
  ];

  for (const [index, item] of cases.entries()) {
    assert.equal((await saveConfig(item.config)).status, 200, JSON.stringify(item.config));
    const response = await runGenerate({ referenceImages: [{ data: PNG, name: "a.png", role: "主体 / 人物", note: "" }] });
    assert.equal(response.status, 200, item.url);
    assert.equal((await response.json()).shots.length, 1);
    assert.equal(calls[index].url, item.url);
    assert.equal(calls[index].headers.get(item.auth[0]), item.auth[1]);
    assert.doesNotMatch(calls[index].url, /sk-test/, "the key is never placed in the address");
    assert.match(JSON.stringify(calls[index].body), /ZmFrZSBpbWFnZSBieXRlcw==/, "the reference image is forwarded");
  }
});

test("provider failures are reported as 502 without leaking the key", async t => {
  await saveConfig();
  const scenarios = [
    [() => Response.json({ error: { message: "invalid key sk-test-0123456789abcdef" } }, { status: 401 }), /API Key 验证失败/],
    [() => Response.json({}, { status: 429 }), /额度不足或请求过多/],
    [() => Response.json({}, { status: 404 }), /找不到所选模型/],
    [() => Response.json({ choices: [{ message: { content: "抱歉，我无法输出 JSON。" } }] }), /未返回可解析的结构化内容/],
    [() => { throw new TypeError("fetch failed"); }, /连接超时或网络不可用/],
  ];
  for (const [reply, message] of scenarios) {
    mockProvider(t, reply);
    const response = await runGenerate();
    assert.equal(response.status, 502);
    const body = await response.json();
    assert.match(body.error, message);
    assert.doesNotMatch(JSON.stringify(body), /sk-test/);
    t.mock.restoreAll();
  }
});

test("a stored key that cannot be decrypted asks the user to save it again", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  // The key is bound to its owner: the same ciphertext under another account does not decrypt.
  workerEnv.DB.sqlite.exec("UPDATE model_configs SET user_id = 'user-other'");
  signIn({ userId: "user-other", email: "other@example.com" });
  const response = await runGenerate();
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /重新保存 API Key/);
  assert.equal(calls.length, 0);
});

test("generation is rate limited per account", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  for (let attempt = 1; attempt <= 30; attempt += 1) assert.equal((await runGenerate()).status, 200, `attempt ${attempt}`);
  const limited = await runGenerate();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal(calls.length, 30);

  signIn({ userId: "user-other", email: "other@example.com" });
  assert.equal((await runGenerate()).status, 400, "another account has its own allowance (and no configuration yet)");
});

test("maintenance mode blocks every API for everyone except the owners", async t => {
  const calls = mockProvider(t);
  await saveConfig();
  process.env.SITE_MAINTENANCE_MODE = "true";
  process.env.SITE_MAINTENANCE_OWNER_EMAILS = "Owner@Example.com, second@example.com";

  for (const response of [await runGenerate(), await saveConfig(), await modelConfig.GET()]) {
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "SITE_MAINTENANCE");
  }
  signOut();
  assert.equal((await runGenerate()).status, 503);
  assert.equal(calls.length, 0);

  signIn({ userId: "user-test", email: "owner@example.com" });
  assert.equal((await runGenerate()).status, 200);
});
