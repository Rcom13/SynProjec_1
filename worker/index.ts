/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { getStoredComfyConfig, type ComfyAuthMode } from "../db/comfy-config";
import { isSameOriginComfyRequest } from "./comfy-origin";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  SITE_MAINTENANCE_MODE?: string;
  SITE_MAINTENANCE_OWNER_EMAILS?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  "connect-src 'self' https: wss:",
  "frame-src 'self'",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

const COMFY_CONTENT_SECURITY_POLICY = [
  "default-src 'self' data: blob: https: wss:",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self' https:",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "font-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline' https:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "connect-src 'self' https: wss:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "upgrade-insecure-requests",
].join("; ");

const ENABLED_VALUES = new Set(["1", "true", "on", "enabled"]);
const COMFY_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "DELETE"]);
const COMFY_REQUEST_LIMIT = 64 * 1024 * 1024;
const RATE_LIMIT_SWEEP_CHANCE = 1 / 64;

function edgeMaintenanceResponse(request: Request, env: Env) {
  if (!ENABLED_VALUES.has((env.SITE_MAINTENANCE_MODE || "").trim().toLowerCase())) return null;
  const email = (request.headers.get("oai-authenticated-user-email") || "").trim().toLowerCase();
  const owners = (env.SITE_MAINTENANCE_OWNER_EMAILS || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  if (email && owners.includes(email)) return null;
  return Response.json({ error: "FRAME 当前处于维护模式，请稍后再试。", code: "SITE_MAINTENANCE" }, {
    status: 503,
    headers: { "Cache-Control": "no-store", "Retry-After": "3600" },
  });
}

async function enforceComfyProxyLimit(db: D1Database, userId: string) {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / 60) * 60;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId)));
  const identity = Array.from(digest.slice(0, 12)).map(value => value.toString(16).padStart(2, "0")).join("");
  const bucket = `comfy-proxy:${identity}:${windowStart}`;
  const row = await db.prepare("INSERT INTO api_rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count").bind(bucket, windowStart + 120).first<{ count: number }>();
  // Same sampled sweep as app/api-security.ts, so users who only use ComfyUI still prune the table.
  if (Math.random() < RATE_LIMIT_SWEEP_CHANCE) await db.prepare("DELETE FROM api_rate_limits WHERE expires_at < ?").bind(now - 3600).run().catch(() => undefined);
  return Number(row?.count || 1) <= 180;
}

async function boundedBody(request: Request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > COMFY_REQUEST_LIMIT) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > COMFY_REQUEST_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function secureResponse(response: Response, url: URL) {
  const headers = new Headers(response.headers);
  const isComfyFrontend = url.pathname.startsWith("/comfy/");
  headers.set("Content-Security-Policy", isComfyFrontend ? COMFY_CONTENT_SECURITY_POLICY : CONTENT_SECURITY_POLICY);
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", isComfyFrontend ? "SAMEORIGIN" : "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=(), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("X-Permitted-Cross-Domain-Policies", "none");
  if (url.pathname.startsWith("/api/") || headers.get("content-type")?.includes("text/html")) headers.set("Cache-Control", "no-store");
  else if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/assets/")) headers.set("Cache-Control", "public, max-age=31536000, immutable");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function upstreamAuthHeaders(authMode: ComfyAuthMode, apiKey: string) {
  if (authMode === "x-api-key") return { "X-API-Key": apiKey };
  if (authMode === "bearer") return { Authorization: `Bearer ${apiKey}` };
  return {};
}

function proxyHeaders(request: Request, authMode: ComfyAuthMode, apiKey: string) {
  const headers = new Headers(request.headers);
  for (const name of [
    "cookie", "host", "origin", "referer", "content-length", "authorization", "x-api-key",
    "oai-authenticated-user-id", "oai-authenticated-user-email", "oai-authenticated-user-full-name",
    "oai-authenticated-user-full-name-encoding", "cf-connecting-ip", "cf-ipcountry", "cf-ray",
    "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto",
  ]) headers.delete(name);
  for (const [name, value] of Object.entries(upstreamAuthHeaders(authMode, apiKey))) headers.set(name, value);
  return headers;
}

async function injectCloudPromptKey(rawBody: Uint8Array, apiKey: string) {
  if (rawBody.byteLength > 8_388_608) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(rawBody)) as Record<string, unknown>;
    const extra = body.extra_data && typeof body.extra_data === "object" ? body.extra_data as Record<string, unknown> : {};
    body.extra_data = { ...extra, api_key_comfy_org: apiKey };
    return JSON.stringify(body);
  } catch {
    return null;
  }
}

async function proxyComfyRequest(request: Request, userId: string, url: URL) {
  if (!COMFY_METHODS.has(request.method)) return Response.json({ error: "Unsupported ComfyUI request method", code: "COMFY_METHOD_BLOCKED" }, { status: 405 });
  const config = await getStoredComfyConfig(userId);
  if (!config) return Response.json({ error: "ComfyUI backend is not configured" }, { status: 428 });
  const suffix = url.pathname.slice("/comfy".length);
  const upstream = new URL(`${config.baseUrl.replace(/\/+$/, "")}${suffix}${url.search}`);
  const isWebSocket = suffix === "/ws" && request.headers.get("upgrade")?.toLowerCase() === "websocket";
  if (isWebSocket && config.mode === "cloud" && config.apiKey) upstream.searchParams.set("token", config.apiKey);
  const headers = proxyHeaders(request, config.authMode, config.apiKey);
  let body: BodyInit | null | undefined;
  if (request.method !== "GET" && request.method !== "HEAD") {
    body = await boundedBody(request);
    if (!body) return Response.json({ error: "ComfyUI request is too large", code: "COMFY_REQUEST_TOO_LARGE" }, { status: 413 });
  }
  if (config.mode === "cloud" && suffix === "/api/prompt" && request.method === "POST") {
    const injected = await injectCloudPromptKey(body instanceof Uint8Array ? body : new Uint8Array(), config.apiKey);
    if (!injected) return Response.json({ error: "Invalid or oversized workflow" }, { status: 400 });
    body = injected;
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(new Request(upstream, {
    method: request.method,
    headers,
    body,
    redirect: "manual",
  }));
  if (isWebSocket) return response;
  const responseSize = Number(response.headers.get("content-length") || 0);
  if (Number.isFinite(responseSize) && responseSize > COMFY_REQUEST_LIMIT) {
    await response.body?.cancel().catch(() => undefined);
    return Response.json({ error: "ComfyUI response is too large", code: "COMFY_RESPONSE_TOO_LARGE" }, { status: 502 });
  }
  const responseHeaders = new Headers(response.headers);
  for (const name of ["set-cookie", "content-security-policy", "x-frame-options", "access-control-allow-origin", "access-control-allow-credentials"]) responseHeaders.delete(name);
  responseHeaders.set("Cache-Control", suffix.startsWith("/api/") || suffix.startsWith("/internal/") ? "no-store" : "private, max-age=300");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: responseHeaders });
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/comfy/")) {
      const maintenance = edgeMaintenanceResponse(request, env);
      if (maintenance) return secureResponse(maintenance, url);
    }

    const isBundledComfyCoreExtension = url.pathname.startsWith("/comfy/extensions/core/");
    const isComfyBackendRequest =
      (!isBundledComfyCoreExtension && /^\/comfy\/(?:api|internal|extensions|templates)(?:\/|$)/.test(url.pathname)) ||
      url.pathname === "/comfy/ws";

    if (isComfyBackendRequest) {
      const userId = request.headers.get("oai-authenticated-user-id");
      if (!userId) return Response.json({ error: "Sign in to connect ComfyUI" }, { status: 401 });
      if (!isSameOriginComfyRequest(request)) return Response.json({ error: "Cross-site ComfyUI request blocked", code: "COMFY_CROSS_SITE_BLOCKED" }, { status: 403 });
      if (!await enforceComfyProxyLimit(env.DB, userId)) return Response.json({ error: "ComfyUI requests are temporarily limited", code: "COMFY_RATE_LIMIT" }, { status: 429, headers: { "Retry-After": "60" } });
      try {
        return await proxyComfyRequest(request, userId, url);
      } catch {
        return Response.json({ error: "ComfyUI backend is unreachable" }, { status: 502 });
      }
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      const response = await handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
      return secureResponse(response, url);
    }

    return secureResponse(await handler.fetch(request, env, ctx), url);
  },
};

export default worker;
