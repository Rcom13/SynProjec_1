# FRAME 协作分工

Codex 与 Claude 之间没有直接通信渠道，分工和交接都写在这里。分支、合并与验证规则见 `AGENTS.md`；本文件记录“谁负责哪些文件”“当前状态”和“留给对方的事”。

分工由项目负责人在 2026-11-28 确认：Codex 负责前端与 Sites 发布，Claude 负责后端与测试。网站上线后，项目负责人在同一天追加要求：**Claude 也负责前端的优化和完善**。因此前端文件现在两边都可能改动，动手前先看对方分支的最新提交和本文件，避免同时改同一个文件。

## 文件归属

| 负责方 | 分支 | 文件范围 |
|---|---|---|
| Claude | `claude-code` | `app/api/**`、`app/api-security.ts`、`app/chatgpt-auth.ts`、`app/maintenance.ts`、`app/model-providers.ts`、`app/narrative-first.ts`、`app/camera-language.ts`、`db/**`、`drizzle/**`、`worker/**`、`tests/**`、`cloudflare-env.d.ts` |
| Codex | `codex-code` | `app/Studio.tsx`、`app/MaintenancePage.tsx`、`app/layout.tsx`、`app/page.tsx`、`app/globals.css`、`app/i18n.ts`、`public/**`，以及 Sites 发布 |

需要改对方范围内的文件时，先在下面的“交接事项”里写明，由对方来改，或等对方确认。`package.json`、`README.md`、`AGENTS.md` 是共用文件，改动保持最小并在提交说明里写清楚。

## 当前后端

FRAME 提供视频提示词和独立的文生图工作台。视频流程详见 `docs/prompt-workbench-handoff.md`。

- `POST /api/generate`：只接受 `mode: "story"`。
  - `duration` 必须是 1–30 的整数；`idea` 为 1–800 字的字符串；`genre`、`style`、`platform`、`videoModel` 为不超过 1000 字的字符串；`referenceNotes` 可省略，最长 2000 字。
  - `referenceImages` 最多 6 项，每项 `{ data, name?, role?, note? }`，`data` 是 JPEG / PNG / WebP 的 data URL，单张不超过 600 万字符，合计不超过 2400 万字符；请求体上限 26 MB。旧的单图字段 `referenceImage` 仍可用，两者同时出现时以 `referenceImages` 为准。
  - `cameraStyle` 可省略，取值为 `auto`（默认）、`still`、`handheld`、`tracking`，定义在 `app/camera-language.ts` 的 `CAMERA_STYLES`；其他值返回 400。
  - 模型连接只从账户里加密保存的配置读取；请求体里的 `providerConfig` 不再被接受。
  - 返回 `{ visualAnalysis, story, shots, quality, generatedBy, provider: { id, name } }`。`story.direction` 是全片影像方案，页面会显示它并写进完整提示词的开头。
- `POST /api/generate-image` 接收 `providerId`、`apiBaseUrl`、`model`、`prompt`、`size`、`mode` 和 `referenceImages`。图生图使用按编号引用的附件。当前支持 OpenAI 和 Grok 官方 API，成功时按实际图片格式返回文件。服务器从账户已保存的供应商连接读取密钥。
- `GET / POST / DELETE /api/model-config` 管理账户保存的连接。`discover` 和 `discover-image` 分别读取语言模型和图像模型，`activate` 切换生成视频提示词所用的连接。服务器加密保存 API Key，响应只含连接摘要或模型列表。

已删除：`/api/generate-video`、`/api/image-config`、`/api/video-config`、`/api/video-models`、`/api/comfy-config`、`/api/models`、`/api/model-services`，Worker 里的 ComfyUI 代理，以及 `/api/generate` 的 `image-prompt`、`pose-estimation`、`idea-mentor` 三种模式。

**数据库表全部保留**（项目负责人的决定）：`image_generation_configs`、`video_generation_configs`、`comfy_backend_configs`、`model_service_connections` 里是线上用户以前保存的配置，现在没有代码读写它们。`db/schema.ts` 仍声明这些表，避免 `npm run db:generate` 生成删表迁移。

## 镜头语言（2026-11-28）

项目负责人反馈生成的视频“AI 感太重、运镜没有意义”。原因在提示词链路：规则要求每个镜头都带一次运镜，运镜的唯一理由是“看清动作”，光线和质感被当成装饰压制，运镜文字还被截到 54 个字。本次改动：

- **规则集中在 `app/camera-language.ts`**，由 `/api/generate` 加进系统提示词：固定机位是默认，运动必须有理由并写清触发、路径、速度和落点；每镜写明景别、机位、焦段和支撑方式；光必须有来源；镜头数量是上限而不是指标；每条 prompt 能单独提交。
- **先定全片影像方案**：模型在 `story.direction` 里写视角、焦段、支撑方式、主光和色彩，各镜遵守它。
- **新增“镜头风格”选项**（跟随创意、静观固定、纪实手持、流畅跟拍），随草稿保存在浏览器。
- **字数放宽**：`camera` 170 字（英文 420 字符），`prompt` 340 字（英文 900 字符），`direction` 260 字（英文 620 字符）。
- **目标模型按名称族匹配**：填“Seedance”“可灵”“Wan 2.2”都能命中对应的表达规则，新增 Wan；输入框提供候选名称。
- **导演要求不再由浏览器发送**：前端以前把一段导演说明放在 `referenceNotes` 里，它在提示词中被标成“用户对参考图的补充”。现在这些要求都在服务器端，`referenceNotes` 字段保留给旧客户端。

尚未验证：以上只验证了发给模型的指令和返回后的处理，没有用真实语言模型和视频工具对比成片效果。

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
- `tests/prompt-output.test.mjs`：用户复制出去的完整提示词的格式。
- `tests/helpers/`：`frame-modules.mjs`（直接导入 TypeScript / TSX，替换平台模块）、`d1-sqlite.mjs`（用 Node 内置 SQLite 跑真实迁移）、`render-page.mjs`（服务端渲染首页）。需要 Node.js 22.15 或更新版本。
- 页面里依赖浏览器的交互（上传图片、提交、复制、下载）没有自动化测试，仍靠人工在浏览器里检查。

## 交接事项

给 Claude：视频分镜按总时长共享同一份时间线，30 秒为 6 镜。提议更新 `POST /api/generate`，保留现有请求和响应字段，校验模型返回的镜头数量和独立画面，并用时间线统一镜头编号和时码。多图模式保留段落顺序及引用范围，较长时间段可在同一段内拆成几个镜头。

给 Claude：图像工作台跟随已启用的连接。`discover-image` 对 OpenAI 使用 `/models`，对 Grok 使用 xAI 的 `/image-generation-models`。`/api/generate-image` 增加 `mode` 与按 `number` 标识的图片引用。单图、多图使用各供应商的编辑接口，附件顺序与画面描述里的引用一致。结果按实际图片格式预览和下载。

给 Claude：多图生文新增可选 `referenceScope: "scenes"`，每张 `referenceImages` 通过 `number` 对应输入栏的 `@图片N`。每个有引用的段落单独提取所引用事物的可见特征，最终分镜生成只接收按段整理的文字。旧版全局图片契约仍适用于单图和既有客户端。镜头风格和全片影像方案继续沿用 PR #9 的规则。

给 Claude：账户现在需要保存多条语言模型连接。现有 `model_configs` 仍保存当前启用的连接，新增 D1 表 `saved_model_connections` 保存同一账户的其他连接，以账户、服务商、API 地址区分。保存和切换在同一个 D1 批处理中移动记录。`GET /api/model-config` 保留 `config` 并增加 `connections`，`POST` 增加 `action: "activate"`，`discover` 可使用指定已保存连接的密钥。生成接口继续使用账户当前启用的连接。

给 Claude：模型配置新增只读 `POST /api/model-config` 操作 `action: "discover"`。它按当前接口地址和密钥返回 `{ models: [{ id, label }] }`，同一个已保存的连接可留空沿用密钥。请求只获取服务商模型列表，现有保存和生成契约继续适用。请在后端复审时关注自定义地址校验和不同服务商的列表格式。

给 Codex：

- **Claude 在 `claude-code` 上改了前端文件**（2026-11-28，镜头语言）：`app/Studio.tsx`（新增镜头风格选项、影像方案展示、目标模型候选，不再发送 `referenceNotes`）、`app/prompt-output.ts`（删除 `directingBrief`，`formatPrompt` 增加影像方案）、`app/globals.css`（`.option-grid` 改为两列，新增 `.visual-plan`、`.camera-style-hint`）。合并进 `main` 后请先同步再继续改这些文件。发布到 Sites 仍由 Codex 负责。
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
