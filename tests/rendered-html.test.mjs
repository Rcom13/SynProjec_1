// What a visitor receives: the real home page (app/page.tsx) rendered to HTML, in each of the
// states the server can put it in. API behaviour is covered in api-routes.test.mjs.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test, { beforeEach } from "node:test";
import { createD1 } from "./helpers/d1-sqlite.mjs";
import { signIn, signOut } from "./helpers/frame-modules.mjs";
import { attributesOf, renderHome, textOf } from "./helpers/render-page.mjs";

const APP = new URL("../app/", import.meta.url);
const frontendSources = () => readdirSync(APP).filter(name => name.endsWith(".tsx")).map(name => [name, readFileSync(new URL(name, APP), "utf8")]);

beforeEach(() => {
  delete process.env.SITE_MAINTENANCE_MODE;
  delete process.env.SITE_MAINTENANCE_OWNER_EMAILS;
  signOut();
});

test("a signed-out visitor gets the whole prompt workbench and a way to sign in", async () => {
  const html = await renderHome();
  const text = textOf(html);

  for (const label of ["提示词工作台", "文生文", "单图生文", "多图生文", "视频时长", "画幅比例", "视觉风格", "镜头风格", "提示词语言", "目标模型", "生成视频提示词", "提示词输出", "文生图", "图片预览"]) {
    assert.ok(text.includes(label), `page shows “${label}”`);
  }
  assert.equal(attributesOf(html, "a", 'class="sign-in"').href, "/signin-with-chatgpt?return_to=%2F");
  assert.ok(!text.includes("退出"), "no sign-out link without an account");
  assert.ok(text.includes("登录后可保存并使用模型连接"), "the model dialog explains that sign-in comes first");

  for (const removed of ["ComfyUI 工作流", "月球温室示例分镜", "姿势", "Pose", "/comfy/", "<iframe"]) {
    assert.ok(!html.includes(removed), `no trace of “${removed}”`);
  }
});

test("form limits in the page match what the generation API accepts", async () => {
  const html = await renderHome();

  const duration = attributesOf(html, "input", 'type="number"');
  assert.deepEqual([duration.min, duration.max, duration.step, duration.value], ["1", "30", "1", "10"]);
  assert.ok("required" in duration);
  const slider = attributesOf(html, "input", 'type="range"');
  assert.deepEqual([slider.min, slider.max, slider.step], ["1", "30", "1"]);

  const idea = attributesOf(html, "textarea", 'id="idea"');
  assert.equal(idea.maxLength, "800");
  assert.ok("required" in idea);
  assert.equal(attributesOf(html, "input", 'id="target-model"').maxLength, "80");

  // Every control is reachable by name for assistive technology.
  for (const name of ["画幅比例", "视觉风格", "镜头风格", "提示词语言"]) assert.ok(attributesOf(html, "select", `aria-label="${name}"`), name);

  // The camera styles offered are exactly the ones the API accepts, and the default is the first.
  const { CAMERA_STYLES } = await import("../app/camera-language.ts");
  const cameraSelect = html.slice(html.indexOf('aria-label="镜头风格"'));
  const offered = [...cameraSelect.slice(0, cameraSelect.indexOf("</select>")).matchAll(/<option value="([^"]+)"( selected="")?>([^<]+)</g)];
  assert.deepEqual(offered.map(([, id, , name]) => [id, name]), CAMERA_STYLES.map(({ id, name }) => [id, name]));
  assert.deepEqual(offered.filter(([, , selected]) => selected).map(([, id]) => id), ["auto"]);
  assert.ok(textOf(html).includes(`镜头风格 · ${CAMERA_STYLES[0].detail}`), "the chosen style is explained");
  for (const id of ["idea", "duration", "target-model"]) assert.ok(html.includes(`<label for="${id}">`), `label for ${id}`);
  assert.equal(attributesOf(html, "button", 'type="submit"').class, "generate-button");
});

test("a signed-in visitor sees their account and a sign-out link", async () => {
  signIn({ userId: "user-amy", email: "amy@example.com" });
  const html = await renderHome();
  const text = textOf(html);

  assert.equal(attributesOf(html, "span", 'class="account"').title, "amy@example.com");
  assert.ok(html.includes('href="/signout-with-chatgpt?return_to=%2F"'));
  assert.ok(!html.includes('class="sign-in"'), "no sign-in prompt once signed in");
  assert.ok(text.includes("读取模型配置"), "the saved model connection is loaded after sign-in");
  assert.ok(!html.includes("user-amy"), "the internal account id is not rendered");
});

test("maintenance mode shows visitors only the maintenance page", async () => {
  process.env.SITE_MAINTENANCE_MODE = "on";
  process.env.SITE_MAINTENANCE_OWNER_EMAILS = "owner@example.com";

  const anonymous = await renderHome();
  assert.ok(textOf(anonymous).includes("SYSTEM MAINTENANCE"));
  assert.ok(!anonymous.includes("generate-button") && !anonymous.includes("<form"), "the workbench is not served");
  assert.ok(anonymous.includes('href="/signin-with-chatgpt?return_to=%2F"'), "a maintainer can still sign in");

  signIn({ userId: "user-amy", email: "amy@example.com" });
  const visitor = await renderHome();
  assert.ok(textOf(visitor).includes("SYSTEM MAINTENANCE"));
  assert.ok(!visitor.includes("generate-button"));
  assert.ok(visitor.includes('href="/signout-with-chatgpt?return_to=%2F"'), "a signed-in visitor can switch account");

  signIn({ userId: "user-owner", email: "Owner@Example.com" });
  const owner = await renderHome();
  assert.ok(owner.includes("generate-button"), "an owner still gets the workbench");
  assert.ok(!textOf(owner).includes("SYSTEM MAINTENANCE"));

  for (const off of ["false", "0", "", "off"]) {
    process.env.SITE_MAINTENANCE_MODE = off;
    signOut();
    assert.ok((await renderHome()).includes("generate-button"), `SITE_MAINTENANCE_MODE=${JSON.stringify(off)} leaves the site open`);
  }
});

test("the frontend calls every API route that exists, and only those", () => {
  const called = new Set();
  for (const [, source] of frontendSources()) for (const [, name] of source.matchAll(/["'`]\/api\/([a-z-]+)/g)) called.add(name);
  const routes = readdirSync(new URL("api/", APP)).filter(name => existsSync(new URL(`api/${name}/route.ts`, APP)));

  assert.deepEqual([...called].sort(), ["generate", "generate-image", "model-config"]);
  assert.deepEqual(routes.sort(), [...called].sort(), "no API route is left without a caller, and no call is left without a route");
});

test("the browser keeps only the text draft; keys and images go to the server", () => {
  const studio = Object.fromEntries(frontendSources())["Studio.tsx"];

  const stored = [...studio.matchAll(/(?:localStorage|sessionStorage)\.setItem\(\s*"([^"]+)",\s*JSON\.stringify\(([^)]*)\)/g)].map(([, key, value]) => [key, value.replace(/\s+/g, " ").trim()]);
  assert.deepEqual(stored, [["frame-prompt-draft-v1", "{ idea, duration, aspect, cameraStyle }"]]);
  assert.equal((studio.match(/(?:localStorage|sessionStorage)\.setItem\(/g) || []).length, 1);
  assert.doesNotMatch(studio, /document\.cookie/);

  // The request the page sends is the one api-routes.test.mjs exercises.
  assert.match(studio, /fetch\("\/api\/generate",/);
  assert.match(studio, /mode: "story",/);
  assert.match(studio, /\n\s+cameraStyle,\n\s+duration,/);
  assert.doesNotMatch(studio, /referenceNotes/, "directing rules are no longer sent from the browser");
  assert.match(studio, /referenceImages: references\.map\(\s*\(\{ data, name, role, note \}\) =>\s*\(\{/);
  assert.match(studio, /referenceScope: "scenes",\s*referenceImages: references\s*\.filter\(\(\{ number \}\) => cited\.has\(number\)\)/);
});

test("data saved by removed features is kept: migrations only ever add tables", () => {
  const tables = createD1().sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(row => row.name);
  assert.deepEqual(tables, ["api_rate_limits", "comfy_backend_configs", "image_generation_configs", "model_configs", "model_service_connections", "saved_model_connections", "video_generation_configs"]);

  const migrations = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql"))) {
    assert.doesNotMatch(readFileSync(new URL(file, migrations), "utf8"), /\b(DROP|DELETE|TRUNCATE)\b/i, file);
  }
  const schema = readFileSync(new URL("../db/schema.ts", import.meta.url), "utf8");
  for (const table of tables) assert.ok(schema.includes(`"${table}"`), `db/schema.ts still declares ${table}`);
});
