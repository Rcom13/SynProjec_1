# FRAME 仓库迁移记录

- 迁移日期：2026-11-28（Asia/Tokyo）
- GitHub 目标：`Rcom13/SynProjec_1`
- 来源：FRAME Sites 第 45 版
- 来源提交：`7078504e13fef5878580fa0f83addbd86cf50a13`
- 线上地址：<https://story-forge-cn.rjins.chatgpt.site>

本次导入当前完整网站源码快照，包括 `app/`、`worker/`、`db/`、`drizzle/`、`public/`、`build/`、测试、项目技能和锁文件。保留 Sites 项目标识与部署配置。原 Sites Git 历史保留在原仓库，本 GitHub 仓库从这份已发布源码快照开始协作。

未导入 `dev-server.log` 开发日志和与网站无关的 AWS 调查笔记 `数据共享.txt`。依赖目录、构建产物、运行数据库和密钥不属于源码导入范围。线上数据库、用户连接配置和 Sites 运行环境保持原位；本次迁移不改变线上产品。

导入后仅调整仓库协作说明、README 与忽略规则，应用代码和资源与来源提交一致。

## 迁移验证

- 依赖使用原始 `package-lock.json` 安装，未升级依赖。
- `npm run build`：通过。
- `node --test tests/rendered-html.test.mjs tests/narrative-first.test.mjs`：17 项通过，0 项失败。
- 667 个应用、资源和原有配置文件与来源逐字节一致；另有 README、AGENTS 和忽略规则的协作说明调整。
- 已检查导入文件的常见私钥、GitHub/OpenAI 令牌和 AWS 访问密钥格式，未发现命中。
- 安装时 npm 审计报告现有依赖存在 28 项漏洞告警（11 moderate、15 high、2 critical）；本次迁移未自动修改依赖。

添加 `.gitattributes` 统一 Git 文本行尾为 LF，便于 Windows 与云端环境协作；应用文件的 Git 内容与来源一致。
