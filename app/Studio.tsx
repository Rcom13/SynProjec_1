"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type CSSProperties,
} from "react";
import { MODEL_PROVIDERS, providerById } from "./model-providers";

type User = { displayName: string; email: string; userId: string } | null;
type Mode = "text" | "single" | "multi";
type Reference = {
  id: string;
  data: string;
  name: string;
  role: string;
  note: string;
};
type Config = {
  providerId: string;
  apiBaseUrl: string;
  model: string;
  hasApiKey: boolean;
};
type Shot = {
  id: number;
  time: string;
  shot: string;
  prompt: string;
  camera: string;
  audio: string;
};
type Result = {
  title: string;
  analysis: string;
  shots: Shot[];
  model: string;
  duration: number;
  aspect: string;
};
const modes = [
  { id: "text", name: "文生文", detail: "从想法开始" },
  { id: "single", name: "单图生文", detail: "延展一张参考图" },
  { id: "multi", name: "多图生文", detail: "融合多张参考图" },
] as const;
const roles = [
  "主体 / 人物",
  "场景 / 环境",
  "视觉风格",
  "构图 / 镜头",
  "道具 / 细节",
];
const example =
  "一位宇航员在废弃的月球温室里，发现一朵刚刚绽放的花。他轻轻摘下手套，伸手触碰花瓣，窗外的地球缓缓升起。镜头从花朵特写拉远，呈现人物与空旷温室的关系。";

function Icon({
  name,
  size = 20,
}: {
  name: "spark" | "copy" | "image" | "download" | "settings" | "close";
  size?: number;
}) {
  const paths = {
    spark: "m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z",
    copy: "M8 8h12v13H8ZM16 8V3H3v13h5",
    image: "M3 3h18v18H3Zm0 13 5-5 5 5 3-3 5 5M7 7h1",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
    settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
    close: "m6 6 12 12M6 18 18 6",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

async function prepareImage(file: File): Promise<Reference> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("请使用 JPG、PNG 或 WebP 图片。");
  if (file.size > 10 * 1024 * 1024)
    throw new Error(`${file.name} 超过 10 MB，请压缩后上传。`);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("图片读取失败。"));
    reader.readAsDataURL(file);
  });
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("图片无法解码，请更换文件。"));
    image.src = data;
  });
  if (image.width * image.height > 32_000_000)
    throw new Error("图片分辨率过高，请缩小后上传。");
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("浏览器暂时无法处理图片。");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return {
    id: crypto.randomUUID(),
    data: canvas.toDataURL("image/jpeg", 0.85),
    name: file.name,
    role: roles[0],
    note: "",
  };
}
async function readReply(response: Response) {
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      data?.error || `请求未完成（${response.status}），请稍后重试。`,
    );
  if (!data) throw new Error("服务返回了无法读取的内容，请重试。");
  return data;
}

export default function Studio({
  user,
}: {
  user: User;
  developerAccess?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("text"),
    [idea, setIdea] = useState("");
  const [duration, setDuration] = useState(10),
    [aspect, setAspect] = useState("16:9"),
    [style, setStyle] = useState("电影写实"),
    [locale, setLocale] = useState("zh-CN"),
    [targetModel, setTargetModel] = useState("");
  const [references, setReferences] = useState<Reference[]>([]),
    [imageLoading, setImageLoading] = useState(false),
    [loading, setLoading] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [configError, setConfigError] = useState("");
  const [config, setConfig] = useState<Config | null>(null),
    [configLoading, setConfigLoading] = useState(Boolean(user));
  const [providerId, setProviderId] = useState("openai"),
    [apiBaseUrl, setApiBaseUrl] = useState(providerById("openai").baseUrl),
    [model, setModel] = useState(""),
    [apiKey, setApiKey] = useState(""),
    [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null),
    [prompt, setPrompt] = useState(""),
    [tab, setTab] = useState<"prompt" | "shots">("prompt"),
    [stale, setStale] = useState(false),
    [restored, setRestored] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    files = useRef<HTMLInputElement>(null),
    controller = useRef<AbortController | null>(null),
    uploadVersion = useRef(0);
  useEffect(() => {
    try {
      const draft = JSON.parse(
        localStorage.getItem("frame-prompt-draft-v1") || "null",
      );
      if (draft && typeof draft.idea === "string") {
        setIdea(draft.idea.slice(0, 800));
        if (
          Number.isInteger(draft.duration) &&
          draft.duration >= 1 &&
          draft.duration <= 30
        )
          setDuration(draft.duration);
        if (["16:9", "9:16", "1:1"].includes(draft.aspect))
          setAspect(draft.aspect);
      }
    } catch {
      /* Optional storage. */
    }
    setRestored(true);
    return () => {
      controller.current?.abort();
      uploadVersion.current++;
    };
  }, []);
  useEffect(() => {
    if (restored)
      try {
        localStorage.setItem(
          "frame-prompt-draft-v1",
          JSON.stringify({ idea, duration, aspect }),
        );
      } catch {
        /* Optional storage. */
      }
  }, [idea, duration, aspect, restored]);
  useEffect(() => {
    if (!user) return;
    const abort = new AbortController();
    fetch("/api/model-config", {
      cache: "no-store",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
    })
      .then(readReply)
      .then((data) => {
        if (data.config) {
          setConfig(data.config);
          setProviderId(data.config.providerId);
          setApiBaseUrl(data.config.apiBaseUrl);
          setModel(data.config.model);
        }
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setConfigError(cause.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setConfigLoading(false);
      });
    return () => abort.abort();
  }, [user]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  function changed() {
    setStale(Boolean(result));
    setError("");
  }
  function switchMode(next: Mode) {
    uploadVersion.current++;
    setImageLoading(false);
    setMode(next);
    setReferences([]);
    changed();
  }
  function updateReference(id: string, patch: Partial<Reference>) {
    setReferences((items) =>
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
    changed();
  }
  async function addImages(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    if (selected.length + references.length > (mode === "single" ? 1 : 6)) {
      setError(
        `当前模式最多添加 ${mode === "single" ? 1 : 6} 张图片，请先移除已有图片。`,
      );
      return;
    }
    const version = ++uploadVersion.current;
    setImageLoading(true);
    setError("");
    try {
      const next = await Promise.all(selected.map(prepareImage));
      if (version === uploadVersion.current) {
        setReferences((previous) => [...previous, ...next]);
        changed();
      }
    } catch (cause) {
      if (version === uploadVersion.current)
        setError(cause instanceof Error ? cause.message : "图片处理失败。");
    } finally {
      if (version === uploadVersion.current) setImageLoading(false);
    }
  }
  function openSettings() {
    dialog.current?.showModal();
  }
  async function saveConfig(event: FormEvent) {
    event.preventDefault();
    if (!user || saving) return;
    setSaving(true);
    setConfigError("");
    try {
      const data = await readReply(
        await fetch("/api/model-config", {
          signal: AbortSignal.timeout(30000),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            providerId,
            apiBaseUrl,
            model,
            apiKey: apiKey || undefined,
          }),
        }),
      );
      setConfig(data.config);
      setApiKey("");
      dialog.current?.close();
      setNotice("模型配置已保存");
    } catch (cause) {
      setConfigError(cause instanceof Error ? cause.message : "配置保存失败。");
    } finally {
      setSaving(false);
    }
  }
  async function generate(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (loading || imageLoading) return;
    if (!idea.trim()) {
      setError("先写下你的画面、动作或想法。");
      return;
    }
    if (!Number.isInteger(duration) || duration < 1 || duration > 30) {
      setError("视频时长需要是 1–30 之间的整数。");
      return;
    }
    if (mode === "single" && references.length !== 1) {
      setError("请添加一张参考图。");
      return;
    }
    if (mode === "multi" && references.length < 2) {
      setError("多图模式需要 2–6 张参考图。");
      return;
    }
    if (!user) {
      setError("请先登录，再生成提示词。文字草稿会保留在此浏览器。");
      return;
    }
    if (!config?.hasApiKey) {
      openSettings();
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    const timer = setTimeout(() => abort.abort("timeout"), 130000);
    setLoading(true);
    try {
      const data = await readReply(
        await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          body: JSON.stringify({
            mode: "story",
            locale,
            idea: idea.trim(),
            genre: "视频提示词优化",
            style,
            duration,
            platform: `RunningHub / 通用视频画布 · ${aspect}`,
            videoModel: targetModel.trim() || "通用视频模型",
            lockCharacters: true,
            referenceImages: references.map(({ data, name, role, note }) => ({
              data,
              name,
              role,
              note,
            })),
            referenceImage: references.length === 1 ? references[0].data : null,
            referenceNotes: `输出可直接用于视频模型的动态提示词。画幅 ${aspect}，总时长严格为 ${duration} 秒。${references.map((r, i) => `参考图 ${i + 1}：${r.role}；${r.note || "保留对应视觉特征"}`).join("\n")}`,
          }),
        }),
      );
      if (
        !Array.isArray(data.shots) ||
        !data.shots.length ||
        data.shots.some(
          (shot: Shot) =>
            !shot ||
            typeof shot.prompt !== "string" ||
            !shot.prompt.trim() ||
            [shot.time, shot.shot, shot.camera, shot.audio].some(
              (value) => typeof value !== "string",
            ),
        )
      )
        throw new Error("模型未返回可用提示词，请重新生成或更换模型。");
      const next: Result = {
        title:
          typeof data.story?.title === "string"
            ? data.story.title
            : "你的视频提示词",
        analysis:
          typeof data.visualAnalysis === "string" ? data.visualAnalysis : "",
        shots: data.shots,
        model: data.generatedBy || config.model,
        duration,
        aspect,
      };
      setResult(next);
      setPrompt(
        `Duration: ${duration}s · Aspect ratio: ${aspect}\n\n${next.shots.map((shot) => `${shot.time ? `[${shot.time}] ` : ""}${shot.prompt}`).join("\n\n")}`,
      );
      setTab("prompt");
      setStale(false);
      setNotice("提示词已生成，可编辑后复制");
    } catch (cause) {
      setError(
        abort.signal.aborted
          ? abort.signal.reason === "timeout"
            ? "生成超时，请重试或更换模型。"
            : "已取消本次生成。"
          : cause instanceof Error
            ? cause.message
            : "生成失败，请重试。",
      );
    } finally {
      clearTimeout(timer);
      setLoading(false);
      controller.current = null;
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制到剪贴板");
    } catch {
      setError("浏览器未允许复制，请选中结果文字手动复制。");
    }
  }
  function download() {
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob(
        [
          `# ${result.title}\n\n${prompt}\n\n## 分镜\n\n${result.shots.map((s) => `### ${s.time} ${s.shot}\n${s.prompt}`).join("\n\n")}`,
        ],
        { type: "text/markdown;charset=utf-8" },
      ),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "FRAME-video-prompt.md";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="prompt-app">
      <header className="app-header">
        <a className="brand" href="/" aria-label="FRAME 首页">
          <span className="brand-mark">
            F<span />
          </span>
          FRAME<span className="brand-caption">PROMPT STUDIO</span>
        </a>
        <nav aria-label="主导航">
          <span className="current-page">提示词工作台</span>
          <button className="model-button" onClick={openSettings}>
            <Icon name="settings" size={17} />
            <span>
              {configLoading
                ? "读取模型配置…"
                : config?.model || "连接语言模型"}
            </span>
          </button>
          {user ? (
            <span className="account" title={user.email}>
              {user.displayName.slice(0, 12)}
              <a href="/signout-with-chatgpt?return_to=%2F">退出</a>
            </span>
          ) : (
            <a className="sign-in" href="/signin-with-chatgpt?return_to=%2F">
              登录
            </a>
          )}
        </nav>
      </header>
      <main className="workbench-main">
        <section className="intro">
          <div>
            <p className="eyebrow">
              <span />
              IDEAS INTO MOTION
            </p>
            <h1>
              好画面，<span>从好提示词开始。</span>
            </h1>
            <p className="intro-copy">
              写下想法，或者给出参考图。把模糊的灵感，变成可以直接使用的视频提示词。
            </p>
          </div>
          <div className="intro-note">
            <Icon name="spark" size={24} />
            <span>
              从一句话，到一个镜头。<small>为你的视频创作，写好第一步。</small>
            </span>
          </div>
        </section>
        <div className="workspace">
          <form className="composer panel" onSubmit={generate}>
            <div className="panel-heading">
              <h2>创作输入</h2>
              <span>YOUR STARTING POINT</span>
            </div>
            <fieldset disabled={loading}>
              <legend className="sr-only">提示词创作参数</legend>
              <div className="mode-tabs" role="group" aria-label="输入方式">
                {modes.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={mode === item.id}
                    className={mode === item.id ? "active" : ""}
                    onClick={() => switchMode(item.id)}
                  >
                    <span>{item.name}</span>
                    <small>{item.detail}</small>
                  </button>
                ))}
              </div>
              {mode !== "text" && (
                <div className="reference-section">
                  <div className="field-top">
                    <label htmlFor="reference-files">
                      参考图片{" "}
                      <span>
                        {references.length} / {mode === "single" ? 1 : 6}
                      </span>
                    </label>
                    <span>JPG / PNG / WebP · 每张 ≤ 10 MB</span>
                  </div>
                  <input
                    ref={files}
                    id="reference-files"
                    className="file-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple={mode === "multi"}
                    onChange={addImages}
                    disabled={imageLoading}
                  />
                  <div className="reference-grid">
                    {references.map((item, index) => (
                      <article key={item.id} className="reference-card">
                        <div className="reference-thumbnail">
                          <img
                            src={item.data}
                            alt={`参考图 ${index + 1}：${item.name}`}
                          />
                          <span>REF {String(index + 1).padStart(2, "0")}</span>
                          <button
                            type="button"
                            aria-label={`移除参考图 ${index + 1}`}
                            onClick={() => {
                              setReferences((current) =>
                                current.filter((r) => r.id !== item.id),
                              );
                              changed();
                            }}
                          >
                            <Icon name="close" size={14} />
                          </button>
                        </div>
                        <select
                          aria-label={`参考图 ${index + 1} 的职责`}
                          value={item.role}
                          onChange={(event) =>
                            updateReference(item.id, {
                              role: event.target.value,
                            })
                          }
                        >
                          {roles.map((role) => (
                            <option key={role}>{role}</option>
                          ))}
                        </select>
                        <input
                          aria-label={`参考图 ${index + 1} 的补充说明`}
                          placeholder="想保留哪些特征？"
                          maxLength={120}
                          value={item.note}
                          onChange={(event) =>
                            updateReference(item.id, {
                              note: event.target.value,
                            })
                          }
                        />
                      </article>
                    ))}
                    {references.length < (mode === "single" ? 1 : 6) && (
                      <button
                        className="upload-tile"
                        type="button"
                        disabled={imageLoading}
                        onClick={() => files.current?.click()}
                      >
                        <Icon name="image" size={27} />
                        <strong>
                          {imageLoading ? "正在处理图片…" : "添加参考图"}
                        </strong>
                        <small>
                          {mode === "single"
                            ? "延续主体、场景或风格"
                            : "至少 2 张，逐张指定参考职责"}
                        </small>
                      </button>
                    )}
                  </div>
                  <p className="field-hint">
                    参考图用于理解视觉信息，生成结果仍然是文字。请使用支持图像理解的语言模型。
                  </p>
                </div>
              )}
              <div className="idea-field">
                <div className="field-top">
                  <label htmlFor="idea">
                    {mode === "text"
                      ? "你想拍一个怎样的画面？"
                      : "这些参考图，要变成怎样的视频？"}
                  </label>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => {
                      setIdea(example);
                      changed();
                    }}
                  >
                    试试一个灵感
                  </button>
                </div>
                <textarea
                  id="idea"
                  value={idea}
                  maxLength={800}
                  onChange={(event) => {
                    setIdea(event.target.value);
                    changed();
                  }}
                  placeholder={
                    mode === "text"
                      ? "比如：雨夜的东京街头，一只橘猫追着自己的影子跑过便利店。镜头低角度跟随，霓虹灯倒映在积水里……"
                      : "描述主体要做什么、镜头如何运动，以及希望保留或改变的内容……"
                  }
                  required
                />
                <div className="textarea-footer">
                  <span>主体、动作、场景、镜头。想到什么，就写什么。</span>
                  <span>{idea.length} / 800</span>
                </div>
              </div>
              <section className="duration-section">
                <div className="field-top">
                  <label htmlFor="duration">视频时长</label>
                  <div className="duration-number">
                    <input
                      aria-label="视频时长（秒）"
                      type="number"
                      min={1}
                      max={30}
                      step={1}
                      required
                      value={Number.isNaN(duration) ? "" : duration}
                      onChange={(event) => {
                        setDuration(
                          event.target.value === ""
                            ? NaN
                            : Number(event.target.value),
                        );
                        changed();
                      }}
                    />
                    <span>秒</span>
                  </div>
                </div>
                <input
                  id="duration"
                  aria-label="视频时长滑块"
                  type="range"
                  min={1}
                  max={30}
                  step={1}
                  value={Number.isFinite(duration) ? duration : 1}
                  onChange={(event) => {
                    setDuration(Number(event.target.value));
                    changed();
                  }}
                  style={
                    {
                      "--range-progress": `${(((Number.isFinite(duration) ? duration : 1) - 1) / 29) * 100}%`,
                    } as CSSProperties
                  }
                />
                <div className="range-ends">
                  <span>1 秒</span>
                  <div>
                    {[5, 10, 15, 30].map((value) => (
                      <button
                        type="button"
                        key={value}
                        className={duration === value ? "selected" : ""}
                        onClick={() => {
                          setDuration(value);
                          changed();
                        }}
                      >
                        {value}s
                      </button>
                    ))}
                  </div>
                  <span>30 秒</span>
                </div>
              </section>
              <div className="option-grid">
                <label>
                  画幅比例
                  <select
                    aria-label="画幅比例"
                    value={aspect}
                    onChange={(event) => {
                      setAspect(event.target.value);
                      changed();
                    }}
                  >
                    <option value="16:9">16:9 · 横屏</option>
                    <option value="9:16">9:16 · 竖屏</option>
                    <option value="1:1">1:1 · 方形</option>
                  </select>
                </label>
                <label>
                  视觉风格
                  <select
                    aria-label="视觉风格"
                    value={style}
                    onChange={(event) => {
                      setStyle(event.target.value);
                      changed();
                    }}
                  >
                    {[
                      "电影写实",
                      "自然纪实",
                      "日系动画",
                      "3D 动画",
                      "复古胶片",
                      "跟随创意",
                    ].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label>
                  提示词语言
                  <select
                    aria-label="提示词语言"
                    value={locale}
                    onChange={(event) => {
                      setLocale(event.target.value);
                      changed();
                    }}
                  >
                    <option value="zh-CN">简体中文</option>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                    <option value="zh-TW">繁體中文</option>
                  </select>
                </label>
              </div>
              <details className="advanced">
                <summary>
                  目标模型 <span>{targetModel || "通用视频模型"}</span>
                </summary>
                <label htmlFor="target-model">在目标画布中使用的视频模型</label>
                <input
                  id="target-model"
                  placeholder="如 Wan、Seedance；留空使用通用表达"
                  maxLength={80}
                  value={targetModel}
                  onChange={(event) => {
                    setTargetModel(event.target.value);
                    changed();
                  }}
                />
                <p className="field-hint">
                  时长是提示词的规划目标，实际可生成时长由目标视频模型决定。
                </p>
              </details>
            </fieldset>
            <div className="generate-section">
              {error && (
                <div className="error-banner" role="alert">
                  {error}
                  {!user && (
                    <a href="/signin-with-chatgpt?return_to=%2F">登录账户</a>
                  )}
                </div>
              )}
              <button
                type="submit"
                className="generate-button"
                disabled={loading || imageLoading || configLoading}
              >
                <Icon name="spark" />
                {loading ? "正在构思你的镜头…" : "生成视频提示词"}
                <span>{Number.isFinite(duration) ? duration : "—"}s</span>
              </button>
              {loading ? (
                <button
                  type="button"
                  className="cancel-button"
                  onClick={() => controller.current?.abort()}
                >
                  取消本次生成
                </button>
              ) : (
                <p className="generation-note">
                  {user
                    ? config?.hasApiKey
                      ? `使用 ${config.model} 生成`
                      : "首次使用，请连接你的语言模型"
                    : "登录并连接语言模型后生成 · 文字草稿自动保存在此浏览器"}
                </p>
              )}
            </div>
          </form>
          <section
            className={`result-panel panel ${loading ? "is-loading" : ""}`}
            aria-labelledby="result-heading"
            aria-busy={loading}
          >
            <div className="panel-heading">
              <h2 id="result-heading">提示词输出</h2>
              <span>
                {result
                  ? `${result.duration}s / ${result.aspect}`
                  : "READY FOR YOUR CANVAS"}
              </span>
            </div>
            {result ? (
              <>
                <div className="result-title">
                  <span className="result-kicker">YOUR NEXT SCENE</span>
                  <h3>{result.title}</h3>
                  <p>
                    {stale
                      ? "参数已修改，请重新生成。当前展示上一次生成的结果。"
                      : "可以直接使用，也可以在这里继续打磨。"}
                  </p>
                </div>
                <div className="result-tabs" role="group" aria-label="结果视图">
                  <button
                    type="button"
                    className={tab === "prompt" ? "active" : ""}
                    aria-pressed={tab === "prompt"}
                    onClick={() => setTab("prompt")}
                  >
                    完整提示词
                  </button>
                  <button
                    type="button"
                    className={tab === "shots" ? "active" : ""}
                    aria-pressed={tab === "shots"}
                    onClick={() => setTab("shots")}
                  >
                    分镜细节 <span>{result.shots.length}</span>
                  </button>
                </div>
                {tab === "prompt" ? (
                  <div className="prompt-output">
                    <label className="sr-only" htmlFor="generated-prompt">
                      可编辑的视频提示词
                    </label>
                    <textarea
                      id="generated-prompt"
                      value={prompt}
                      onChange={(event) => setPrompt(event.target.value)}
                    />
                    <div className="output-meta">
                      <span>可编辑 · {prompt.length} 字符</span>
                      <span>{result.model}</span>
                    </div>
                  </div>
                ) : (
                  <div className="shot-list">
                    {result.shots.map((shot, index) => (
                      <article
                        className="shot-card"
                        key={`${shot.id}-${index}`}
                      >
                        <header>
                          <span>{shot.time || `镜头 ${index + 1}`}</span>
                          <button
                            type="button"
                            aria-label={`复制镜头 ${index + 1}`}
                            onClick={() => copy(shot.prompt)}
                          >
                            <Icon name="copy" size={16} />
                          </button>
                        </header>
                        <h4>{shot.shot || `镜头 ${index + 1}`}</h4>
                        <p>{shot.prompt}</p>
                        {shot.camera && <small>镜头 · {shot.camera}</small>}
                        {shot.audio && <small>声音 · {shot.audio}</small>}
                      </article>
                    ))}
                  </div>
                )}
                {result.analysis && (
                  <details className="reference-analysis">
                    <summary>参考图解读</summary>
                    <p>{result.analysis}</p>
                  </details>
                )}
                <div className="output-actions">
                  <button
                    className="copy-button"
                    type="button"
                    disabled={!prompt.trim()}
                    onClick={() => copy(prompt)}
                  >
                    <Icon name="copy" size={17} />
                    复制完整提示词
                  </button>
                  <button
                    className="download-button"
                    type="button"
                    onClick={download}
                    aria-label="下载提示词 Markdown 文件"
                  >
                    <Icon name="download" size={19} />
                  </button>
                </div>
              </>
            ) : (
              <div className="empty-output">
                <div className="empty-art" aria-hidden="true">
                  <div className="art-frame">
                    <span className="art-orbit" />
                    <Icon name="spark" size={38} />
                    <span className="art-cursor" />
                  </div>
                  <span className="art-label">A SCENE STARTS HERE</span>
                </div>
                <h3>
                  {loading
                    ? "让想法，变得具体。"
                    : "你的下一个好镜头，\n从这里开始。"}
                </h3>
                <p>
                  {loading
                    ? "正在整理主体、动作与镜头节奏。\n生成完成后，提示词会出现在这里。"
                    : "填写左侧创作输入，生成可编辑、\n可复制的视频提示词。"}
                </p>
                <div className="empty-tags">
                  <span>清晰的主体</span>
                  <span>连贯的动作</span>
                  <span>准确的镜头</span>
                </div>
              </div>
            )}
            <div className="canvas-note">
              <span>下一站，你的视频画布。</span>
              <p>
                复制提示词，粘贴到 RunningHub、ComfyUI
                等视频工具的提示词节点中。参考图需在目标工具中另行上传。
              </p>
            </div>
          </section>
        </div>
        <footer className="app-footer">
          <span>FRAME · 为想法找到更好的表达</span>
          <span>文字 / 参考图输入 · 1–30 秒视频规划</span>
        </footer>
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      <dialog
        className="settings-dialog"
        ref={dialog}
        onClose={() => setApiKey("")}
      >
        <div className="dialog-heading">
          <div>
            <p className="eyebrow">LANGUAGE MODEL</p>
            <h2>连接你的创作引擎</h2>
          </div>
          <button
            type="button"
            aria-label="关闭模型设置"
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <p className="settings-intro">
          使用语言模型理解创意与参考图，输出视频提示词。
        </p>
        {user && (
          <p className="settings-account">
            <span>{user.email}</span>
            <a href="/signout-with-chatgpt?return_to=%2F">退出登录</a>
          </p>
        )}
        {!user ? (
          <div className="login-state">
            <p>登录后可保存并使用模型连接。</p>
            <a className="sign-in" href="/signin-with-chatgpt?return_to=%2F">
              使用 ChatGPT 登录
            </a>
          </div>
        ) : (
          <form onSubmit={saveConfig}>
            <fieldset disabled={saving}>
              <label>
                服务商
                <select
                  value={providerId}
                  onChange={(event) => {
                    setProviderId(event.target.value);
                    setApiBaseUrl(providerById(event.target.value).baseUrl);
                    setModel("");
                    setApiKey("");
                  }}
                >
                  {MODEL_PROVIDERS.map((provider) => (
                    <option value={provider.id} key={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                API 地址
                <input
                  type="url"
                  value={apiBaseUrl}
                  onChange={(event) => setApiBaseUrl(event.target.value)}
                  placeholder="https://…/v1"
                  required
                />
              </label>
              <label>
                模型名称
                <input
                  value={model}
                  maxLength={180}
                  onChange={(event) => setModel(event.target.value)}
                  placeholder="填写服务商提供的模型 ID"
                  required
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={
                    config?.hasApiKey
                      ? "已保存；同一连接留空沿用"
                      : "填写你的 API Key"
                  }
                />
              </label>
              <p className="field-hint">
                参考图模式需要模型支持图像理解。密钥由服务器加密保存，不会写入浏览器草稿。
              </p>
            </fieldset>
            {configError && (
              <p className="error-banner" role="alert">
                {configError}
              </p>
            )}
            <button className="generate-button" type="submit" disabled={saving}>
              {saving ? "正在保存…" : "保存模型连接"}
            </button>
          </form>
        )}
      </dialog>
    </div>
  );
}
