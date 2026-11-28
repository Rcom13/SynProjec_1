import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { lintStoryPackage } from "../skills/frame-narrative-first/scripts/lint-story-output.mjs";

const source = path => readFile(new URL(path, import.meta.url), "utf8");

const focusedPackage = {
  story: {
    intent: {
      subject: "一名始终不敢听母亲最后录音的女孩。",
      goal: "在末班车驶来前拿回录音机。",
      obstacle: "录音机滑进车道，末班车已经接近。",
      turn: "女孩捡回录音机后按下播放键，并主动停下追赶。",
      outcome: "她听完告别，把录音机留在空站台上。",
    },
    logline: "女孩必须在末班车驶过前找回母亲的录音机，否则唯一的告别会被永远埋进雨水里。",
    hook: "女孩冲进车道，伸手去抓正在车轮前滑行的录音机。",
    direction: "她从追赶物件转为面对失去。每次播放都迫使她做出下一步选择。结尾用她主动松手完成告别。",
    structure: [{ description: "录音机滑入车道，女孩冲出去，司机开始鸣笛。" }],
  },
  shots: [{
    visual: "女孩冲进车道，在公交车驶近前捡起录音机；她按下播放键后突然停住。",
    camera: "中景跟随冲刺，按键时停下。",
    audio: "刹车声压过录音开头。",
    prompt: "女孩冲进车道，在公交车驶近前捡起母亲的录音机。她按下播放键后停住，镜头也随她停止，刹车声压过第一句录音。",
  }],
};

test("module 01 applies the narrative-first skill contract", async () => {
  const [focus, route, skill] = await Promise.all([
    source("../app/narrative-first.ts"),
    source("../app/api/generate/route.ts"),
    source("../skills/frame-narrative-first/SKILL.md"),
  ]);

  assert.match(focus, /先锁定五项事实/);
  assert.match(focus, /compactStoryPackage/);
  assert.match(focus, /NarrativeQuality/);
  assert.match(route, /NARRATIVE_FIRST_SYSTEM/);
  assert.match(route, /isStory\?5200/);
  assert.match(route, /不可偏离的创作合同/);
  assert.match(route, /const focused = compactStoryPackage\(parsed, locale,/);
  assert.match(route, /quality: focused\.quality/);
  assert.match(skill, /character → action → target\/obstacle → visible consequence/);
  assert.match(skill, /five-field intent contract/);
});

test("narrative-first linter accepts event-led prompts and rejects visual filler", () => {
  assert.equal(lintStoryPackage(focusedPackage).ok, true);
  const bloated = structuredClone(focusedPackage);
  bloated.shots[0].prompt = "电影级体积光穿过雨幕，戏剧性高对比光影呈现超高细节与丰富材质。";
  const result = lintStoryPackage(bloated);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some(issue => issue.code === "VISUAL_FILLER"));
  assert.ok(result.issues.some(issue => issue.code === "NO_ACTION"));
});

test("narrative-first linter requires the intent contract and rejects duplicated shot prompts", () => {
  const duplicated = structuredClone(focusedPackage);
  duplicated.shots.push({ ...duplicated.shots[0] });
  const duplicateResult = lintStoryPackage(duplicated);
  assert.equal(duplicateResult.ok, false);
  assert.ok(duplicateResult.issues.some(issue => issue.code === "DUPLICATE_PROMPT"));

  const missingIntent = structuredClone(focusedPackage);
  delete missingIntent.story.intent.turn;
  const intentResult = lintStoryPackage(missingIntent);
  assert.equal(intentResult.ok, false);
  assert.ok(intentResult.issues.some(issue => issue.path === "story.intent.turn"));
});
