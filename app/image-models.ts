export const OPENAI_IMAGE_BASE_URL = "https://api.openai.com/v1";
export const MAX_IMAGE_PROMPT = 4000;

export const imageSizes = [
  { id: "1024x1024", label: "方形", ratio: "1:1" },
  { id: "1536x1024", label: "横图", ratio: "3:2" },
  { id: "1024x1536", label: "竖图", ratio: "2:3" },
] as const;

export function isImageConnection(connection: {
  providerId: string;
  apiBaseUrl: string;
}) {
  return (
    (connection.providerId === "openai" ||
      connection.providerId === "custom") &&
    connection.apiBaseUrl === OPENAI_IMAGE_BASE_URL
  );
}

export function isImageModel(id: string) {
  return (
    id.length <= 180 &&
    /^(?:gpt-image-[a-z0-9][a-z0-9.-]*|chatgpt-image-latest)$/.test(id)
  );
}
