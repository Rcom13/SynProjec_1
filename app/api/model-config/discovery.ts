import { apiReply, safeModelId } from "../../api-security";
import { resolveProvider } from "../../model-providers";

type ModelOption = { id: string; label: string };

const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
const MAX_CATALOG_PAGES = 12;
const nonTextModel =
  /(?:^|[/._:-])(?:embeddings?|rerank(?:er)?|moderation|whisper|realtime|transcribe|tts)(?:$|[/._:-])|(?:^|\/)(?:dall-e|gpt-image|chatgpt-image|gpt-live|gpt-audio|imagen|veo|lyria|sora|babbage|davinci)(?:$|-)|-(?:native-audio|image-preview)(?:$|-)/i;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function readCatalog(response: Response) {
  if (!response.body) throw new Error("Empty model catalog");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_CATALOG_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new Error("Oversized model catalog");
    }
    json += decoder.decode(value, { stream: true });
  }
  return record(JSON.parse(json + decoder.decode()));
}

function catalogError(status: number) {
  if (status >= 300 && status < 400) {
    return apiReply(
      { error: "模型列表接口要求跳转。请填写服务商提供的最终 API 根地址。" },
      422,
    );
  }
  if (status === 401 || status === 403) {
    return apiReply(
      {
        error: "服务商拒绝读取模型列表。请检查 API Key 以及它的模型列表权限。",
      },
      422,
    );
  }
  if (status === 404 || status === 405 || status === 501) {
    return apiReply(
      {
        error:
          "此接口未提供模型列表。请检查 API 地址是否为服务商提供的 API 根地址。",
      },
      422,
    );
  }
  if (status === 429) {
    return apiReply(
      { error: "服务商暂时限制了模型列表请求，请稍后重试。" },
      429,
    );
  }
  return apiReply({ error: "服务商暂时无法返回模型列表，请稍后重试。" }, 502);
}

export async function discoverModels(
  providerId: string,
  baseUrl: string,
  apiKey: string,
  clientSignal: AbortSignal,
) {
  const provider = resolveProvider(providerId, baseUrl);
  const isGemini = provider.protocol === "gemini";
  const isAnthropic = provider.protocol === "anthropic";
  const endpoint = new URL(
    `${baseUrl}/models${provider.id === "openrouter" ? "/user" : ""}`,
  );
  const headers = new Headers({ accept: "application/json" });
  if (isGemini) headers.set("x-goog-api-key", apiKey);
  else if (isAnthropic) {
    headers.set("x-api-key", apiKey);
    headers.set("anthropic-version", "2023-06-01");
  } else headers.set("authorization", `Bearer ${apiKey}`);

  const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(10_000)]);
  const models = new Map<string, ModelOption>();
  const cursors = new Set<string>();
  try {
    for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
      const response = await fetch(endpoint, {
        headers,
        // Cloudflare Workers supports manual redirects. Handle 3xx without forwarding the key.
        redirect: "manual",
        signal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        return catalogError(response.status);
      }
      const catalog = await readCatalog(response);
      const entries = isGemini ? catalog.models : catalog.data;
      if (!Array.isArray(entries)) {
        return apiReply(
          { error: "服务商返回的内容不是可识别的模型列表，请检查 API 地址。" },
          422,
        );
      }
      for (const value of entries) {
        const entry = record(value);
        const rawId = isGemini ? entry.name : entry.id;
        if (typeof rawId !== "string") continue;
        const id = isGemini ? rawId.replace(/^models\//, "") : rawId;
        if (!safeModelId(id) || id.includes(apiKey) || models.has(id)) continue;
        if (
          isGemini &&
          (!Array.isArray(entry.supportedGenerationMethods) ||
            !entry.supportedGenerationMethods.includes("generateContent"))
        )
          continue;
        const output = record(entry.architecture).output_modalities;
        if (
          Array.isArray(output)
            ? !output.includes("text")
            : nonTextModel.test(id)
        )
          continue;
        const displayName = isGemini
          ? entry.displayName
          : (entry.display_name ?? entry.name);
        const label =
          typeof displayName === "string" && !displayName.includes(apiKey)
            ? displayName.trim().slice(0, 160)
            : "";
        models.set(id, { id, label: label || id });
      }

      const cursor = isGemini
        ? catalog.nextPageToken
        : isAnthropic && catalog.has_more
          ? catalog.last_id
          : null;
      if (typeof cursor !== "string" || !cursor)
        return apiReply({ models: [...models.values()] });
      if (cursor.length > 1024 || cursors.has(cursor)) break;
      cursors.add(cursor);
      endpoint.searchParams.set(isGemini ? "pageToken" : "after_id", cursor);
    }
    return apiReply(
      { error: "服务商未能返回完整的模型列表，请稍后重试。" },
      502,
    );
  } catch {
    if (signal.aborted)
      return apiReply({ error: "读取模型列表超时，请重试。" }, 504);
    return apiReply(
      { error: "无法从该 API 地址读取模型列表，请检查连接后重试。" },
      502,
    );
  }
}
