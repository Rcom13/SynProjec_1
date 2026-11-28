import { getSavedConnectionKey } from "../../../db/model-config";
import {
  apiReply,
  enforceRateLimit,
  readJsonBody,
  readProviderJson,
  rejectCrossSiteMutation,
  RequestValidationError,
} from "../../api-security";
import { getChatGPTUser } from "../../chatgpt-auth";
import {
  imageSizes,
  isImageConnection,
  isImageModel,
  MAX_IMAGE_PROMPT,
  OPENAI_IMAGE_BASE_URL,
} from "../../image-models";
import { maintenanceResponse } from "../../maintenance";

export const dynamic = "force-dynamic";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_IMAGE_RESPONSE = 18 * 1024 * 1024;

function providerError(status: number) {
  if (status === 401 || status === 403)
    return apiReply(
      {
        error:
          "OpenAI 拒绝了图片生成。请检查密钥权限和项目的图像模型访问权限。",
      },
      422,
    );
  if (status === 404)
    return apiReply({ error: "此图像模型暂不可用，请选用其他模型。" }, 422);
  if (status === 400 || status === 422)
    return apiReply(
      {
        error:
          "OpenAI 无法处理本次生成。请调整描述或更换图像模型，并检查项目额度。",
      },
      422,
    );
  if (status === 429)
    return apiReply(
      { error: "OpenAI 暂时限制了请求，请检查额度或稍后再试。" },
      429,
    );
  return apiReply({ error: "图片服务暂时不可用，请稍后重试。" }, 502);
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  const maintenance = maintenanceResponse(user);
  if (maintenance) return maintenance;
  if (!user) return apiReply({ error: "请先登录后再生成图片。" }, 401);
  const crossSite = rejectCrossSiteMutation(request);
  if (crossSite) return crossSite;
  const limited = await enforceRateLimit(
    user.userId,
    "image-generation",
    12,
    600,
  );
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(request, 32_768);
  } catch (error) {
    if (error instanceof RequestValidationError)
      return apiReply({ error: error.message }, error.status);
    return apiReply({ error: "无法读取图片生成请求。" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return apiReply({ error: "图片生成请求格式不正确。" }, 400);
  const { providerId, apiBaseUrl, model, size } = body;
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_IMAGE_PROMPT)
    return apiReply(
      { error: `画面描述需要 1–${MAX_IMAGE_PROMPT} 个字符。` },
      400,
    );
  if (
    typeof model !== "string" ||
    !isImageModel(model) ||
    !imageSizes.some((item) => item.id === size)
  ) {
    return apiReply({ error: "请选择有效的图像模型和尺寸。" }, 400);
  }
  if (
    typeof providerId !== "string" ||
    typeof apiBaseUrl !== "string" ||
    !isImageConnection({ providerId, apiBaseUrl })
  ) {
    return apiReply({ error: "请选择账号里已保存的 OpenAI 官方连接。" }, 400);
  }

  let apiKey: string | null;
  try {
    apiKey = await getSavedConnectionKey(user.userId, {
      providerId,
      apiBaseUrl,
    });
  } catch {
    return apiReply(
      { error: "已保存的 API Key 无法读取，请重新保存连接。" },
      500,
    );
  }
  if (!apiKey)
    return apiReply({ error: "请先在模型设置中保存 OpenAI 连接。" }, 400);
  if (!/^[\x21-\x7e]+$/.test(apiKey))
    return apiReply(
      { error: "已保存的 API Key 格式无效，请重新保存连接。" },
      400,
    );

  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(125_000),
  ]);
  try {
    const response = await fetch(
      `${OPENAI_IMAGE_BASE_URL}/images/generations`,
      {
        method: "POST",
        redirect: "manual",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          prompt,
          size,
          n: 1,
          quality: "medium",
          output_format: "png",
        }),
        signal,
      },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return providerError(response.status);
    }
    const result = (await readProviderJson(response, MAX_IMAGE_RESPONSE)) as {
      data?: { b64_json?: unknown }[];
    } | null;
    const encoded = result?.data?.[0]?.b64_json;
    if (typeof encoded !== "string" || !encoded.startsWith("iVBORw0KGgo"))
      return apiReply({ error: "OpenAI 没有返回可用的 PNG 图片。" }, 502);
    const bytes = Uint8Array.from(atob(encoded), (value) =>
      value.charCodeAt(0),
    );
    if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value))
      return apiReply({ error: "服务商返回的图片格式不正确。" }, 502);
    return new Response(bytes, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return signal.aborted
      ? apiReply({ error: "生成图片超时，请稍后重试。" }, 504)
      : apiReply({ error: "无法读取生成的图片，请稍后重试。" }, 502);
  }
}
