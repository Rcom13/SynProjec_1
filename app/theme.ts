export const themes = [
  { id: "night", name: "夜幕" },
  { id: "daylight", name: "日光" },
  { id: "amber", name: "琥珀" },
] as const;

export type Theme = (typeof themes)[number]["id"];

const themeKey = "frame-theme-v1";

export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    const match = themes.find(({ id }) => id === saved);
    if (match) return match.id;
  } catch {
    // Storage can be disabled while the theme remains usable for this visit.
  }
  return "night";
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(themeKey, theme);
  } catch {
    // Keep the selected theme for this visit.
  }
}
