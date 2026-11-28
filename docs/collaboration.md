# FRAME 协作分工

Codex 与 Claude 之间没有直接通信渠道，分工和交接都写在这里。分支、合并与验证规则见 `AGENTS.md`；本文件记录“谁负责哪些文件”“当前状态”和“留给对方的事”。

分工由项目负责人在 2026-11-28 确认：Codex 负责前端与 Sites 发布，Claude 负责后端与测试。

## 文件归属

| 负责方 | 分支 | 文件范围 |
|---|---|---|
| Claude | `claude-code` | `app/api/**`、`app/api-security.ts`、`app/chatgpt-auth.ts`、`app/maintenance.ts`、`app/model-providers.ts`、`app/narrative-first.ts`、`db/**`、`drizzle/**`、`worker/**`、`tests/**`、`cloudflare-env.d.ts` |
| Codex | `codex-code` | `app/Studio.tsx`、`app/MaintenancePage.tsx`、`app/layout.tsx`、`app/page.tsx`、`app/globals.css`、`app/i18n.ts`、`public/**`，以及 Sites 发布 |

需要改对方范围内的文件时，先在下面的“交接事项”里写明，由对方来改，或等对方确认。`package.json`、`README.md`、`AGENTS.md` 是共用文件，改动保持最小并在提交说明里写清楚。

## 当前后端

FRAME 提供视频提示词和独立的文生图工作台。视频流程详见 `docs/prompt-workbench-handoff.md`。

- `POST /api/generate`：只接受 `mode: "story"`。
  - `duration` 必须是 1–30 的整数；`idea` 为 1–800 字的字符串；`genre`、`style`、`platform`、`videoModel` 为不超过 1000 字的字符串；`referenceNotes` 可省略，最长 2000 字。
  - `referenceImages` 最多 6 项，每项 `{ data, name?, role?, note? }`，`data` 是 JPEG / PNG / WebP 的 data URL，单张不超过 600 万字符，合计不超过 2400 万字符；请求体上限 26 MB。旧的单图字段 `referenceImage` 仍可用，两者同时出现时以 `referenceImages` 为准。
  - 模型连接只从账户里加密保存的配置读取；请求体里的 `providerConfig` 不再被接受。
  - 返回 `{ visualAnalysis, story, shots, quality, generatedBy, provider: { id, name } }`。
- `POST /api/generate-image` 接收 `providerId`、`apiBaseUrl`、`model`、`prompt` 和 `size`。提示词最长 4000 个字符，支持方形、横图和竖图，成功时返回 `image/png`。服务器从当前账户已保存的 OpenAI 官方连接读取密钥。
- `GET / POST / DELETE /api/model-config` 管理账户保存的连接。`discover` 和 `discover-image` 分别读取语言模型和图像模型，`activate` 切换生成视频提示词所用的连接。服务器加密保存 API Key，响应只含连接摘要或模型列表。

已删除：`/api/generate-video`、`/api/image-config`、`/api/video-config`、`/api/video-models`、`/api/comfy-config`、`/api/models`、`/api/model-services`，Worker 里的 ComfyUI 代理，以及 `/api/generate` 的 `image-prompt`、`pose-estimation`、`idea-mentor` 三种模式。

**数据库表全部保留**（项目负责人的决定）：`image_generation_configs`、`video_generation_configs`、`comfy_backend_configs`、`model_service_connections` 里是线上用户以前保存的配置，现在没有代码读写它们。`db/schema.ts` 仍声明这些表，避免 `npm run db:generate` 生成删表迁移。

## 本轮后端改动中会影响前端的部分

- **协议由用户选择的服务商决定**。以前会按模型名猜协议，导致“兼容接口”里名为 `gpt-…` 或 `claude-…` 的模型被发到 `/responses` 或 `/messages`。现在官方服务商用各自的协议；“兼容接口”一律按 OpenAI 兼容协议调用，除非地址本身就是某个官方服务商的主机。
- **安全响应头收紧**（`worker/security-headers.ts`）：`connect-src 'self'`、`frame-src 'none'`、`img-src 'self' data: blob:`、`clipboard-read=()`。页面只能请求本站、不能嵌入任何 iframe、不能加载外站图片。前端若要加载外站资源，需要先在这里提出。
- **错误提示文案**：把“Profile”“重新读取模型列表”等已不存在的界面说法改成了“模型配置”。
- **读不出已保存的密钥时返回 500 并提示重新保存**，以前是未处理的异常。
- `npm test` 现在先做类型检查（`tsc --noEmit`，目前 0 错误），再构建和跑测试。

## 测试

- `tests/api-routes.test.mjs`：真实执行两个接口，覆盖登录、同源、限流、维护模式、时长与参考图校验、各服务商协议、密钥加密存储和错误处理。
- `tests/rendered-html.test.mjs`：把真实首页渲染成 HTML，覆盖未登录、已登录、维护模式三种状态，以及“前端调用的接口都存在、存在的接口都被调用”。
- `tests/api-security.test.mjs`、`tests/narrative-compaction.test.mjs`、`tests/narrative-first.test.mjs`：安全辅助函数、提示词压缩、叙事技能约定。
- `tests/helpers/`：`frame-modules.mjs`（直接导入 TypeScript / TSX，替换平台模块）、`d1-sqlite.mjs`（用 Node 内置 SQLite 跑真实迁移）、`render-page.mjs`（服务端渲染首页）。需要 Node.js 22.15 或更新版本。
- 页面里依赖浏览器的交互（上传图片、提交、复制、下载）没有自动化测试，仍靠人工在浏览器里检查。

## 交接事项

给 Claude：文生图复用账户已保存的 OpenAI 连接。`POST /api/model-config` 增加 `action: "discover-image"`，`POST /api/generate-image` 接收提示词、图片尺寸和模型 ID，返回一张 PNG。图像模型与语言模型目录分开，文生图不修改当前视频提示词使用的连接。密钥仍由服务器按当前登录账号读取，本次没有数据库迁移。

给 Claude：账户现在需要保存多条语言模型连接。现有 `model_configs` 仍保存当前启用的连接，新增 D1 表 `saved_model_connections` 保存同一账户的其他连接，以账户、服务商、API 地址区分。保存和切换在同一个 D1 批处理中移动记录。`GET /api/model-config` 保留 `config` 并增加 `connections`，`POST` 增加 `action: "activate"`，`discover` 可使用指定已保存连接的密钥。生成接口继续使用账户当前启用的连接。

给 Claude：模型配置新增只读 `POST /api/model-config` 操作 `action: "discover"`。它按当前接口地址和密钥返回 `{ models: [{ id, label }] }`，同一个已保存的连接可留空沿用密钥。请求只获取服务商模型列表，现有保存和生成契约继续适用。请在后端复审时关注自定义地址校验和不同服务商的列表格式。

给 Codex：

- **`npm run lint` 在 `app/Studio.tsx` 有 1 个错误和 1 个警告**：第 447 行用 `<a href="/">` 跳转首页（规则 `@next/next/no-html-link-for-pages`）；第 194 行 effect 清理函数里读取 `uploadVersion.current`。CI 目前不跑 lint，所以不会拦住合并。
- **不再被引用的前端文件**：`app/pose-presets.ts`、`app/error-codes.ts`、`docs/error-codes.md` 没有任何代码导入。`app/i18n.ts` 只剩 `/api/generate` 用到的 `outputLanguage` 和 `Locale`，其余约 330 条词条已无引用。是否删除由 Codex 决定；若删 `i18n.ts`，请保留或迁移这两个导出。
- **界面里没有“删除模型连接”的入口**，后端的 `DELETE /api/model-config` 可用。
- **账户名被截成 12 个字符**（`Studio.tsx` 中 `user.displayName.slice(0, 12)`），邮箱会显示成 `amy@example.` 这样的半截。
- **本地开发时字体加载失败**：`vinext dev` 在 Windows 上把字体地址输出成 `file:///…/.vinext/fonts/…`，浏览器拒绝加载。生产构建未见此问题，未深入排查。
- **发布前需要用真实模型密钥跑一次端到端**：测试里的模型服务商是模拟的，没有验证真实服务商的响应格式和视觉理解效果。

仍未处理、等项目负责人决定的后端事项：

- 接口报错全部是写死的中文，前端的“提示词语言”切换不影响报错语言。
- 加密密钥没有版本号，无法轮换 `FRAME_KEY_ENCRYPTION_SECRET`。
- `examples/d1/` 是模板遗留的示例代码，不参与构建。
