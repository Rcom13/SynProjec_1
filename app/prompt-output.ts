import type { Locale } from "./i18n";

export type PromptShot = {
  id: number;
  time: string;
  shot: string;
  prompt: string;
  visual?: string;
  camera: string;
  audio: string;
};

export function directingBrief(aspect: string, duration: number): string {
  const pacing =
    duration <= 4
      ? "用一个连续镜头承载一个瞬间，运镜短而明确。"
      : "每镜只推进一个动作，把前镜的动作结果、视线或构图交给下一镜，保持人物外观、道具位置和运动方向连续。";

  return [
    `生成可直接使用的视频提示词。画幅 ${aspect}，总时长 ${duration} 秒。${pacing}`,
    "文学基底来自人物的欲望、犹豫或感官印象。保持原意，把情绪变成可拍的动作、材质、光影或声音细节。不要套用比喻、画质词或额外剧情。",
    "每条 prompt 按开场画面 → 主体动作及环境反馈 → 收尾画面写成连贯文字。具体说明人和物的空间关系与变化，写清动作如何发生。",
    "camera 单独补充可执行运镜：起始景别和机位、一个主要运动的路径与速度、跟随或换焦的对象、停在什么画面。静镜也要说明机位与画面内的运动。",
    "visual 补充主体动作和可见变化，audio 只补充与动作同步的声音、有意义的环境声或静默。各字段补充不同信息，避免同一句话重复。镜头间时间段连续、无重叠。",
  ].join("\n");
}

const labels = {
  "zh-CN": {
    duration: "时长",
    aspect: "画幅",
    visual: "画面动作",
    camera: "运镜",
    audio: "声音",
  },
  "zh-TW": {
    duration: "時長",
    aspect: "畫幅",
    visual: "畫面動作",
    camera: "運鏡",
    audio: "聲音",
  },
  ja: {
    duration: "尺",
    aspect: "画面比率",
    visual: "画面内の動き",
    camera: "カメラワーク",
    audio: "音",
  },
  en: {
    duration: "Duration",
    aspect: "Aspect ratio",
    visual: "On-screen action",
    camera: "Camera movement",
    audio: "Sound",
  },
} satisfies Record<Locale, Record<string, string>>;

function comparable(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[。.!！?？,，]+$/, "");
}

export function shotDetails(shot: PromptShot, locale: Locale) {
  const lines: { label: string; text: string }[] = [];
  const main = comparable(shot.prompt);
  for (const key of ["visual", "camera", "audio"] as const) {
    const text = shot[key]?.trim();
    if (!text) continue;
    const normalized = comparable(text);
    if (
      !normalized ||
      main.includes(normalized) ||
      lines.some((line) => comparable(line.text) === normalized)
    )
      continue;
    lines.push({ label: labels[locale][key], text });
  }
  return lines;
}

export function formatShot(shot: PromptShot, locale: Locale): string {
  const opening = `${shot.time ? `[${shot.time}] ` : ""}${shot.prompt.trim()}`;
  return [
    opening,
    ...shotDetails(shot, locale).map(({ label, text }) => `${label}: ${text}`),
  ].join("\n");
}

export function formatPrompt(
  shots: PromptShot[],
  locale: Locale,
  duration: number,
  aspect: string,
): string {
  const copy = labels[locale];
  return [
    `${copy.duration}: ${duration}s · ${copy.aspect}: ${aspect}`,
    ...shots.map((shot) => formatShot(shot, locale)),
  ].join("\n\n");
}
