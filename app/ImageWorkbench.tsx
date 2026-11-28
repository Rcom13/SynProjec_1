"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  imageSizes,
  isImageConnection,
  MAX_IMAGE_PROMPT,
} from "./image-models";
import { providerById } from "./model-providers";

type Connection = {
  providerId: string;
  apiBaseUrl: string;
  hasApiKey: boolean;
};
type ImageModel = { id: string; label: string };
type Catalog = { connection: string; models?: ImageModel[]; error?: string };

const imageExample =
  "一间雨后的深夜唱片店，橱窗映出街边霓虹。一个人撑着透明雨伞站在门外，暖黄灯光落在潮湿人行道上。35 毫米胶片质感，低机位，细节自然。";

function connectionKey(connection: Connection) {
  return `${connection.providerId}|${connection.apiBaseUrl}`;
}

async function requestError(response: Response) {
  const body = await response.json().catch(() => null);
  return new Error(
    body?.error || `请求失败（${response.status}），请稍后重试。`,
  );
}

export default function ImageWorkbench({
  visible,
  signedIn,
  configLoading,
  connections,
  activeConnection,
  openSettings,
}: {
  visible: boolean;
  signedIn: boolean;
  configLoading: boolean;
  connections: Connection[];
  activeConnection: Connection | null;
  openSettings: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState<(typeof imageSizes)[number]["id"]>(
    imageSizes[0].id,
  );
  const [chosenConnection, setChosenConnection] = useState("");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [retry, setRetry] = useState(0);
  const [chosenModel, setChosenModel] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    url: string;
    model: string;
    size: string;
  } | null>(null);
  const request = useRef<AbortController | null>(null);

  const eligible = connections.filter(
    (connection) => connection.hasApiKey && isImageConnection(connection),
  );
  const connection =
    eligible.find((item) => connectionKey(item) === chosenConnection) ??
    eligible.find(
      (item) =>
        activeConnection &&
        connectionKey(item) === connectionKey(activeConnection),
    ) ??
    eligible[0];
  const providerId = connection?.providerId;
  const apiBaseUrl = connection?.apiBaseUrl;
  const key = connection ? connectionKey(connection) : "";
  const currentCatalog = catalog?.connection === key ? catalog : null;
  const models = currentCatalog?.models;
  const model =
    models?.find((item) => item.id === chosenModel)?.id ??
    models?.find((item) => item.id === "gpt-image-2.6-flare")?.id ??
    models?.[0]?.id ??
    "";

  useEffect(() => {
    if (!visible || !signedIn || !providerId || !apiBaseUrl) return;
    const controller = new AbortController();
    async function loadModels() {
      try {
        const response = await fetch("/api/model-config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "discover-image",
            providerId,
            apiBaseUrl,
          }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15_000),
          ]),
        });
        if (!response.ok) throw await requestError(response);
        const data = await response.json();
        if (!Array.isArray(data.models))
          throw new Error("无法读取图像模型列表。");
        if (!controller.signal.aborted) {
          const sorted = [...data.models] as ImageModel[];
          sorted.sort((first, second) =>
            second.id.localeCompare(first.id, "en", { numeric: true }),
          );
          setCatalog({ connection: key, models: sorted });
        }
      } catch (cause) {
        if (!controller.signal.aborted)
          setCatalog({
            connection: key,
            error:
              cause instanceof Error && cause.name !== "TimeoutError"
                ? cause.message
                : "读取图像模型超时，请重试。",
          });
      }
    }
    void loadModels();
    return () => controller.abort();
  }, [visible, signedIn, providerId, apiBaseUrl, key, retry]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (
      request.current ||
      !providerId ||
      !apiBaseUrl ||
      !model ||
      !prompt.trim()
    )
      return;
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(135_000);
    request.current = controller;
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId,
          apiBaseUrl,
          model,
          prompt: prompt.trim(),
          size,
        }),
        signal: AbortSignal.any([controller.signal, timeout]),
      });
      if (!response.ok) throw await requestError(response);
      const image = await response.blob();
      if (image.type !== "image/png" || !image.size)
        throw new Error("服务没有返回可预览的 PNG 图片。");
      if (!controller.signal.aborted)
        setResult({ url: URL.createObjectURL(image), model, size });
    } catch (cause) {
      setError(
        controller.signal.aborted
          ? "已停止等待图片。"
          : timeout.aborted
            ? "生成图片超时，请稍后重试。"
            : cause instanceof Error
              ? cause.message
              : "图片生成失败，请重试。",
      );
    } finally {
      request.current = null;
      setLoading(false);
    }
  }

  return (
    <section
      className="workspace image-workspace"
      id="image-workbench"
      aria-label="文生图工作台"
      hidden={!visible}
    >
      <form className="composer panel" onSubmit={generate}>
        <div className="panel-heading">
          <h2>画面输入</h2>
        </div>
        <fieldset disabled={loading}>
          <legend className="sr-only">图片生成参数</legend>
          <div className="image-prompt-label">
            <label htmlFor="image-prompt">描述你想生成的图片</label>
            <button
              className="model-lookup-retry"
              type="button"
              onClick={() => setPrompt(imageExample)}
            >
              填入示例
            </button>
          </div>
          <textarea
            id="image-prompt"
            value={prompt}
            maxLength={MAX_IMAGE_PROMPT}
            required
            rows={6}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="例如，雨后的街道，暖色灯光映在石板路上。描述主体、构图、光线或风格。"
          />
          <p className="image-count field-hint">
            {prompt.length} / {MAX_IMAGE_PROMPT}
          </p>
          <div className="image-size-field">
            <p className="image-field-label" id="image-size-label">
              图片比例
            </p>
            <div
              className="image-sizes"
              role="group"
              aria-labelledby="image-size-label"
            >
              {imageSizes.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  data-size={item.id}
                  aria-pressed={size === item.id}
                  onClick={() => setSize(item.id)}
                >
                  <span aria-hidden="true" className="ratio-outline" />
                  <span>
                    {item.label}
                    <small>{item.ratio}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          {eligible.length > 1 && (
            <label className="image-model-label">
              图像连接
              <select
                value={key}
                onChange={(event) => {
                  setChosenConnection(event.target.value);
                  setChosenModel("");
                  setError("");
                }}
              >
                {eligible.map((item) => (
                  <option key={connectionKey(item)} value={connectionKey(item)}>
                    {providerById(item.providerId).name} · {item.apiBaseUrl}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="image-model-label">
            图像模型
            <select
              value={model}
              onChange={(event) => setChosenModel(event.target.value)}
              disabled={!models?.length}
              aria-describedby="image-catalog-status"
            >
              <option value="" disabled>
                等待图像模型
              </option>
              {models?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label === item.id
                    ? item.id
                    : `${item.label} · ${item.id}`}
                </option>
              ))}
            </select>
          </label>
          <div className="model-lookup-feedback">
            <p className="field-hint" id="image-catalog-status" role="status">
              {!signedIn
                ? "登录后可使用文生图。"
                : configLoading
                  ? "正在读取账户连接…"
                  : !connection
                    ? "请在模型设置中添加 OpenAI 连接。"
                    : (currentCatalog?.error ??
                      (models
                        ? models.length
                          ? `${models.length} 个可选图像模型。`
                          : "此 OpenAI 连接未返回可用的图像模型。"
                        : "正在读取图像模型…"))}
            </p>
            {connection && currentCatalog && !models?.length && (
              <button
                type="button"
                className="model-lookup-retry"
                onClick={() => {
                  setCatalog(null);
                  setRetry((count) => count + 1);
                }}
              >
                重新读取
              </button>
            )}
          </div>
        </fieldset>
        {error && (
          <p className="error-banner" role="alert">
            {error}
          </p>
        )}
        <div className="image-generate-actions">
          {!signedIn ? (
            <a
              className="generate-button"
              href="/signin-with-chatgpt?return_to=%2F"
            >
              登录后生成图片
            </a>
          ) : !connection && !configLoading ? (
            <button
              type="button"
              className="generate-button"
              onClick={openSettings}
            >
              打开模型设置
            </button>
          ) : (
            <button
              className="generate-button"
              type="submit"
              disabled={loading || !model || !prompt.trim()}
            >
              {loading ? "正在生成图片…" : "生成图片"}
            </button>
          )}
          {loading && (
            <button
              className="model-lookup-retry"
              type="button"
              onClick={() => request.current?.abort()}
            >
              停止等待
            </button>
          )}
        </div>
      </form>
      <section
        className="panel result-panel image-result"
        aria-labelledby="image-result-heading"
      >
        <div className="panel-heading">
          <h2 id="image-result-heading">图片预览</h2>
          {result && (
            <a
              className="image-download"
              href={result.url}
              download="FRAME-image.png"
            >
              下载 PNG<span aria-hidden="true">↓</span>
            </a>
          )}
        </div>
        {result ? (
          <figure className="generated-frame">
            {/* eslint-disable-next-line @next/next/no-img-element -- Images are returned as same-origin PNG blobs. */}
            <img src={result.url} alt="本次根据文字描述生成的图片" />
            <figcaption>
              {result.model}
              <span>{result.size.replace("x", " × ")}</span>
            </figcaption>
          </figure>
        ) : (
          <div className="empty-output image-empty">
            <span className="image-outline" aria-hidden="true" />
            <h3>{loading ? "正在绘制你的画面" : "图片将在这里显示"}</h3>
            {loading && <p>生成一张图片可能需要一两分钟。</p>}
          </div>
        )}
      </section>
    </section>
  );
}
