"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type CSSProperties,
} from "react";
import {
  MODEL_PROVIDERS,
  normalizeBaseUrl,
  providerById,
} from "./model-providers";
import type { Locale } from "./i18n";
import ImageWorkbench from "./ImageWorkbench";
import SceneInput from "./SceneInput";
import { removeImageReferences, sceneParagraphs } from "./scene-references";
import {
  CAMERA_STYLES,
  VIDEO_MODEL_NAMES,
  cameraStyleById,
  maxShots,
  type CameraStyleId,
} from "./camera-language";
import {
  formatPrompt,
  formatShot,
  shotDetails,
  type PromptShot,
} from "./prompt-output";
import { readTheme, saveTheme, themes, type Theme } from "./theme";

type User = { displayName: string; email: string; userId: string } | null;
type Mode = "text" | "single" | "multi";
type Reference = {
  id: string;
  number: number;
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
type ConnectionIdentity = Pick<Config, "providerId" | "apiBaseUrl">;
type ConnectionMutation = ConnectionIdentity & {
  model?: string;
  apiKey?: string;
  action?: "activate";
};
type ConnectionState = { config: Config | null; connections: Config[] };
type ModelOption = { id: string; label: string };
type ModelLookup =
  | { models: ModelOption[]; error?: never }
  | { models?: never; error: string };
type Result = {
  title: string;
  analysis: string;
  direction: string;
  shots: PromptShot[];
  locale: Locale;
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
  "一位宇航员在废弃的月球温室里，发现一朵刚刚绽放的花。他摘下手套，指尖停在花瓣前，迟疑一拍才轻触。花瓣微颤，窗外的地球缓缓升起。用镜头从低位跟拍过渡到花瓣特写，最后缓缓拉远，留出温室的空旷。";

function Icon({
  name,
  size = 20,
}: {
  name:
    | "spark"
    | "copy"
    | "image"
    | "download"
    | "settings"
    | "close"
    | "palette"
    | "film"
    | "text"
    | "stack";
  size?: number;
}) {
  const paths = {
    spark: "m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z",
    copy: "M8 8h12v13H8ZM16 8V3H3v13h5",
    image: "M3 3h18v18H3Zm0 13 5-5 5 5 3-3 5 5M7 7h1",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
    settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
    close: "m6 6 12 12M6 18 18 6",
    palette:
      "M12 3a9 9 0 1 0 0 18h1.2a1.7 1.7 0 0 0 1.2-2.9 1.5 1.5 0 0 1 1-2.6H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3ZM7 11h.01M10 7h.01M15 7h.01M17 11h.01",
    film: "M3 5h18v14H3ZM7 5v14m10-14v14M3 10h4m10 0h4M3 14h4m10 0h4",
    text: "M4 6h16M4 12h12M4 18h9",
    stack: "M7 3h14v14m-3-11H3v15h15ZM6 17l3-4 3 3 2-2 4 4",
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

async function prepareImage(file: File): Promise<Omit<Reference, "number">> {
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

function usableModelEndpoint(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function connectionIdentity({ providerId, apiBaseUrl }: ConnectionIdentity) {
  return JSON.stringify([providerId, apiBaseUrl]);
}

function modelConnectionState(data: Partial<ConnectionState>): ConnectionState {
  const config = data.config ?? null;
  return {
    config,
    connections: Array.isArray(data.connections)
      ? data.connections
      : config
        ? [config]
        : [],
  };
}

function connectionLabel(connection: Config) {
  const provider = providerById(connection.providerId);
  const endpoint =
    provider.baseUrl === connection.apiBaseUrl
      ? ""
      : ` · ${connection.apiBaseUrl.replace(/^https:\/\//, "").slice(0, 70)}`;
  return `${provider.name}${endpoint} · ${connection.model}`;
}

export default function Studio({
  user,
}: {
  user: User;
  developerAccess?: boolean;
}) {
  const [theme, setTheme] = useState<Theme>("night");
  const [workbench, setWorkbench] = useState<"video" | "image">("video");
  const [mode, setMode] = useState<Mode>("text"),
    [idea, setIdea] = useState("");
  const [duration, setDuration] = useState(10),
    [aspect, setAspect] = useState("16:9"),
    [style, setStyle] = useState("电影写实"),
    [cameraStyle, setCameraStyle] = useState<CameraStyleId>("auto"),
    [locale, setLocale] = useState<Locale>("zh-CN"),
    [targetModel, setTargetModel] = useState("");
  const [references, setReferences] = useState<Reference[]>([]),
    [imageLoading, setImageLoading] = useState(false),
    [loading, setLoading] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [configError, setConfigError] = useState("");
  const [{ config, connections }, setConnectionState] =
    useState<ConnectionState>({ config: null, connections: [] });
  const [configLoading, setConfigLoading] = useState(Boolean(user));
  const [editingConnection, setEditingConnection] = useState("");
  const [providerId, setProviderId] = useState("openai"),
    [apiBaseUrl, setApiBaseUrl] = useState(providerById("openai").baseUrl),
    [model, setModel] = useState(""),
    [apiKey, setApiKey] = useState(""),
    [saving, setSaving] = useState<"save" | "activate" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelLookup, setModelLookup] = useState<ModelLookup | null>(null);
  const [lookupVersion, setLookupVersion] = useState(0);
  const lookupController = useRef<AbortController | null>(null);
  const normalizedEndpoint = normalizeBaseUrl(apiBaseUrl);
  const enteredKey = apiKey.trim();
  const activeIdentity = config ? connectionIdentity(config) : "";
  const draftIdentity = connectionIdentity({
    providerId,
    apiBaseUrl: normalizedEndpoint,
  });
  const savedDraft = connections.find(
    (item) => connectionIdentity(item) === draftIdentity,
  );
  const canReuseKey = Boolean(savedDraft?.hasApiKey);
  const canActivate = Boolean(
    savedDraft &&
      draftIdentity === editingConnection &&
      draftIdentity !== activeIdentity &&
      !enteredKey &&
      model === savedDraft.model,
  );
  const missingLookupInput = !usableModelEndpoint(normalizedEndpoint)
    ? "填写有效的 HTTPS API 地址后，FRAME 会自动读取模型。"
    : enteredKey.length < 12 && (enteredKey || !canReuseKey)
      ? "填好 API Key 后，FRAME 会自动读取模型。"
      : "";
  const availableModels = modelLookup?.models;
  const selectedModel = availableModels?.some((option) => option.id === model)
    ? model
    : "";
  const [result, setResult] = useState<Result | null>(null),
    [prompt, setPrompt] = useState(""),
    [tab, setTab] = useState<"prompt" | "shots">("prompt"),
    [stale, setStale] = useState(false),
    [restored, setRestored] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    files = useRef<HTMLInputElement>(null),
    controller = useRef<AbortController | null>(null),
    uploadVersion = useRef(0),
    nextReferenceNumber = useRef(1),
    ideaField = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setTheme(readTheme());
    try {
      const draft = JSON.parse(
        localStorage.getItem("frame-prompt-draft-v1") || "null",
      );
      if (draft && typeof draft.idea === "string") {
        setIdea(draft.idea.slice(0, 800));
        if (
          sceneParagraphs(draft.idea.slice(0, 800)).some(
            (scene) => scene.numbers.length,
          )
        )
          setMode("multi");
        if (
          Number.isInteger(draft.duration) &&
          draft.duration >= 1 &&
          draft.duration <= 30
        )
          setDuration(draft.duration);
        if (["16:9", "9:16", "1:1"].includes(draft.aspect))
          setAspect(draft.aspect);
        const savedStyle = cameraStyleById(String(draft.cameraStyle));
        if (savedStyle) setCameraStyle(savedStyle.id);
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
          JSON.stringify({ idea, duration, aspect, cameraStyle }),
        );
      } catch {
        /* Optional storage. */
      }
  }, [idea, duration, aspect, cameraStyle, restored]);
  useEffect(() => {
    if (!user) return;
    const abort = new AbortController();
    fetch("/api/model-config", {
      cache: "no-store",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
    })
      .then(readReply)
      .then((data) => {
        const state = modelConnectionState(data);
        setConnectionState(state);
        const initial = state.config ?? state.connections[0];
        if (initial) {
          setEditingConnection(connectionIdentity(initial));
          setProviderId(initial.providerId);
          setApiBaseUrl(initial.apiBaseUrl);
          setModel(initial.model);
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
    if (!settingsOpen || !user || configLoading || missingLookupInput) return;
    const abort = new AbortController();
    lookupController.current = abort;
    const timer = setTimeout(
      async () => {
        try {
          const data = await readReply(
            await fetch("/api/model-config", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: AbortSignal.any([
                abort.signal,
                AbortSignal.timeout(15_000),
              ]),
              body: JSON.stringify({
                action: "discover",
                providerId,
                apiBaseUrl: normalizedEndpoint,
                apiKey: enteredKey || undefined,
              }),
            }),
          );
          if (!abort.signal.aborted) {
            if (!Array.isArray(data.models))
              throw new Error("无法读取服务商返回的模型列表。");
            setModelLookup({ models: data.models });
          }
        } catch (cause) {
          if (!abort.signal.aborted) {
            const error =
              cause instanceof Error && cause.name !== "TimeoutError"
                ? cause.message
                : "读取模型列表超时，请重试。";
            setModelLookup({ error });
          }
        }
      },
      enteredKey ? 750 : 0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
      if (lookupController.current === abort) lookupController.current = null;
    };
  }, [
    settingsOpen,
    user,
    configLoading,
    missingLookupInput,
    providerId,
    normalizedEndpoint,
    enteredKey,
    lookupVersion,
  ]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  function changed() {
    setStale(Boolean(result));
    setError("");
  }
  function chooseTheme(next: Theme) {
    setTheme(next);
    saveTheme(next);
  }
  function loadExample() {
    const [subject, location] = references;
    setIdea(
      mode === "multi" && subject && location
        ? `让 @图片${subject.number} 的人物走入 @图片${location.number} 的场景。摄影机从门边侧后方固定拍摄，人物停下，回头看向入口。`
        : example,
    );
    changed();
    ideaField.current?.focus();
  }
  function switchMode(next: Mode) {
    if (next === mode) return;
    uploadVersion.current++;
    setImageLoading(false);
    setMode(next);
    setReferences([]);
    if (mode === "multi")
      setIdea(idea.split("\n").map(removeImageReferences).join("\n"));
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
        const reserved = new Set(
          sceneParagraphs(ideaField.current?.value ?? idea).flatMap(
            (scene) => scene.numbers,
          ),
        );
        const numbered = next.map((item) => {
          while (reserved.has(nextReferenceNumber.current))
            nextReferenceNumber.current++;
          return { ...item, number: nextReferenceNumber.current++ };
        });
        setReferences((previous) => [...previous, ...numbered]);
        changed();
      }
    } catch (cause) {
      if (version === uploadVersion.current)
        setError(cause instanceof Error ? cause.message : "图片处理失败。");
    } finally {
      if (version === uploadVersion.current) setImageLoading(false);
    }
  }
  function editConnection(connection?: Config | null) {
    setEditingConnection(connection ? connectionIdentity(connection) : "");
    setProviderId(connection?.providerId ?? "openai");
    setApiBaseUrl(connection?.apiBaseUrl ?? providerById("openai").baseUrl);
    setModel(connection?.model ?? "");
    setApiKey("");
    refreshModelLookup();
  }
  function openSettings() {
    editConnection(config ?? connections[0]);
    setSettingsOpen(true);
    dialog.current?.showModal();
  }
  function refreshModelLookup() {
    lookupController.current?.abort();
    setModelLookup(null);
    setLookupVersion((version) => version + 1);
    setConfigError("");
  }
  function closeSettings() {
    lookupController.current?.abort();
    setModelLookup(null);
    setSettingsOpen(false);
    setApiKey("");
  }
  async function saveConfig(event: FormEvent) {
    event.preventDefault();
    if (!user || saving || !selectedModel) return;
    await updateConfig({
      providerId,
      apiBaseUrl: normalizedEndpoint,
      model: selectedModel,
      apiKey: enteredKey || undefined,
    });
  }
  async function activateConfig() {
    if (!user || saving || !canActivate) return;
    await updateConfig({
      providerId,
      apiBaseUrl: normalizedEndpoint,
      action: "activate",
    });
  }
  async function updateConfig(body: ConnectionMutation) {
    const activating = body.action === "activate";
    setSaving(activating ? "activate" : "save");
    setConfigError("");
    try {
      const data = await readReply(
        await fetch("/api/model-config", {
          signal: AbortSignal.timeout(30000),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      setConnectionState(modelConnectionState(data));
      dialog.current?.close();
      setNotice(activating ? "已切换模型连接" : "模型连接已保存并启用");
    } catch (cause) {
      setConfigError(
        cause instanceof Error ? cause.message : "暂时无法更新模型连接。",
      );
    } finally {
      setSaving(null);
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
    const paragraphs = mode === "multi" ? sceneParagraphs(idea) : [];
    const cited = new Set(paragraphs.flatMap((scene) => scene.numbers));
    const missing = [...cited].find(
      (number) => !references.some((reference) => reference.number === number),
    );
    if (missing !== undefined) {
      setError(`图片 ${missing} 已移除或未上传。请在输入栏重新选择该引用。`);
      ideaField.current?.focus();
      return;
    }
    if (cited.size && paragraphs.length > maxShots(duration)) {
      setError(
        `当前时长最多安排 ${maxShots(duration)} 镜。请延长时长，或把同一镜的文字放在一段。`,
      );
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
    const timer = setTimeout(
      () => abort.abort("timeout"),
      cited.size ? 180_000 : 130_000,
    );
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
            cameraStyle,
            duration,
            platform: `RunningHub / 通用视频画布 · ${aspect}`,
            videoModel: targetModel.trim() || "通用视频模型",
            lockCharacters: true,
            ...(mode === "multi"
              ? {
                  referenceScope: "scenes",
                  referenceImages: references
                    .filter(({ number }) => cited.has(number))
                    .map(({ data, number }) => ({ data, number })),
                }
              : {
                  referenceImages: references.map(
                    ({ data, name, role, note }) => ({
                      data,
                      name,
                      role,
                      note,
                    }),
                  ),
                  referenceImage:
                    references.length === 1 ? references[0].data : null,
                }),
          }),
        }),
      );
      if (
        !Array.isArray(data.shots) ||
        !data.shots.length ||
        data.shots.some(
          (shot: PromptShot) =>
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
        direction:
          typeof data.story?.direction === "string" ? data.story.direction : "",
        shots: data.shots,
        model: data.generatedBy || config.model,
        duration,
        aspect,
        locale,
      };
      setResult(next);
      setPrompt(
        formatPrompt(next.shots, locale, duration, aspect, next.direction),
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
      new Blob([`# ${result.title}\n\n${prompt}\n`], {
        type: "text/markdown;charset=utf-8",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "FRAME-video-prompt.md";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="prompt-app" id="top" data-theme={theme}>
      <header className="app-header">
        <a className="brand" href="#top" aria-label="FRAME，返回顶部">
          <span className="brand-mark">
            F<span />
          </span>
          FRAME<span className="brand-caption">PROMPT STUDIO</span>
        </a>
        <nav aria-label="主导航">
          <span className="current-page">
            {workbench === "image" ? "文生图工作台" : "提示词工作台"}
          </span>
          <label className="theme-switch">
            <Icon name="palette" size={17} />
            <span className="sr-only">网站主题</span>
            <select
              aria-label="网站主题"
              value={theme}
              onChange={(event) => chooseTheme(event.target.value as Theme)}
            >
              {themes.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="model-button"
            onClick={openSettings}
            title={config ? connectionLabel(config) : undefined}
          >
            <Icon name="settings" size={17} />
            <span>
              {configLoading
                ? "读取模型配置…"
                : config?.model || "连接语言模型"}
            </span>
          </button>
          {user ? (
            <span className="account" title={user.email}>
              <span>{user.displayName}</span>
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
        <div className="workbench-switch" role="group" aria-label="创作模块">
          <button
            type="button"
            aria-pressed={workbench === "video"}
            aria-controls="video-workbench"
            onClick={() => setWorkbench("video")}
          >
            <Icon name="film" size={16} />
            视频提示词
          </button>
          <button
            type="button"
            aria-pressed={workbench === "image"}
            aria-controls="image-workbench"
            onClick={() => setWorkbench("image")}
          >
            <Icon name="image" size={16} />
            文生图
          </button>
        </div>
        <section className="intro">
          <div className="intro-content">
            {workbench === "video" ? (
              <>
                <h1>
                  让想法<span>拍成画面。</span>
                </h1>
                <p className="intro-copy">
                  写一段故事，或放进一张参考图。为每个镜头写出动作、运镜和情绪。
                </p>
              </>
            ) : (
              <>
                <h1>
                  把文字<span>变成图像。</span>
                </h1>
                <p className="intro-copy">
                  描述主体、构图和光线，生成一张可直接下载的图片。
                </p>
              </>
            )}
          </div>
        </section>
        <div
          className="workspace"
          id="video-workbench"
          hidden={workbench !== "video"}
        >
          <form id="composer" className="composer panel" onSubmit={generate}>
            <div className="panel-heading">
              <h2>创作输入</h2>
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
                    <Icon
                      name={
                        item.id === "text"
                          ? "text"
                          : item.id === "single"
                            ? "image"
                            : "stack"
                      }
                      size={17}
                    />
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
                    {references.map((item) => (
                      <article key={item.id} className="reference-card">
                        <div className="reference-thumbnail">
                          <img
                            src={item.data}
                            alt={`图片${item.number}：${item.name}`}
                          />
                          <span>图片{item.number}</span>
                          <button
                            type="button"
                            aria-label={`移除参考图 ${item.number}`}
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
                        {mode === "single" ? (
                          <>
                            <select
                              aria-label={`参考图 ${item.number} 的职责`}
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
                              aria-label={`参考图 ${item.number} 的补充说明`}
                              placeholder="想保留哪些特征？"
                              maxLength={120}
                              value={item.note}
                              onChange={(event) =>
                                updateReference(item.id, {
                                  note: event.target.value,
                                })
                              }
                            />
                          </>
                        ) : (
                          <p className="reference-file-name" title={item.name}>
                            {item.name}
                          </p>
                        )}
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
                            : "上传 2–6 张，在输入栏中点名"}
                        </small>
                      </button>
                    )}
                  </div>
                  <p className="field-hint">
                    {mode === "multi"
                      ? "请使用支持图像理解的语言模型。"
                      : "参考图用于理解视觉信息，生成结果仍然是文字。请使用支持图像理解的语言模型。"}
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
                    onClick={loadExample}
                  >
                    填入示例
                  </button>
                </div>
                <SceneInput
                  field={ideaField}
                  value={idea}
                  images={references}
                  enabled={mode === "multi"}
                  onChange={(value) => {
                    setIdea(value);
                    changed();
                  }}
                  placeholder={
                    mode === "text"
                      ? "比如：雨夜的东京街头，一只橘猫追着自己的影子跑过便利店。镜头低角度跟随，霓虹灯倒映在积水里……"
                      : mode === "multi"
                        ? "一镜一段。比如：特写 @图片1 的雨伞，镜头沿伞沿缓慢横移。"
                        : "描述主体要做什么、镜头如何运动，以及希望保留或改变的内容……"
                  }
                />
                <div className="textarea-footer">
                  <span
                    id={mode === "multi" ? "scene-reference-hint" : undefined}
                  >
                    {mode === "multi"
                      ? "输入 @ 选图。每段只用本段点名的参考图。"
                      : "可以写下人物的心情、动作节奏和你希望的运镜。"}
                  </span>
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
                  镜头风格
                  <select
                    aria-label="镜头风格"
                    aria-describedby="camera-style-hint"
                    value={cameraStyle}
                    onChange={(event) => {
                      setCameraStyle(event.target.value as CameraStyleId);
                      changed();
                    }}
                  >
                    {CAMERA_STYLES.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  提示词语言
                  <select
                    aria-label="提示词语言"
                    value={locale}
                    onChange={(event) => {
                      setLocale(event.target.value as Locale);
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
              <p
                className="field-hint camera-style-hint"
                id="camera-style-hint"
              >
                镜头风格 · {cameraStyleById(cameraStyle)?.detail}
              </p>
              <details className="advanced">
                <summary>
                  目标模型 <span>{targetModel || "通用视频模型"}</span>
                </summary>
                <label htmlFor="target-model">在目标画布中使用的视频模型</label>
                <input
                  id="target-model"
                  placeholder="如 Wan、Seedance；留空使用通用表达"
                  maxLength={80}
                  list="target-model-options"
                  value={targetModel}
                  onChange={(event) => {
                    setTargetModel(event.target.value);
                    changed();
                  }}
                />
                <datalist id="target-model-options">
                  {VIDEO_MODEL_NAMES.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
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
              {result && (
                <span>
                  {result.duration}s / {result.aspect}
                </span>
              )}
            </div>
            {loading && (
              <div
                className="generation-progress"
                role="progressbar"
                aria-label="正在编排镜头"
              >
                <span />
              </div>
            )}
            {result ? (
              <>
                <div className="result-title">
                  <h3>{result.title}</h3>
                  <p>
                    {stale
                      ? "参数已修改，请重新生成。当前展示上一次生成的结果。"
                      : "完整提示词包含每个镜头的动作、运镜与声音细节。"}
                  </p>
                </div>
                {result.direction && (
                  <div className="visual-plan">
                    <h4>影像方案</h4>
                    <p>{result.direction}</p>
                  </div>
                )}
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
                            onClick={() =>
                              copy(formatShot(shot, result.locale))
                            }
                          >
                            <Icon name="copy" size={16} />
                          </button>
                        </header>
                        <h4>{shot.shot || `镜头 ${index + 1}`}</h4>
                        <p>{shot.prompt}</p>
                        <dl className="shot-details">
                          {shotDetails(shot, result.locale).map(
                            ({ label, text }) => (
                              <div key={label}>
                                <dt>{label}</dt>
                                <dd>{text}</dd>
                              </div>
                            ),
                          )}
                        </dl>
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
                  <span className="viewfinder-corners" />
                  <Icon name="film" size={31} />
                </div>
                <h3>{loading ? "正在编排镜头" : "在这里查看你的分镜"}</h3>
                <p>
                  {loading
                    ? "正在整理画面动作、运镜与声画细节。"
                    : "生成后可逐镜查看，或复制整段提示词。"}
                </p>
              </div>
            )}
            <div className="canvas-note">
              <p>
                可将提示词复制到 RunningHub、ComfyUI
                等视频工具。参考图需在目标工具中另行上传。
              </p>
            </div>
          </section>
        </div>
        <ImageWorkbench
          visible={workbench === "image"}
          signedIn={Boolean(user)}
          configLoading={configLoading}
          connections={connections}
          activeConnection={config}
          openSettings={openSettings}
        />
        <footer className="app-footer">
          <span>FRAME PROMPT STUDIO</span>
          <span>{workbench === "image" ? "文生图" : "1–30 秒视频提示词"}</span>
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
        onClose={closeSettings}
        onCancel={(event) => {
          if (saving) event.preventDefault();
        }}
      >
        <div className="dialog-heading">
          <div>
            <p className="eyebrow">LANGUAGE MODEL</p>
            <h2>连接你的创作引擎</h2>
          </div>
          <button
            type="button"
            aria-label="关闭模型设置"
            disabled={Boolean(saving)}
            onClick={() => dialog.current?.close()}
          >
            <Icon name="close" />
          </button>
        </div>
        <p className="settings-intro">
          已保存的连接会跟随账号，可随时切换提示词生成所用的模型。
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
            <fieldset disabled={Boolean(saving) || configLoading}>
              {connections.length > 0 && (
                <div className="saved-connections">
                  <label>
                    已保存的连接
                    <select
                      value={editingConnection}
                      onChange={(event) => {
                        const id = event.target.value;
                        editConnection(
                          connections.find(
                            (item) => connectionIdentity(item) === id,
                          ),
                        );
                      }}
                    >
                      {connections.map((connection) => {
                        const id = connectionIdentity(connection);
                        return (
                          <option key={id} value={id}>
                            {connectionLabel(connection)}
                            {id === activeIdentity ? "（当前使用）" : ""}
                          </option>
                        );
                      })}
                      <option value="">＋ 添加连接</option>
                    </select>
                  </label>
                  {editingConnection &&
                    editingConnection !== activeIdentity && (
                      <button
                        type="button"
                        className="use-saved-connection"
                        disabled={!canActivate}
                        onClick={activateConfig}
                      >
                        {saving === "activate" ? "正在切换…" : "切换使用"}
                      </button>
                    )}
                </div>
              )}
              <label>
                服务商
                <select
                  value={providerId}
                  onChange={(event) => {
                    setProviderId(event.target.value);
                    setApiBaseUrl(providerById(event.target.value).baseUrl);
                    setModel("");
                    setApiKey("");
                    refreshModelLookup();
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
                  onChange={(event) => {
                    const address = event.target.value;
                    setApiBaseUrl(address);
                    if (normalizeBaseUrl(address) !== normalizedEndpoint) {
                      setApiKey("");
                      setModel("");
                      refreshModelLookup();
                    }
                  }}
                  placeholder="https://…/v1"
                  required
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setModel("");
                    refreshModelLookup();
                  }}
                  placeholder={
                    canReuseKey ? "已保存，留空沿用" : "填写你的 API Key"
                  }
                />
              </label>
              <div className="model-picker">
                <label>
                  模型名称
                  <select
                    value={selectedModel}
                    onChange={(event) => setModel(event.target.value)}
                    disabled={!availableModels?.length}
                    aria-describedby="model-lookup-status"
                    required
                  >
                    <option value="" disabled>
                      {availableModels?.length
                        ? "选择一个模型"
                        : "等待可用模型"}
                    </option>
                    {availableModels?.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label === id ? id : `${label} · ${id}`}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="model-lookup-feedback">
                  <p
                    className="field-hint"
                    id="model-lookup-status"
                    role="status"
                  >
                    {configLoading
                      ? "正在读取账户配置…"
                      : missingLookupInput ||
                        modelLookup?.error ||
                        (availableModels
                          ? availableModels.length
                            ? `${availableModels.length} 个可选模型${model && !selectedModel ? "，原模型未出现在列表中，请重新选择" : ""}。`
                            : "此连接没有返回可用于生成文本的模型。"
                          : "正在读取可用模型…")}
                  </p>
                  {modelLookup && !availableModels?.length && (
                    <button
                      className="model-lookup-retry"
                      type="button"
                      onClick={refreshModelLookup}
                    >
                      重新读取
                    </button>
                  )}
                </div>
              </div>
              <p className="field-hint">
                参考图模式需要模型支持图像理解。密钥由服务器加密保存，不会写入浏览器草稿。
              </p>
            </fieldset>
            {configError && (
              <p className="error-banner" role="alert">
                {configError}
              </p>
            )}
            <button
              className="generate-button"
              type="submit"
              disabled={Boolean(saving) || !selectedModel}
            >
              {saving === "save" ? "正在保存…" : "保存并使用"}
            </button>
          </form>
        )}
      </dialog>
    </div>
  );
}
