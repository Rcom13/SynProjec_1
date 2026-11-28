# FRAME AI Creative Studio

FRAME is a signed-in creative workspace for turning a core idea into a story, shot list, ComfyUI workflow, image, and video.

## Workspaces

- **01 Story** — intent alignment, narrative spine, storyboard, and model-ready video prompts.
- **02 Comfy** — embedded official ComfyUI frontend connected to a user-configured execution backend.
- **03 Render** — text-to-image, image-to-image, and multi-reference image generation.
- **04 Video** — text, image, and first/last-frame video generation.

## Current product boundary

- FRAME sign-in identifies the user and owns saved model-service connections.
- Provider secrets are encrypted before D1 storage and are not returned to the browser.
- ComfyUI is embedded for a continuous workflow, but computation still requires a real Comfy backend configured once in FRAME.
- Project, asset, and generation-history persistence are intentionally deferred; do not market the current build as a durable production archive.

## Security model

- Mutating APIs require an authenticated user, same-origin request validation, request-size validation, maintenance checks, and user-scoped rate limits.
- Remote provider and Comfy endpoints must use public HTTPS addresses.
- Comfy proxy requests are authenticated by the FRAME account, bounded, rate-limited, stripped of browser identity headers, and blocked during maintenance for non-owners.
- Production secrets belong in Sites runtime configuration. Never commit `.env`, provider keys, or the encryption secret.

Required runtime configuration is documented in `.env.example`.

## Development

```bash
npm install
npm run lint
npm test
```

`npm test` performs a production build and runs every `tests/*.test.mjs` file; `npm run test:unit` runs the tests without the build. Use `npm run db:generate` only after an intentional D1 schema change.

## Module 01 quality contract

The shared `skills/frame-narrative-first` contract requires every result to identify the subject, goal, obstacle, decisive action, and outcome before writing shots. The API then performs a local compression and narrative-density audit without a second model call.

## 共享开发

- 共享工作区：`C:\Users\WK\Desktop\Project`
- GitHub：<https://github.com/Rcom13/SynProjec_1>
- 线上 FRAME：<https://story-forge-cn.rjins.chatgpt.site>
- 环境要求：Node.js 22.15 或更新版本（单元测试直接导入 TypeScript 源码；CI 使用 Node 24），以及 npm。首次运行使用 `npm ci`，开发使用 `npm run dev`，验证使用 `npm test`。
- `.env.example` 只包含变量名；实际密钥与运行环境配置保留在本地或 Sites 中。数据库结构与迁移位于 `db/` 和 `drizzle/`。
- 两位协作者开始修改前先阅读 `AGENTS.md`，并检查已有改动。

源码来源及迁移范围见 [仓库迁移记录](docs/repository-migration.md)。

## 分支与合并规则

- Codex：`codex-code`；Claude：`claude-code`。分别在各自的分支与工作目录开发。
- `main` 保留完整、经过测试的版本，禁止直接推送。
- 完成全部任务后提交面向 `main` 的 Pull Request；通过 `FRAME validation`（`npm ci` + `npm test`）且与最新 `main` 同步后，才能合并。
