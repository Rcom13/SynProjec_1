import type { Locale } from "./i18n";

export const NARRATIVE_FIRST_SYSTEM = `启用 FRAME 叙事对齐规则：
1. 在写任何镜头前，先锁定五项事实：谁、想要什么、受到什么阻碍、哪次行动改变了局面、最终留下什么结果。输出中的所有段落和镜头都必须服务于这五项事实。
2. 人物、动作、对象、因果与可见结果是内容主体。题材改变冲突的运行方式，风格只改变必要的呈现方式，不能替代事件。
3. 每个镜头只推进一个事件节拍，并按“人物或主体 → 可执行动作 → 对象或阻碍 → 可见结果”组织。相邻镜头必须由前一镜的结果触发。
4. prompt 必须以人物、主体或正在发生的事件开头。不能以光线、氛围、镜头术语、画质词或风格形容词开头。
5. 不得添加电影感、体积光、超高细节、梦幻氛围、精致光影这类没有具体内容的画质词和氛围词，除非用户明确要求。有明确来源的光（来自哪扇窗或哪盏灯、从哪一侧、是硬是软）、可见的材质反应和空间关系不属于装饰，应当保留。
6. visual 只写谁做了什么以及发生了什么变化；camera 按镜头语言规则写清这一镜的拍法；audio 只保留会改变叙事意义的声音、台词或沉默。
7. 每条 prompt 通常为三到五句。中文、繁体中文或日文控制在 120—260 字符；英文控制在 70—150 词。不同镜头不得复用相同的装饰性尾句。
8. visualAnalysis 只列出本次剧情真正使用的参考图锚点。没有参考图时必须返回空字符串，不能编造视觉分析。
9. 返回前执行“删除测试”：删掉一句后，如果人物、动作、因果、连续性、镜头设计和用户硬性要求都没有损失，就删除这句。模型适配只能调整结构和术语，不能增加无关内容。`;

type UnknownRecord = Record<string, unknown>;

export type StoryIntent = {
  subject: string;
  goal: string;
  obstacle: string;
  turn: string;
  outcome: string;
};

export type NarrativeQuality = {
  score: number;
  removedClauses: number;
  warnings: string[];
};

type NarrativeOptions = {
  sourceText?: string;
  hasReferenceImage?: boolean;
};

const DECORATIVE_TERMS = [
  "电影感", "体积光", "超高细节", "极致细节", "梦幻氛围", "氛围感", "高级感", "精致光影",
  "cinematic lighting", "volumetric light", "ultra detailed", "highly detailed", "masterpiece", "best quality",
];

const EVENT_TERMS = [
  "走", "跑", "停", "看", "拿", "放", "推", "拉", "打开", "关闭", "发现", "追", "逃", "阻止", "选择", "失去", "改变", "倒下", "站起", "转身", "递给", "抓住", "松开", "出现", "消失", "撞", "喊", "回答", "拒绝",
  "walk", "run", "stop", "look", "take", "put", "open", "close", "find", "chase", "escape", "choose", "change", "fall", "turn", "grab", "release", "appear", "disappear", "refuse",
];

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : {};
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function sentenceKey(value: string) {
  return value.toLowerCase().replace(/[\s，,。.!！?？；;：:、'"“”‘’()[\]{}]/g, "");
}

function splitClauses(value: string) {
  return value.split(/(?<=[。！？!?；;])\s*/).map(item => item.trim()).filter(Boolean);
}

function compact(value: unknown, limit: number) {
  const normalized = asString(value).replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  const seen = new Set<string>();
  const unique = splitClauses(normalized).filter(sentence => {
    const key = sentenceKey(sentence);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join("");
  if (unique.length <= limit) return unique;
  const window = unique.slice(0, limit);
  const breaks = ["。", "！", "？", ".", "!", "?", "；", ";"].map(mark => window.lastIndexOf(mark));
  const end = Math.max(...breaks);
  return `${(end >= Math.floor(limit * 0.55) ? window.slice(0, end + 1) : window).trim()}…`;
}

function pruneDecoration(value: unknown, sourceText: string) {
  const text = asString(value).replace(/\s+/g, " ").trim();
  if (!text) return { text: "", removed: 0 };
  let removed = 0;
  const clauses = splitClauses(text).filter(clause => {
    const decorative = DECORATIVE_TERMS.some(term => clause.toLowerCase().includes(term.toLowerCase()) && !sourceText.toLowerCase().includes(term.toLowerCase()));
    const eventful = EVENT_TERMS.some(term => clause.toLowerCase().includes(term.toLowerCase()));
    if (decorative && !eventful) {
      removed += 1;
      return false;
    }
    return true;
  });
  return { text: clauses.join(""), removed };
}

function normalizeIntent(value: unknown, latin: boolean): StoryIntent {
  const intent = asRecord(value);
  const limit = latin ? 160 : 64;
  return {
    subject: compact(intent.subject, limit),
    goal: compact(intent.goal, limit),
    obstacle: compact(intent.obstacle, limit),
    turn: compact(intent.turn, limit),
    outcome: compact(intent.outcome, limit),
  };
}

function qualityScore(intent: StoryIntent, shots: UnknownRecord[], removedClauses: number) {
  const intentCoverage = Object.values(intent).filter(Boolean).length / 5;
  const shotCoverage = shots.length ? shots.filter(shot => EVENT_TERMS.some(term => `${asString(shot.visual)} ${asString(shot.prompt)}`.toLowerCase().includes(term.toLowerCase()))).length / shots.length : 0;
  const score = Math.round(Math.max(0, Math.min(100, intentCoverage * 46 + shotCoverage * 46 + Math.min(shots.length, 8)) - Math.min(removedClauses * 2, 12)));
  const warnings: string[] = [];
  if (intentCoverage < 1) warnings.push("故事骨架存在缺项");
  if (shotCoverage < 0.72) warnings.push("部分镜头缺少明确动作");
  if (removedClauses > 0) warnings.push(`已删除 ${removedClauses} 处无关修饰`);
  return { score, warnings };
}

export function compactStoryPackage(parsed: unknown, locale: Locale, options: NarrativeOptions = {}) {
  const latin = locale === "en";
  const root = asRecord(parsed);
  const story = asRecord(root.story);
  const structure = Array.isArray(story.structure) ? story.structure.map(asRecord) : [];
  const shots = Array.isArray(root.shots) ? root.shots.map(asRecord) : [];
  const sourceText = options.sourceText ?? "";
  let removedClauses = 0;
  const clean = (value: unknown, limit: number) => {
    const pruned = pruneDecoration(value, sourceText);
    removedClauses += pruned.removed;
    return compact(pruned.text, limit);
  };
  const intent = normalizeIntent(story.intent, latin);
  const normalizedShots = shots.map(shot => ({
    ...shot,
    id: Number.isInteger(shot.id) ? Number(shot.id) : 0,
    time: compact(shot.time, 32),
    shot: compact(shot.shot, latin ? 80 : 28),
    visual: clean(shot.visual, latin ? 300 : 120),
    // Room for shot size, angle, lens, support and one motivated move with its end frame.
    camera: clean(shot.camera, latin ? 420 : 170),
    audio: clean(shot.audio, latin ? 130 : 54),
    prompt: clean(shot.prompt, latin ? 900 : 340),
  }));
  const visualAnalysis = options.hasReferenceImage ? clean(root.visualAnalysis, latin ? 300 : 140) : "";
  const normalizedStory = {
    ...story,
    title: compact(story.title, latin ? 72 : 28),
    logline: clean(story.logline, latin ? 260 : 110),
    hook: clean(story.hook, latin ? 180 : 72),
    direction: clean(story.direction, latin ? 620 : 260),
    intent,
    structure: structure.map(item => ({
      ...item,
      title: compact(item.title, latin ? 72 : 28),
      description: clean(item.description, latin ? 260 : 120),
      time: compact(item.time, 32),
    })),
  };
  const scored = qualityScore(intent, normalizedShots, removedClauses);
  const quality: NarrativeQuality = { ...scored, removedClauses };
  return {
    visualAnalysis,
    story: normalizedStory,
    shots: normalizedShots,
    quality,
  };
}
