import { getChatGPTUser } from "../../chatgpt-auth";
import { maintenanceResponse } from "../../maintenance";
import {
  deleteStoredModelConfig,
  getModelConnectionState,
  getSavedConnectionKey,
  useModelConnection,
} from "../../../db/model-config";
import {
  MODEL_PROVIDERS,
  normalizeBaseUrl,
  providerById,
} from "../../model-providers";
import {
  apiReply,
  enforceRateLimit,
  isSafePublicHttps,
  matchesTrustedProviderHost,
  readJsonBody,
  rejectCrossSiteMutation,
  RequestValidationError,
  safeModelId,
} from "../../api-security";
import { discoverModels } from "./discovery";
import { imageProvider } from "../../image-models";

export const dynamic = "force-dynamic";

const reply = apiReply;

export async function GET() {
  const user = await getChatGPTUser();
  const maintenance = maintenanceResponse(user);
  if (maintenance) return maintenance;
  if (!user) return reply({ error: "请先登录。" }, 401);
  const limited = await enforceRateLimit(
    user.userId,
    "model-config-read",
    120,
    3600,
  );
  if (limited) return limited;
  return reply(await getModelConnectionState(user.userId));
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  const maintenance = maintenanceResponse(user);
  if (maintenance) return maintenance;
  if (!user) return reply({ error: "请先登录后再配置模型。" }, 401);
  const crossSite = rejectCrossSiteMutation(request);
  if (crossSite) return crossSite;
  let body: {
    action?: string;
    providerId?: string;
    apiBaseUrl?: string;
    model?: string;
    apiKey?: string;
  };
  try {
    body = await readJsonBody(request, 32_768);
  } catch (error) {
    return error instanceof RequestValidationError
      ? reply({ error: error.message }, error.status)
      : reply({ error: "配置内容格式不正确。" }, 400);
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    [
      body.action,
      body.providerId,
      body.apiBaseUrl,
      body.model,
      body.apiKey,
    ].some((value) => value !== undefined && typeof value !== "string")
  )
    return reply({ error: "配置内容格式不正确。" }, 400);
  const action = body.action;
  const discovery = action === "discover" || action === "discover-image";
  const [scope, requests] = discovery
    ? (["model-config-discover", 60] as const)
    : action === "activate"
      ? (["model-config-activate", 120] as const)
      : (["model-config-write", 20] as const);
  const limited = await enforceRateLimit(user.userId, scope, requests, 3600);
  if (limited) return limited;
  const providerId = body.providerId?.trim() || "";
  if (!MODEL_PROVIDERS.some((item) => item.id === providerId))
    return reply({ error: "不支持的模型服务商。" }, 400);
  const provider = providerById(providerId);
  const apiBaseUrl = normalizeBaseUrl(body.apiBaseUrl || provider.baseUrl);
  const connection = { providerId, apiBaseUrl };
  const model = body.model?.trim() || "";
  const apiKey = body.apiKey?.trim() || undefined;
  if (
    !isSafePublicHttps(apiBaseUrl) ||
    !matchesTrustedProviderHost(
      apiBaseUrl,
      providerId === "custom" ? "" : provider.baseUrl,
    )
  )
    return reply(
      {
        error:
          "接口地址必须是该服务商的安全公网 HTTPS 地址；自定义兼容接口请使用“兼容接口”。",
      },
      400,
    );
  if (action === "activate") {
    try {
      const state = await useModelConnection(user.userId, connection);
      return state
        ? reply(state)
        : reply({ error: "未找到这条已保存的连接。" }, 404);
    } catch {
      return reply({ error: "暂时无法切换模型连接，请稍后重试。" }, 500);
    }
  }
  if (apiKey && apiKey.length < 12)
    return reply({ error: "API Key 不完整。" }, 400);
  if (discovery) {
    if (action === "discover-image" && !imageProvider(connection))
      return reply(
        { error: "请选择 OpenAI 或 Grok (xAI) 官方连接生成图片。" },
        400,
      );
    try {
      const key =
        apiKey ?? (await getSavedConnectionKey(user.userId, connection));
      if (!key) return reply({ error: "请填写当前连接的 API Key。" }, 400);
      if (!/^[\x21-\x7e]+$/.test(key))
        return reply(
          { error: "API Key 含有无效字符，请检查后重新填写。" },
          400,
        );
      return discoverModels(
        providerId,
        apiBaseUrl,
        key,
        request.signal,
        action === "discover-image" ? "image" : "text",
      );
    } catch {
      return reply({ error: "已保存的 API Key 无法读取，请重新填写。" }, 500);
    }
  }
  if (!safeModelId(model))
    return reply({ error: "请选择有效的服务商和生成模型。" }, 400);
  try {
    const state = await useModelConnection(user.userId, {
      ...connection,
      model,
      apiKey,
    });
    return state
      ? reply(state)
      : reply({ error: "新连接需要填写对应的 API Key。" }, 400);
  } catch {
    return reply({ error: "账户配置暂时无法保存，请稍后重试。" }, 500);
  }
}

export async function DELETE(request: Request) {
  const user = await getChatGPTUser();
  const maintenance = maintenanceResponse(user);
  if (maintenance) return maintenance;
  if (!user) return reply({ error: "请先登录。" }, 401);
  const crossSite = rejectCrossSiteMutation(request);
  if (crossSite) return crossSite;
  const limited = await enforceRateLimit(
    user.userId,
    "model-config-write",
    20,
    3600,
  );
  if (limited) return limited;
  await deleteStoredModelConfig(user.userId);
  return reply({ deleted: true });
}
