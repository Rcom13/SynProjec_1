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
  imageProvider,
  imageSizes,
  isImageModel,
  MAX_IMAGE_PROMPT,
  MAX_IMAGE_REFERENCE_CHARS,
  MAX_IMAGE_REFERENCE_TOTAL,
  type ImageMode,
} from "../../image-models";
import { maintenanceResponse } from "../../maintenance";
import {
  hasOutputReference,
  replaceImageReferences,
  sceneParagraphs,
} from "../../scene-references";

export const dynamic = "force-dynamic";

const MAX_IMAGE_RESPONSE = 18 * 1024 * 1024;
const imageDataUrl =
  /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/]+={0,2})$/;

type ImageReference = { number: number; data: string };

function providerError(status: number, name: string) {
  if (status === 401 || status === 403)
    return apiReply(
      { error: name + " 拒绝了图片生成。请检查密钥权限和项目的图像模型权限。" },
      422,
    );
  if (status === 404)
    return apiReply({ error: "此图像模型暂不可用，请更换图像模型。" }, 422);
  if (status === 400 || status === 422)
    return apiReply(
      { error: name + " 无法处理本次请求。请检查画面描述、参考图和项目额度。" },
      422,
    );
  if (status === 429)
    return apiReply(
      { error: name + " 暂时限制了请求，请检查额度或稍后再试。" },
      429,
    );
  return apiReply({ error: "图片服务暂时不可用，请稍后重试。" }, 502);
}

function selectReferences(
  value: unknown,
  mode: ImageMode,
  prompt: string,
  maxReferences: number,
) {
  const supplied = value === undefined ? [] : value;
  if (
    !Array.isArray(supplied) ||
    supplied.length > maxReferences ||
    !supplied.every(
      (item) =>
        item &&
        typeof item.number === "number" &&
        Number.isSafeInteger(item.number) &&
        item.number > 0 &&
        typeof item.data === "string" &&
        item.data.length <= MAX_IMAGE_REFERENCE_CHARS &&
        imageDataUrl.test(item.data),
    )
  )
    throw new RequestValidationError("参考图格式、大小或数量无效。");
  const references: ImageReference[] = supplied;
  if (
    references.reduce((count, item) => count + item.data.length, 0) >
    MAX_IMAGE_REFERENCE_TOTAL
  )
    throw new RequestValidationError("参考图片总大小超限。", 413);
  if (mode === "text") {
    if (references.length || hasOutputReference(prompt))
      throw new RequestValidationError("请切换到图生图模式引用参考图。");
    return { prompt, images: [] };
  }
  const byNumber = new Map(
    references.map(({ number, data }) => [number, data]),
  );
  if (byNumber.size !== references.length)
    throw new RequestValidationError("参考图编号重复。");
  if (mode === "single" && references.length !== 1)
    throw new RequestValidationError("单图生图需要一张参考图。");
  const numbers = [
    ...new Set(sceneParagraphs(prompt).flatMap((part) => part.numbers)),
  ];
  const unknown = numbers.find((number) => !byNumber.has(number));
  if (unknown !== undefined)
    throw new RequestValidationError(
      "图片 " + unknown + " 已移除或未上传，请重新选择。",
    );
  if (mode === "multi" && !numbers.length)
    throw new RequestValidationError("请在画面输入中用 @ 点名要使用的参考图。");
  const expanded = replaceImageReferences(
    prompt,
    (number) => "第" + (numbers.indexOf(number) + 1) + "张参考图",
  );
  if (hasOutputReference(expanded))
    throw new RequestValidationError("请用 @ 菜单选择有效的参考图。");
  return numbers.length
    ? {
        prompt:
          "附件按顺序编号。根据需求引用画面中点名的对象和特征。\n" + expanded,
        images: numbers.map((number) => byNumber.get(number)!),
      }
    : {
        prompt: "以附件中的第一张图片为参考。\n" + expanded,
        images: [references[0].data],
      };
}

function imageMimeType(bytes: Uint8Array) {
  if (
    [137, 80, 78, 71, 13, 10, 26, 10].every(
      (value, index) => bytes[index] === value,
    )
  )
    return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return "image/jpeg";
  if (
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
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
    body = await readJsonBody(request, MAX_IMAGE_REFERENCE_TOTAL + 64_000);
  } catch (error) {
    if (error instanceof RequestValidationError)
      return apiReply({ error: error.message }, error.status);
    return apiReply({ error: "无法读取图片生成请求。" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return apiReply({ error: "图片生成请求格式不正确。" }, 400);
  const { providerId, apiBaseUrl, model } = body;
  const mode = body.mode ?? "text";
  if (mode !== "text" && mode !== "single" && mode !== "multi")
    return apiReply({ error: "请选择有效的图像生成方式。" }, 400);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > MAX_IMAGE_PROMPT)
    return apiReply(
      { error: "画面描述需要 1–" + MAX_IMAGE_PROMPT + " 个字符。" },
      400,
    );
  if (typeof providerId !== "string" || typeof apiBaseUrl !== "string")
    return apiReply({ error: "请选择账户中已保存的图片供应商连接。" }, 400);
  const provider = imageProvider({ providerId, apiBaseUrl });
  if (!provider)
    return apiReply(
      { error: "请选择 OpenAI 或 Grok (xAI) 官方连接生成图片。" },
      400,
    );
  const size = imageSizes.find((item) => item.id === body.size);
  if (typeof model !== "string" || !isImageModel(model, provider.id) || !size)
    return apiReply({ error: "请选择当前供应商的有效图像模型和尺寸。" }, 400);

  let input: ReturnType<typeof selectReferences>;
  try {
    input = selectReferences(
      body.referenceImages,
      mode,
      prompt,
      provider.maxReferences,
    );
  } catch (error) {
    if (error instanceof RequestValidationError)
      return apiReply({ error: error.message }, error.status);
    return apiReply({ error: "无法读取参考图。" }, 400);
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
  if (!apiKey || !/^[\x21-\x7e]+$/.test(apiKey))
    return apiReply(
      { error: "请先在模型设置中保存当前供应商的有效 API Key。" },
      400,
    );

  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(125_000),
  ]);
  try {
    const editing = input.images.length > 0;
    const headers = new Headers({ Authorization: "Bearer " + apiKey });
    let payload: BodyInit;
    if (provider.id === "xai") {
      const images = input.images.map((url) => ({ type: "image_url", url }));
      payload = JSON.stringify({
        model,
        prompt: input.prompt,
        n: 1,
        aspect_ratio: size.ratio,
        response_format: "b64_json",
        ...(images.length === 1
          ? { image: images[0] }
          : images.length
            ? { images }
            : {}),
      });
    } else if (editing) {
      const form = new FormData();
      for (const [name, value] of Object.entries({
        model,
        prompt: input.prompt,
        n: "1",
        size: size.id,
        quality: "medium",
        output_format: "png",
      }))
        form.set(name, value);
      for (const [index, image] of input.images.entries()) {
        const [, mime, base64] = imageDataUrl.exec(image)!;
        const bytes = Uint8Array.from(atob(base64), (char) =>
          char.charCodeAt(0),
        );
        form.append(
          "image[]",
          new Blob([bytes], { type: mime }),
          "reference-" + (index + 1) + "." + mime.split("/")[1],
        );
      }
      payload = form;
    } else {
      payload = JSON.stringify({
        model,
        prompt: input.prompt,
        size: size.id,
        n: 1,
        quality: "medium",
        output_format: "png",
      });
    }
    if (typeof payload === "string")
      headers.set("Content-Type", "application/json");
    const response = await fetch(
      apiBaseUrl + (editing ? "/images/edits" : "/images/generations"),
      {
        method: "POST",
        redirect: "manual",
        headers,
        body: payload,
        signal,
      },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return providerError(response.status, provider.name);
    }
    const result = (await readProviderJson(response, MAX_IMAGE_RESPONSE)) as {
      data?: { b64_json?: unknown }[];
    } | null;
    const encoded = result?.data?.[0]?.b64_json;
    if (typeof encoded !== "string")
      return apiReply({ error: "服务商没有返回可预览的图片。" }, 502);
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const contentType = imageMimeType(bytes);
    if (!contentType)
      return apiReply({ error: "服务商返回的图片格式不正确。" }, 502);
    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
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
