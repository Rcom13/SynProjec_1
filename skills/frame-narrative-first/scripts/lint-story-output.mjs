#!/usr/bin/env node
import { readFile } from "node:fs/promises";

const filler = /电影级(?:光影|照明|质感)|体积光|戏剧性(?:光影|照明|对比)|精致(?:光线|材质|纹理)|丰富(?:材质|纹理)|超高细节|高级电影质感|cinematic lighting|volumetric light|dramatic (?:lighting|contrast)|ultra[- ]?detailed|rich textures?/gi;
const action = /冲|跑|走|抓|拿|推|拉|扔|递|打开|关闭|按下|转身|抬头|拒绝|选择|躲|追|停|跳|说|喊|写|撕|砸|撞|拾|捡|交换|交出|发现|揭开|离开|进入|returns?|runs?|walks?|grabs?|takes?|pushes?|pulls?|throws?|hands?|opens?|closes?|presses?|turns?|refuses?|chooses?|hides?|chases?|stops?|jumps?|says?|shouts?|writes?|tears?|breaks?|finds?|reveals?|leaves?|enters?/i;

function text(value) { return typeof value === "string" ? value.trim() : ""; }
function check(value, path, max, issues) {
  const current = text(value);
  if (!current) issues.push({ path, code: "EMPTY", message: "缺少叙事内容" });
  if (current.length > max) issues.push({ path, code: "TOO_LONG", message: `长度 ${current.length}，建议不超过 ${max}` });
  const matches = current.match(filler) || [];
  if (matches.length) issues.push({ path, code: "VISUAL_FILLER", message: `发现无默认必要性的视觉修饰：${[...new Set(matches)].join("、")}` });
  return current;
}

export function lintStoryPackage(payload) {
  const issues = [];
  const intent = payload?.story?.intent || {};
  for (const field of ["subject", "goal", "obstacle", "turn", "outcome"]) check(intent[field], `story.intent.${field}`, 180, issues);
  check(payload?.story?.logline, "story.logline", 180, issues);
  check(payload?.story?.hook, "story.hook", 120, issues);
  check(payload?.story?.direction, "story.direction", 280, issues);
  for (const [index, item] of (payload?.story?.structure || []).entries()) check(item?.description ?? item?.[1], `story.structure[${index}]`, 190, issues);
  for (const [index, shot] of (payload?.shots || []).entries()) {
    const visual = check(shot?.visual, `shots[${index}].visual`, 180, issues);
    const prompt = check(shot?.prompt, `shots[${index}].prompt`, 360, issues);
    check(shot?.camera, `shots[${index}].camera`, 90, issues);
    check(shot?.audio, `shots[${index}].audio`, 90, issues);
    if (!action.test(visual)) issues.push({ path: `shots[${index}].visual`, code: "NO_VISUAL_ACTION", message: "画面描述未检测到明确动作" });
    if (!action.test(prompt)) issues.push({ path: `shots[${index}].prompt`, code: "NO_ACTION", message: "模型提示词未检测到明确动作" });
  }
  const promptKeys = new Set();
  for (const [index, shot] of (payload?.shots || []).entries()) {
    const key = text(shot?.prompt).toLowerCase().replace(/[\s，,。.!！?？；;：:、'"“”‘’()[\]{}]/g, "");
    if (key && promptKeys.has(key)) issues.push({ path: `shots[${index}].prompt`, code: "DUPLICATE_PROMPT", message: "镜头提示词与前文重复" });
    promptKeys.add(key);
  }
  return { ok: issues.length === 0, issues };
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll("\\", "/")}` || import.meta.url === `file://${process.argv[1]?.replaceAll("\\", "/")}`) {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: node lint-story-output.mjs <story-package.json>");
    process.exit(2);
  }
  const result = lintStoryPackage(JSON.parse(await readFile(input, "utf8")));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}
