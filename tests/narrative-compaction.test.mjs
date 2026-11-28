import assert from "node:assert/strict";
import test from "node:test";

const { compactStoryPackage } = await import("../app/narrative-first.ts");

const intent = { subject: "女孩", goal: "找到失踪的亲人", obstacle: "时间正在倒流", turn: "她打开怀表", outcome: "亲人出现在倒影里" };

function storyPackage() {
  return {
    visualAnalysis: "参考图是雨夜的便利店门口。",
    story: {
      title: "雨夜怀表",
      logline: "女孩发现怀表正在倒转。画面充满电影感。",
      hook: "她必须在天亮前做出选择。",
      direction: "",
      intent,
      structure: [{ title: "开端", description: "她走进便利店。她走进便利店。", time: "0-5s" }],
    },
    shots: [
      { id: 1, time: "0-3s", shot: "近景", visual: "女孩推开门。", camera: "缓慢推进。", audio: "雨声。", prompt: "女孩推开便利店的门。超高细节。" },
      { id: "x", time: "3-6s", shot: "远景", visual: "静止的街道。", camera: "", audio: "", prompt: "梦幻氛围。" },
    ],
  };
}

test("compactStoryPackage removes filler, de-duplicates, and reports what it cut", () => {
  const result = compactStoryPackage(storyPackage(), "zh-CN", { sourceText: "雨夜便利店" });

  assert.equal(result.story.logline, "女孩发现怀表正在倒转。");
  assert.equal(result.story.structure[0].description, "她走进便利店。");
  assert.equal(result.shots[0].prompt, "女孩推开便利店的门。");
  assert.equal(result.shots[1].prompt, "");
  assert.equal(result.shots[1].id, 0, "a non-integer id is normalised");
  assert.deepEqual(result.story.intent, intent);
  assert.equal(result.visualAnalysis, "", "no visual analysis without a reference image");

  assert.equal(result.quality.removedClauses, 3);
  assert.equal(result.quality.score, 65);
  assert.deepEqual(result.quality.warnings, ["部分镜头缺少明确动作", "已删除 3 处无关修饰"]);
});

test("compactStoryPackage keeps wording the user asked for and action clauses", () => {
  const input = storyPackage();
  input.shots[0].prompt = "女孩推开门，体积光洒落。";
  const result = compactStoryPackage(input, "zh-CN", { sourceText: "我想要电影感的雨夜", hasReferenceImage: true });

  assert.equal(result.story.logline, "女孩发现怀表正在倒转。画面充满电影感。", "a term from the user's own brief is not filler");
  assert.equal(result.shots[0].prompt, "女孩推开门，体积光洒落。", "a clause that carries an action survives");
  assert.equal(result.visualAnalysis, "参考图是雨夜的便利店门口。");
  assert.equal(result.quality.removedClauses, 1);
});

test("compactStoryPackage trims long fields at a sentence boundary per locale", () => {
  const input = storyPackage();
  input.story.title = "标".repeat(60);
  input.story.logline = Array.from({ length: 20 }, (_, index) => `第${index + 1}次她推开那扇门。`).join("");
  const chinese = compactStoryPackage(input, "zh-CN");
  assert.equal(chinese.story.title, `${"标".repeat(28)}…`);
  assert.ok(chinese.story.logline.length <= 111);
  assert.match(chinese.story.logline, /。…$/);

  input.story.title = "T".repeat(100);
  const english = compactStoryPackage(input, "en");
  assert.equal(english.story.title, `${"T".repeat(72)}…`);
  assert.equal(english.story.logline, input.story.logline, "the Latin limit is wider than the CJK one");
});

test("compactStoryPackage survives malformed model output", () => {
  for (const broken of [null, "text", [], { story: "x", shots: "y" }, { story: { structure: [null, 3] }, shots: [null, "shot"] }]) {
    const result = compactStoryPackage(broken, "en");
    assert.deepEqual(result.story.intent, { subject: "", goal: "", obstacle: "", turn: "", outcome: "" });
    assert.equal(result.quality.removedClauses, 0);
    assert.ok(result.quality.warnings.includes("故事骨架存在缺项"));
    assert.ok(result.quality.score >= 0 && result.quality.score <= 100);
    for (const shot of result.shots) assert.equal(shot.prompt, "");
  }
});
