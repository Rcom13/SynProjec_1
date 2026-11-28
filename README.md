# FRAME · 视频提示词工作台

把文字创意、单张参考图或多张参考图，整理为可编辑、可复制的视频提示词。用户可以将结果粘贴到 RunningHub、ComfyUI 等视频工具的提示词节点中。

## 当前产品范围

- 文生文、单图生文、多图生文（2–6 张，每张可指定职责和补充说明）。
- 1–30 秒整数时长、横竖及方形画幅、视觉风格、四种输出语言、自定义目标视频模型。
- 完整提示词编辑、逐镜查看和复制、Markdown 下载、浏览器文字草稿。
- ChatGPT 登录及服务器加密保存的语言模型连接。参考图需要模型支持视觉理解。

网站输出文字提示词；实际生成视频、上传参考图及模型时长设置在目标工具中完成。旧画布、图像生成、视频生成和姿态编辑的前端与静态资源已移除。原后端废弃接口的清理与测试迁移由 Claude 后续处理，见 [交接说明](docs/prompt-workbench-handoff.md)。

## 开发

使用 Node.js 22.15 或更新版本及 npm（单元测试直接导入 TypeScript 源码；CI 使用 Node 24）。

```sh
npm ci
npm run dev
npm run build
npm test
```

`npm test` 包括构建和现有测试。旧 rendered-html 测试包含旧产品断言；本次前端重设计未修改 Claude 负责的测试，PR 在测试迁移前保持草稿，禁止合并到 main。配置变量见 `.env.example`，密钥不写入 Git 或浏览器草稿。

## 协作

- Codex：前端，工作区 `C:\Users\WK\Desktop\Project`，分支 `codex-code`。
- Claude：后端和测试，工作区 `C:\Users\WK\Desktop\Project-claude`，分支 `claude-code`。
- 仓库：<https://github.com/Rcom13/SynProjec_1>。
- main 只接受完整、验证通过且与最新 main 同步的 PR；不允许直接推送或绕过检查。
- 本次交付为待审查 PR，不部署 Sites。线上项目身份及源代码来源见 [迁移记录](docs/repository-migration.md)。
