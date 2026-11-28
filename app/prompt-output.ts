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

const labels = {
  "zh-CN": {
    duration: "时长",
    aspect: "画幅",
    plan: "影像方案",
    visual: "画面动作",
    camera: "运镜",
    audio: "声音",
  },
  "zh-TW": {
    duration: "時長",
    aspect: "畫幅",
    plan: "影像方案",
    visual: "畫面動作",
    camera: "運鏡",
    audio: "聲音",
  },
  ja: {
    duration: "尺",
    aspect: "画面比率",
    plan: "映像プラン",
    visual: "画面内の動き",
    camera: "カメラワーク",
    audio: "音",
  },
  en: {
    duration: "Duration",
    aspect: "Aspect ratio",
    plan: "Visual approach",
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
  direction = "",
): string {
  const copy = labels[locale];
  // The film-wide plan leads, so every shot pasted after it shares one look.
  const plan = direction.trim();
  return [
    `${copy.duration}: ${duration}s · ${copy.aspect}: ${aspect}${plan ? `\n${copy.plan}: ${plan}` : ""}`,
    ...shots.map((shot) => formatShot(shot, locale)),
  ].join("\n\n");
}
