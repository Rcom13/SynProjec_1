// The text a user copies out of the result panel.
import assert from "node:assert/strict";
import test from "node:test";
import "./helpers/frame-modules.mjs";

const { formatPrompt, formatShot, shotDetails } = await import("../app/prompt-output.ts");

const shots = [
  { id: 1, time: "0-4s", shot: "中景·固定", prompt: "宇航员停在花前，慢慢摘下右手手套。", visual: "宇航员停在花前，慢慢摘下右手手套。", camera: "中景 · 平视 · 50mm · 三脚架固定。", audio: "手套卡扣松开的一声轻响。" },
  { id: 2, time: "4-10s", shot: "特写·缓推", prompt: "他的指尖停在花瓣前，停了一拍才轻轻碰上去。", camera: "特写 · 85mm · 手持，指尖停住时缓推，触到花瓣时停住。", audio: "" },
];

test("the full prompt opens with the film-wide visual plan", () => {
  const direction = "全片固定机位为主，光只来自顶窗的冷硬侧光。";
  const text = formatPrompt(shots, "zh-CN", 10, "16:9", `  ${direction}  `);
  const [header, first, second] = text.split("\n\n");

  assert.equal(header, `时长: 10s · 画幅: 16:9\n影像方案: ${direction}`);
  assert.equal(first, "[0-4s] 宇航员停在花前，慢慢摘下右手手套。\n运镜: 中景 · 平视 · 50mm · 三脚架固定。\n声音: 手套卡扣松开的一声轻响。", "a detail that only repeats the prompt is left out");
  assert.equal(second, "[4-10s] 他的指尖停在花瓣前，停了一拍才轻轻碰上去。\n运镜: 特写 · 85mm · 手持，指尖停住时缓推，触到花瓣时停住。");

  // Without a plan the header is the single line it always was.
  assert.equal(formatPrompt(shots, "zh-CN", 10, "16:9").split("\n\n")[0], "时长: 10s · 画幅: 16:9");
  assert.equal(formatPrompt(shots, "zh-CN", 10, "16:9", "   ").split("\n\n")[0], "时长: 10s · 画幅: 16:9");
});

test("labels follow the prompt language", () => {
  assert.equal(formatPrompt(shots, "en", 10, "9:16", "Locked-off camera.").split("\n\n")[0], "Duration: 10s · Aspect ratio: 9:16\nVisual approach: Locked-off camera.");
  assert.equal(formatPrompt(shots, "ja", 10, "1:1", "固定カメラ。").split("\n\n")[0], "尺: 10s · 画面比率: 1:1\n映像プラン: 固定カメラ。");
  assert.deepEqual(shotDetails(shots[1], "en").map(({ label }) => label), ["Camera movement"]);
  assert.equal(formatShot(shots[1], "zh-TW").split("\n")[1].startsWith("運鏡: "), true);
});
