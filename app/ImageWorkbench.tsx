"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  imageProvider,
  imageSizes,
  MAX_IMAGE_PROMPT,
  type ImageMode,
} from "./image-models";
import { providerById } from "./model-providers";
import { prepareReferenceImage } from "./reference-image";
import { removeImageReferences, sceneParagraphs } from "./scene-references";
import SceneInput from "./SceneInput";

type Connection = {
  providerId: string;
  apiBaseUrl: string;
  hasApiKey: boolean;
};
type ImageModel = { id: string; label: string };
type Catalog = { connection: string; models?: ImageModel[]; error?: string };
type Reference = { number: number; name: string; data: string };
const modes = [
  { id: "text", label: "文生图" },
  { id: "single", label: "单图生图" },
  { id: "multi", label: "多图生图" },
] as const;
const downloads: Record<string, { label: string; extension: string }> = {
  "image/png": { label: "PNG", extension: "png" },
  "image/jpeg": { label: "JPEG", extension: "jpg" },
  "image/webp": { label: "WebP", extension: "webp" },
};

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
  activeConnection,
  openSettings,
}: {
  visible: boolean;
  signedIn: boolean;
  configLoading: boolean;
  activeConnection: Connection | null;
  openSettings: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<ImageMode>("text");
  const [references, setReferences] = useState<Reference[]>([]);
  const [imageLoading, setImageLoading] = useState(false);
  const [size, setSize] = useState<(typeof imageSizes)[number]["id"]>(
    imageSizes[0].id,
  );
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [retry, setRetry] = useState(0);
  const [chosenModel, setChosenModel] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    url: string;
    model: string;
    ratio: string;
    download: (typeof downloads)[string];
  } | null>(null);
  const request = useRef<AbortController | null>(null);
  const promptField = useRef<HTMLTextAreaElement>(null);
  const fileField = useRef<HTMLInputElement>(null);
  const nextReferenceNumber = useRef(1);

  const provider = activeConnection
    ? imageProvider(activeConnection)
    : undefined;
  const connection =
    activeConnection?.hasApiKey && provider ? activeConnection : null;
  const maxReferences = mode === "single" ? 1 : (provider?.maxReferences ?? 6);
  const providerId = connection?.providerId;
  const apiBaseUrl = connection?.apiBaseUrl;
  const key = connection ? connectionKey(connection) : "";
  const currentCatalog = catalog?.connection === key ? catalog : null;
  const models = currentCatalog?.models;
  const model =
    models?.find((item) => item.id === chosenModel)?.id ??
    models?.find((item) => item.id === provider?.preferredModel)?.id ??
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
  }, [visible, signedIn, providerId, apiBaseUrl, key, retry, activeConnection]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  function switchMode(next: ImageMode) {
    if (mode === next) return;
    setMode(next);
    setError("");
    if (next === "text")
      setPrompt(prompt.split("\n").map(removeImageReferences).join("\n"));
    if (next === "single" && references.length > 1)
      setReferences(references.slice(0, 1));
  }

  async function addReferences(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!selected.length) return;
    if (selected.length + references.length > maxReferences) {
      setError(`当前模式最多可添加 ${maxReferences} 张参考图。`);
      return;
    }
    setError("");
    setImageLoading(true);
    try {
      const images = await Promise.all(selected.map(prepareReferenceImage));
      const reserved = new Set(
        sceneParagraphs(promptField.current?.value ?? prompt).flatMap(
          ({ numbers }) => numbers,
        ),
      );
      const numbered = images.map((image) => {
        while (reserved.has(nextReferenceNumber.current))
          nextReferenceNumber.current++;
        return { ...image, number: nextReferenceNumber.current++ };
      });
      setReferences((previous) => [...previous, ...numbered]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "图片处理失败。");
    } finally {
      setImageLoading(false);
    }
  }

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (
      request.current ||
      imageLoading ||
      !providerId ||
      !apiBaseUrl ||
      !model ||
      !prompt.trim()
    )
      return;
    const numbers = new Set(
      sceneParagraphs(prompt).flatMap((part) => part.numbers),
    );
    if (
      (mode === "single" && references.length !== 1) ||
      (mode === "multi" && references.length < 2)
    ) {
      setError(
        mode === "single" ? "请添加一张参考图。" : "请添加至少两张参考图。",
      );
      return;
    }
    if (mode === "multi" && !numbers.size) {
      setError("请在画面输入中用 @ 点名要使用的参考图。");
      promptField.current?.focus();
      return;
    }
    if (mode !== "text") {
      const missing = [...numbers].find(
        (number) => !references.some((item) => item.number === number),
      );
      if (missing !== undefined) {
        setError(`图片 ${missing} 已移除或未上传，请重新选择。`);
        promptField.current?.focus();
        return;
      }
    }
    const attachments =
      mode === "text"
        ? []
        : mode === "single"
          ? references
          : references.filter(({ number }) => numbers.has(number));
    if (attachments.length > maxReferences) {
      setError(`当前供应商每次最多使用 ${maxReferences} 张参考图。`);
      return;
    }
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
          mode,
          prompt: prompt.trim(),
          size,
          referenceImages: attachments.map(({ number, data }) => ({
            number,
            data,
          })),
        }),
        signal: AbortSignal.any([controller.signal, timeout]),
      });
      if (!response.ok) throw await requestError(response);
      const image = await response.blob();
      const download = downloads[image.type];
      if (!download || !image.size)
        throw new Error("服务没有返回可预览的图片。");
      if (!controller.signal.aborted)
        setResult({
          url: URL.createObjectURL(image),
          model,
          ratio: imageSizes.find((item) => item.id === size)!.ratio,
          download,
        });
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
          <div
            className="mode-tabs image-mode-tabs"
            role="group"
            aria-label="图片生成方式"
          >
            {modes.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={mode === item.id}
                className={mode === item.id ? "active" : undefined}
                disabled={imageLoading}
                onClick={() => switchMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {mode !== "text" && (
            <div className="reference-section image-references">
              <div className="field-top">
                <label htmlFor="image-reference-files">
                  参考图片{" "}
                  <span>
                    {references.length} / {maxReferences}
                  </span>
                </label>
                <span>JPG / PNG / WebP · 每张 ≤ 10 MB</span>
              </div>
              <input
                id="image-reference-files"
                className="file-input"
                ref={fileField}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple={mode === "multi"}
                onChange={addReferences}
                disabled={imageLoading}
              />
              <div className="reference-grid">
                {references.map((image) => (
                  <article key={image.number} className="reference-card">
                    <div className="reference-thumbnail">
                      <img
                        src={image.data}
                        alt={`图片${image.number}：${image.name}`}
                      />
                      <span>图片{image.number}</span>
                      <button
                        type="button"
                        disabled={imageLoading}
                        aria-label={`移除参考图 ${image.number}`}
                        onClick={() => {
                          setReferences((previous) =>
                            previous.filter(
                              (item) => item.number !== image.number,
                            ),
                          );
                          setError("");
                        }}
                      >
                        ×
                      </button>
                    </div>
                    <p className="reference-file-name" title={image.name}>
                      {image.name}
                    </p>
                  </article>
                ))}
                {references.length < maxReferences && (
                  <button
                    type="button"
                    className="upload-tile"
                    disabled={imageLoading}
                    onClick={() => fileField.current?.click()}
                  >
                    <strong>
                      {imageLoading ? "正在处理图片…" : "添加参考图"}
                    </strong>
                    <small>
                      {mode === "single"
                        ? "上传一张底图"
                        : `上传两至 ${maxReferences} 张`}
                    </small>
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="image-prompt-label">
            <label htmlFor="image-prompt">描述你想生成的图片</label>
            <button
              className="model-lookup-retry"
              type="button"
              onClick={() => {
                setError("");
                const [first, second] = references;
                setPrompt(
                  mode === "multi" && first && second
                    ? `保留 @图片${first.number} 的主体，放入 @图片${second.number} 的场景，使用雨后柔和的自然光。`
                    : mode === "single"
                      ? "保留主体和构图，把背景改成雨后街道，窗内透出暖黄灯光。"
                      : imageExample,
                );
              }}
            >
              填入示例
            </button>
          </div>
          <SceneInput
            key={mode}
            id="image-prompt"
            field={promptField}
            value={prompt}
            images={references}
            enabled={mode !== "text"}
            hintId="image-reference-hint"
            pickerLabel="引用画面里的图片"
            maxLength={MAX_IMAGE_PROMPT}
            rows={6}
            onChange={(value) => {
              setPrompt(value);
              setError("");
            }}
            placeholder={
              mode === "text"
                ? "例如，雨后的街道，暖色灯光映在石板路上。描述主体、构图、光线或风格。"
                : "输入 @ 选图，再写清要保留或改变的对象和细节。"
            }
          />
          {mode !== "text" && (
            <p
              className="field-hint image-reference-hint"
              id="image-reference-hint"
            >
              {mode === "single"
                ? "直接描述要修改的地方，也可以用 @ 点名底图。"
                : "输入 @ 点名要用的参考图，上传但未点名的图片会留在本地。"}
            </p>
          )}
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
                    ? activeConnection
                      ? `当前是 ${providerById(activeConnection.providerId).name}。请在模型设置中切换到 OpenAI 或 Grok (xAI) 官方连接。`
                      : "请在模型设置中启用 OpenAI 或 Grok (xAI) 官方连接。"
                    : (currentCatalog?.error ??
                      (models
                        ? models.length
                          ? `${provider?.name} · ${models.length} 个可选图像模型。`
                          : `此 ${provider?.name} 连接未返回可用的图像模型。`
                        : `正在读取 ${provider?.name} 图像模型…`))}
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
              disabled={loading || imageLoading || !model || !prompt.trim()}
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
              download={`FRAME-image.${result.download.extension}`}
            >
              下载 {result.download.label}
              <span aria-hidden="true">↓</span>
            </a>
          )}
        </div>
        {result ? (
          <figure className="generated-frame">
            {/* eslint-disable-next-line @next/next/no-img-element -- The image is a local blob. */}
            <img src={result.url} alt="本次生成的图片" />
            <figcaption>
              {result.model}
              <span>{result.ratio}</span>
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
