# FRAME 协作分工

Codex 与 Claude 之间没有直接通信渠道，分工和交接都写在这里。分支、合并与验证规则见 `AGENTS.md`；本文件只记录“谁负责哪些文件”和“当前在做什么”。

分工由项目负责人在 2026-11-28 确认。

## 文件归属

按文件划分，避免两边同时修改 `app/Studio.tsx` 和 `app/globals.css` 这两个大文件。

| 负责方 | 分支 | 文件范围 |
|---|---|---|
| Claude | `claude-code` | `app/api/**`、`app/api-security.ts`、`app/remote-image.ts`、`db/**`、`drizzle/**`、`worker/**`、`tests/` 中除 `rendered-html.test.mjs` 以外的测试 |
| Codex | `codex-code` | `app/Studio.tsx`、`app/VideoStudio.tsx`、`app/PoseRig.tsx`、ComfyUI 组件、`app/globals.css` 及其他样式、`app/i18n.ts`、`public/**`，以及 Sites 发布 |

需要改对方范围内的文件时，先在下面的“交接事项”里写明，由对方来改，或等对方确认。

## 共用文件的约定

- `tests/rendered-html.test.mjs`：这些测试用正则匹配源码文本，前后端都有断言。各自只改与自己任务直接相关的断言，不重排、不整体改写。
- `package.json`、`README.md`、`AGENTS.md`：改动保持最小，并在提交说明里写清楚。
- 新增的会真正执行代码的测试放在独立文件里（`tests/*.test.mjs` 会被自动运行），不要追加到 `rendered-html.test.mjs`。

## 测试方式

- `npm test`：生产构建 + 全部 `tests/*.test.mjs`。合并前必须通过。
- `npm run test:unit`：只跑测试，不构建，适合开发中反复运行。
- `tests/helpers/frame-modules.mjs` 让测试可以直接导入 TypeScript 源码，并把 `cloudflare:workers` 替换成可注入假 D1 的桩。需要 Node.js 22.15 或更新版本。

## Claude 第一批（后端与测试）

- [x] 图片生成：Runway 与 FLUX 的结果地址、FLUX 的轮询地址都带签名查询参数，原先的安全检查会拒绝它们，导致任务在服务商成功、在 FRAME 报错。下载逻辑移到 `app/remote-image.ts`，允许查询参数，主机检查不变。
- [x] 限流表清理：原先按用户 ID 的哈希决定是否清理，同一用户结果恒定，大多数用户永远不触发。改为按请求随机抽样；ComfyUI 代理的限流同样加上清理。
- [x] ComfyUI 代理同源检查：`worker/comfy-origin.ts`。写操作和 WebSocket 握手必须同源；读操作允许用户直接打开地址。
- [x] 真正执行代码的单元测试：`tests/api-security.test.mjs`、`tests/narrative-compaction.test.mjs`。

## 交接事项

给 Codex：

- **需要在预览环境验证 ComfyUI 代理**：同源检查依赖浏览器发送的 `Origin` / `Sec-Fetch-Site`，并假设 Worker 收到的 `request.url` 就是用户看到的站点地址。本地只做了单元测试，没有在 Sites 平台上实测。发布前请打开 ComfyUI 工作区，确认节点列表能加载、能提交工作流、进度 WebSocket 能连上；若出现 `COMFY_CROSS_SITE_BLOCKED`，请记录请求头后告知。
- **Runway / FLUX 出图需要真实账号验证**：修复依据是服务商返回地址的格式，没有用真实密钥跑过。
- **`package.json` 的 `engines.node` 从 22.13 提到 22.15**，测试脚本改为 `node --experimental-strip-types --test "tests/*.test.mjs"`。

前端范围内已发现、留给 Codex 判断的问题：

- `app/Studio.tsx` 中没有任何入口切换到 `pose` 工作区，`PoseRig.tsx`、姿势预设和相关翻译目前无法到达。
- “删除配置”只调用 `/api/*-config` 的 DELETE，`model_service_connections` 里的加密密钥和已保存连接仍然保留。后端若需要新增接口，请在这里提出。
- 切换语言会重新读取视频配置，清空视频设置表单里未保存的修改（`Studio.tsx` 中视频配置的恢复 effect 依赖了 `locale`）。
- `VideoStudio.tsx` 允许两张 8MB 的帧图且不压缩，而服务端总上限是 20MB 的 base64，合法上传会收到 413。
- 接口报错目前全部是写死的中文。建议第二批改为“错误码 + 前端翻译”，由后端先给出错误码表。
