/**
 * Same-origin gate for the ComfyUI proxy.
 *
 * The proxy forwards requests to the signed-in user's Comfy backend with their stored
 * credentials, so another website must not be able to drive it through the user's browser.
 * The embedded ComfyUI frontend is served from this origin, so every legitimate request is
 * same-origin.
 */
const SAFE_METHODS = new Set(["GET", "HEAD"]);

export function isSameOriginComfyRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site")?.toLowerCase();
  const isWebSocket = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  const safeRead = SAFE_METHODS.has(request.method) && !isWebSocket;

  // "none" means the user opened the address directly (address bar, bookmark); only reads may do that.
  if (site && site !== "same-origin" && !(site === "none" && safeRead)) return false;

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).origin === new URL(request.url).origin;
    } catch {
      return false;
    }
  }

  // Browsers attach Origin to every write and every WebSocket handshake, so a write or socket
  // without it must at least be declared same-origin by the browser.
  return safeRead || site === "same-origin";
}
