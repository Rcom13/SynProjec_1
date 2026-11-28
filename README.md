# FRAME · 视频提示词工作台

把文字创意、单张参考图或多张参考图，整理为可编辑、可复制的视频提示词。用户可以将结果粘贴到 RunningHub、ComfyUI 等视频工具的提示词节点中。

## 当前产品范围

- 文生文、单图生文、多图生文（2–6 张，每张可指定职责和补充说明）。
- 1–30 秒整数时长、横竖及方形画幅、视觉风格、镜头风格（跟随创意、静观固定、纪实手持、流畅跟拍）、四种输出语言、自定义目标视频模型。
- 每次生成先给出全片影像方案（视角、焦段、支撑方式、光源），各镜头默认固定机位，运动需有理由。
- 完整提示词编辑、逐镜查看和复制、Markdown 下载、浏览器文字草稿。
- ChatGPT 登录及服务器加密保存的语言模型连接。参考图需要模型支持视觉理解。

网站输出文字提示词；实际生成视频、上传参考图及模型时长设置在目标工具中完成。旧画布、图像生成、视频生成和姿态编辑的前端、静态资源和后端接口均已移除；后端只保留 `/api/generate`（视频提示词）与 `/api/model-config`（模型连接）。这些功能在数据库里留下的表和数据原样保留，没有删除。背景见 [交接说明](docs/prompt-workbench-handoff.md)，当前分工与待办见 [协作分工](docs/collaboration.md)。

## 开发

使用 Node.js 22.15 或更新版本及 npm（单元测试直接导入 TypeScript 源码；CI 使用 Node 24）。

```sh
npm ci
npm run dev
npm run build
npm test
```

`npm test` 依次执行类型检查、生产构建和 `tests/*.test.mjs` 全部测试；`npm run test:unit` 只跑测试，`npm run typecheck` 只做类型检查。测试直接执行真实的接口和页面代码：用 Node 内置 SQLite 跑 `drizzle/` 里的迁移，模拟的只有平台登录头和模型服务商的响应。配置变量见 `.env.example`，密钥不写入 Git 或浏览器草稿。

## 协作

- Codex：前端，工作区 `C:\Users\WK\Desktop\Project`，分支 `codex-code`。
- Claude：后端和测试，工作区 `C:\Users\WK\Desktop\Project-claude`，分支 `claude-code`。
- 仓库：<https://github.com/Rcom13/SynProjec_1>。
- main 只接受完整、验证通过且与最新 main 同步的 PR；不允许直接推送或绕过检查。
- 本次交付为待审查 PR，不部署 Sites。线上项目身份及源代码来源见 [迁移记录](docs/repository-migration.md)。
