import { providerById } from "./model-providers";

export const MAX_IMAGE_PROMPT = 4000;
export const MAX_IMAGE_REFERENCE_CHARS = 6_000_000;
export const MAX_IMAGE_REFERENCE_TOTAL = 24_000_000;

export type ImageMode = "text" | "single" | "multi";
export type ImageProvider = "openai" | "xai";

const imageProviders = {
  openai: {
    id: "openai",
    name: "OpenAI",
    maxReferences: 6,
    preferredModel: "gpt-image-2.6-flare",
  },
  xai: {
    id: "xai",
    name: "Grok (xAI)",
    maxReferences: 5,
    preferredModel: "grok-imagine-image-2.0",
  },
} as const;

export const imageSizes = [
  { id: "1024x1024", label: "方形", ratio: "1:1" },
  { id: "1536x1024", label: "横图", ratio: "3:2" },
  { id: "1024x1536", label: "竖图", ratio: "2:3" },
] as const;

export function imageProvider(connection: {
  providerId: string;
  apiBaseUrl: string;
}) {
  return Object.values(imageProviders).find(
    (provider) =>
      (connection.providerId === provider.id ||
        connection.providerId === "custom") &&
      connection.apiBaseUrl === providerById(provider.id).baseUrl,
  );
}

export function isImageModel(id: string, provider: ImageProvider) {
  if (id.length > 180) return false;
  return provider === "xai"
    ? /^grok-imagine-image(?:[-.][a-z0-9]+)*$/.test(id)
    : /^(?:gpt-image-[a-z0-9][a-z0-9.-]*|chatgpt-image-latest)$/.test(id);
}
