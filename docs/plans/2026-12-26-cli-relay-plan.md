# `cli-relay` 实施与持续优化计划

## 阶段 1：项目脚手架与依赖安装
- 初始化 `package.json`（ESM、Node >= 22、`bin: { "cli-relay": "./dist/cli.js" }`）、`tsconfig.json`（`strict: true`）、`.gitignore`、`LICENSE`（MIT）。
- 安装运行时依赖 `@lydell/node-pty`（官方预编译 N-API，零编译伤害）与 `zod`，开发依赖 `typescript`、`@types/node`。
- 验证 `node -e "import('@lydell/node-pty')"` 在本机 Node 24（ABI 137）零报错加载。

## 阶段 2：基础层实现（类型、清洗脱敏、配置、适配器）
- 实现 `src/types.ts`、`src/sanitize.ts`、`src/config.ts`、`src/adapters.ts`。
- 完整内置 7 大主流 CLI：`codex`、`agy`、`claude`、`gemini`、`opencode`、`aider`、`copilot`，加上 `~/.cli-relay/adapters.json` 声明式扩展。
- 正确处理 Windows `.cmd` / npm `.js` 直启与可执行文件探测。

## 阶段 3：额度守卫、完整快照与交接单引擎
- 实现 `src/quota.ts`：
  - 真实 `agy usage --json` 解析器；
  - 真实 `codex` 本地非凭据 rollout JSONL `rate_limits` 解析器；
  - 通用 `command-json` / `command-regex` / `pty-output-regex` 探针；
  - 精准 429/耗尽分类器（与普通报错/用户取消严格隔离）；
  - 非阻塞后台轮询器 `QuotaPoller`。
- 实现 `src/snapshot.ts`：Git（staged + unstaged + untracked）与非 Git 目录双支持，0 Token 完整采集，绝不污染项目仓库。
- 实现 `src/handoff.ts`：完整交接单落盘 `~/.cli-relay/sessions/`、会话管理与续接、智能交接引导（突破 Windows 8191 字符限制）。

## 阶段 4：透明 ConPTY 外壳、选人菜单、通知、快捷方式与主引擎
- 实现 `src/notify.ts`（非阻塞桌面通知 + 终端 OSC 9）。
- 实现 `src/pty-host.ts`（`@lydell/node-pty` 透明透传、窗口缩放、热键 `Ctrl+]` 安全交接、实时限流横幅检测、无 TTY 环境管道降级、子进程树干净清理）。
- 实现 `src/selector.ts`（美观、清晰、可单测的交互式 CLI 菜单）。
- 实现 `src/shortcuts.ts`（无损新建 `<Name> (Relay).lnk`，绝不覆盖原版快捷方式，支持一键清理）。
- 实现 `src/engine.ts` 与 `src/cli.ts`。

## 阶段 5：全面自动化测试与真实 ConPTY 验证
- 编写 7 组自动化测试：
  1. `test/sanitize.test.js`
  2. `test/adapters.test.js`
  3. `test/quota.test.js`
  4. `test/snapshot-handoff.test.js`
  5. `test/pty-engine.test.js`（真实 `@lydell/node-pty` ConPTY + 模拟假 CLI 端到端全场景！）
  6. `test/shortcuts.test.js`（隔离临时目录生成与校验真实 `.lnk`！）
  7. `test/cli.test.js`
- 运行本机 0 Token `cli-relay doctor` 验证真实 `codex`、`agy` 探测与真实 `agy usage --json` 读数及 ConPTY 自检。

## 阶段 6：多轮深度审计、压力边界修复与文档打磨
- 逐文件代码安全与边界审计（Windows 路径/中文路径/空格路径、大 diff 内存控制、ANSI 控制符残留、子进程残留/僵尸进程防泄漏、并发探针防重叠、错误提示友好度、交互式菜单非法输入容错、跨平台兼容性）。
- 修复审计发现的每一项缺陷并补充回归测试，直到连续全绿且无已知工程短板。
- 编写清晰易懂的中文 `README.md`、示例配置与 `docs/AUDIT-AND-OPTIMIZATION-REPORT.md`。
