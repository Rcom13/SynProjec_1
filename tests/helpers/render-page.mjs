// Renders the real home page (app/page.tsx) to HTML on the server, the same way the site does
// for a first visit, so tests can assert on what a visitor actually receives.
import "./frame-modules.mjs";
import { renderToStaticMarkup } from "react-dom/server";

const { default: Home } = await import("../../app/page.tsx");

export async function renderHome() {
  return renderToStaticMarkup(await Home());
}

/** Attributes of the first element matching `<tag ...>` whose opening tag contains `marker`. */
export function attributesOf(html, tag, marker) {
  const pattern = new RegExp(`<${tag}\\b[^>]*>`, "g");
  for (const [opening] of html.matchAll(pattern)) {
    if (!opening.includes(marker)) continue;
    return Object.fromEntries(Array.from(opening.matchAll(/([a-zA-Z-]+)(?:="([^"]*)")?/g)).slice(1).map(([, name, value]) => [name, value ?? ""]));
  }
  return null;
}

/** Visible text of the page with tags removed and whitespace collapsed. */
export function textOf(html) {
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
}
