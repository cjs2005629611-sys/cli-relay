# CLI-Relay 深度多轮审计、性能优化与验证报告

> **项目目录**：`cli-relay`（v1.0.0）
> **运行环境实测**：Windows (`win32`) · Node `v24.21.0` (N-API ABI 137) · `@lydell/node-pty@1.2.0-beta.19` · TypeScript `5.9.3`
> **自动化测试结果**：**26 / 26 全部通过**（`npm.cmd test`，0 失败，0 跳过，离线耗时 ~28s）

---

## 一、核心目标达成清单

| 用户诉求 | 实现状态 | 实测验证方式 |
|---|---|---|
| 双击桌面快捷方式直接用原生 CLI 交互界面，不必每次手敲 `relay run` | ✔ 已实现 | 独立 `(Relay)` `.lnk` 快捷方式调用 `cli-relay wrap <cli> --pause-on-exit`，真实 ConPTY 透传；测试中实测创建并反向读取 `.lnk` 属性（含中文+空格目录） |
| 适用于市面上主流 CLI 且任意方向互接 | ✔ 已实现 | 内置 7 大主流 CLI（`codex`、`agy`、`claude`、`gemini`、`opencode`、`aider`、`copilot`）+ `~/.cli-relay/adapters.json` 声明式接入任意新 CLI，支持 `positional`/`flag`/`stdin`/`file-flag` 4 种交付协议 |
| 启动前余量 ≤ 10% 主动询问并选 CLI | ✔ 已实现 | 快速冷启动只探起始 CLI；≤ 阈值时弹出全部候选 CLI 与实时状态供选择（`0` 继续 / 数字选切换 / `q` 退出） |
| 运行中降到 ≤ 10% 绝不中断当前任务 | ✔ 已实现 | `QuotaPoller` 后台非阻塞轮询 + PTY 实时被动捕获，仅触发 OSC 9 / Windows 桌面提醒，绝不暂停或强杀子进程；支持随时按 `Ctrl+]`（或 `Ctrl+\`）手动交接 |
| 撞 0% / 429 / 额度耗尽时 0 Token 完整打包并人工选人接力 | ✔ 已实现 | 完整保存 `prompt.md`、`diff-N.patch`、`step-N.clean.log`、`handoff-N.md` 到 `~/.cli-relay/sessions/`，弹出候选菜单确认后同目录无缝续跑 |
| 对电脑“零伤害”安全承诺 | ✔ 已验证 | 不改注册表、不装驱动、不提权 UAC、免 C++ 编译；不动原版快捷方式；零项目仓库污染；零凭据读取；自动脱敏 11 类密钥 |

---

## 二、三轮深度审计发现与修复记录

### 第 1 轮审计：稳定性、内存与核心体验加固

1. **修复 `@lydell/node-pty` Windows ConPTY 退出后进程悬挂（Critical）**
   - **根因**：`WindowsPtyAgent` 内部的 `_conoutSocketWorker._worker`、`_outSocket`/`_inSocket` 和 `_closeTimeout` 在 `onExit` 后仍保持引用，导致 `node dist/cli.js doctor` 退出前挂起。
   - **修复**：在 `src/pty-host.ts` 实现 `disposePtyCleanly()`，在退出时清理定时器、释放 worker 与销毁 socket。`doctor` 干净退出码 `0`。
2. **修复超长会话日志内存溢出风险 & 交互输入缺失（High）**
   - **根因**：全量日志原先仅保存在内存中，多小时会话会导致 RAM 增长；从桌面快捷方式直接启动时 `session.originalPrompt` 为空。
   - **修复**：在 `src/pty-host.ts` 新增磁盘流式写入（内存仅保留 512 KB 滑动尾窗）+ `createUserInputTracker()`（处理退格、过滤 ANSI 方向键、自动脱敏），在 `src/handoff.ts` 自动回填 `originalPrompt` 并输出 `## 1.5 用户本轮在交互终端中输入的指令记录`。
3. **修复 Git 中文文件名八进制转义问题（Medium）**
   - **修复**：`src/snapshot.ts` 中 `runGit()` 统一加 `-c core.quotepath=false`，中文路径/文件名以真实 UTF-8 原样写入 `diff.patch` 与 `handoff-N.md`。
4. **降低误判率（High）**
   - **修复**：收紧 `COMMON_EXHAUSTION_PATTERNS` 与 `exitCode === 0` 末 20 行窗口检查，避免代码讨论中顺口提到 `"rate limit"` 被误判为耗尽；扩展 Codex rollout JSONL 字段兼容（`remaining_percent`、`percent_used`、`msg.rate_limits`、`info.rate_limits`）。
5. **优化桌面快捷方式启动速度与防闪退（Medium）**
   - **修复**：`src/engine.ts` 启动前仅探测起始 CLI（健康时直接启动，不扫其他 CLI）；`src/shortcuts.ts` 与 `src/cli.ts` 新增 `--pause-on-exit`，出错或暂停时等待按回车再关闭窗口。

---

### 第 2 轮审计：五维代码审查与真实本机 CLI 深度适配

6. **发现并修复真实 Windows `claude.cmd` 包装原生 `claude.exe` 及 Node 24 `spawn EINVAL` 隐患（Critical）**
   - **实测发现**：在本机执行 `where.exe claude` 并读取 `claude.cmd` 后发现，新版 `@anthropic-ai/claude-code` 的 `.cmd` 垫片指向 `node_modules\@anthropic-ai\claude-code\bin\claude.exe` 而非 `cli.js`；Node 22+/24 直接 `spawn(*.cmd)`（无 shell）会触发 `EINVAL`（CVE-2024-27980）。
   - **修复**：在 `src/adapters.ts` 实现 `unwrapWindowsCmdShim()`，自动解包任何 npm `.cmd` 垫片（无论是原生 `.exe` 还是 Node `.js`/`.mjs`/`.cjs`）直调目标程序；同时在 `src/pty-host.ts` 与 `src/quota.ts` 为非 npm 普通 `.bat`/`.cmd` 增加 `ComSpec /d /c` 兜底。
   - **实测验证**：`doctor --json` 实测本机 `claude` 已精确解析到 `...\@anthropic-ai\claude-code\bin\claude.exe`。
7. **校验真实 `claude --help` 并升级 Claude 无头交接为 `stdin` 全量投递（High）**
   - **实测发现**：本机 `claude --help` 表明 `-p/--print` 为布尔开关且支持管道 `stdin`。
   - **修复**：将 `claude.headless` 改为 `baseArgs: ["-p"], delivery: "stdin"`，彻底绕开 Windows 8191 字符命令行上限，100% 无损投递完整交接单。
8. **发现并修复 `src/sanitize.ts` 正则灾难性回溯（ReDoS，Critical）**
   - **实测发现**：600 KB 连续单行压测触发了 URL 基础认证脱敏正则 `([a-zA-Z][a-zA-Z0-9+.-]*://...)` 的 $O(N^2)$ 回溯，导致进程假死超过 120 秒。
   - **修复**：为 scheme 锚定词边界并限定长度 `\b[a-zA-Z][a-zA-Z0-9+.-]{1,15}://`，同时有界化 OSC/DCS/私钥块匹配，并新增 1 MB 连续单行性能回归测试。
   - **实测结果**：1 MB 连续单行清洗脱敏耗时从 **> 120,000 ms** 降至 **~7 ms**（提速 > 17,000 倍）。
9. **发现并修复 `handoff.ts` 交互输入与原始提示词的密钥脱敏缺口 + 临时流日志残留（High）**
   - **修复**：`createSession()` 与 `writeHandoffBundle()` 对 `originalPrompt`、`userInputLines`、`exhaustionReason` 全链路脱敏，并新增 AWS Key (`AKIA...`)、GitHub Fine-Grained PAT (`github_pat_...`)、JWT (`eyJ...`) 脱敏规则；`step-N.raw.log` 落盘后自动清理临时 `step-N.stream.log`，消除双份冗余日志。
10. **修复多项边界缺陷与易用性增强（Medium）**
    - `src/snapshot.ts`：`git status --short -uall` 避免未跟踪子目录与 `git ls-files` 重复计数。
    - `src/adapters.ts`：收紧 Codex `"try again at"` 为 `"try again at\\s+\\d{1,2}:\\d{2}"`，避免普通连接重试日志误触发。
    - `src/cli.ts`：使用 `realpathSync` + `pathToFileURL` 修复全局软链/跨平台入口判断；修复 `watch` 按 `Ctrl+C` 等待休眠才退出的问题；新增 `init`、`sessions show [id]`、`--version`；`--pause-on-exit` 覆盖顶层异常退出。
    - `src/config.ts`：配置文件 JSON 语法错误或字段越界时输出带精确路径的中文提示。
    - `src/pty-host.ts`：补充父进程 `SIGTERM` 转发清理，防止孤儿进程。
    - `src/engine.ts`：快速冷启动结果写入 `quota-cache.json` 实现 TTL 内 0 探测秒开；TUI 撞限流后按热键切换时正确标记当前 CLI 为已耗尽。

---

### 第 3 轮审计：真实 0 Token 实机验证、超时调优与隐私清查

11. **真实连续探测发现并修复 `agy usage --json` 6s 超时抖动（High）**
    - **实测发现**：连续执行 `doctor`、`doctor --json`、`watch --once` 时，6 秒超时在网络波动下偶发 `probe_error`。
    - **修复**：将 `agy-json` 默认 `timeoutMs` 调整为 `12000` ms，且 `engine.ts` 在更新缓存时不以瞬时 `probe_error` 覆盖既有有效 `known` 读数；`doctor --json` 增加 `quotaError` 字段便于排障。
    - **复测结果**：连续 3 次真实 0 Token 命令（`doctor`、`doctor --json`、`watch --once`）全部稳定返回实测余量（`~88.6% - 88.9%`，重置时间 `2026-12-25T22:05:11Z`）。
12. **Windows 单行引导参数防截断 & 仓库零隐私检查（Medium）**
    - **修复**：`buildContinuationPayload()` 生成的 argv 引导提示词去除内嵌换行符，杜绝 Windows `CreateProcessW` 命令行换行截断；清除 `README.md` 与测试中的个人路径，扫描全仓确认 `CLEAN_ZERO_PERSONAL_PATHS`；`npm.cmd pack --dry-run` 验证发布包仅含 31 个干净文件（47.7 kB）。

---

## 三、最终验证证据摘要

- **TypeScript 构建**：`tsc` 0 错误退出（`exit 0`）。
- **自动化测试（26/26 全部通过）**：
  - `test/adapters.test.js`（4 项）：7 大内置 CLI 协议校验、自定义 `adapters.json` 覆盖与扩展、Windows `.cmd` shim 自动解包原生 `.exe` / Node `.js`、损坏配置友好中文报错。
  - `test/cli.test.js`（1 项）：`--help`、`--version`、`init`、`config`、`sessions list/show/clean`、`watch --once`、`shortcut create/remove`、`doctor --json` 全子命令链路。
  - `test/pty-engine.test.js`（8 项）：真实 ConPTY A→B 撞 429 无缝续完、启动前 ≤ 10% 主动提问切换、普通报错不误切 + `resume` 恢复、TUI 撞限流不退出时实时告警 + `Ctrl+]` 优雅切换、A→B→C 三跳链式接力 + 外部 `handoff`、快速冷启动与缓存 0 探测复用、交互式 ConPTY 用户输入捕获与 `Ctrl+\` 备选热键、选择器排序与非法输入容错。
  - `test/quota.test.js`（5 项）：`agy usage --json`/文本解析、Codex rollout JSONL 多格式与过期过滤、自定义 `command-json`/`command-regex` 探针与实时输出提取、`detectExhaustion` 正负例与抗误判、`QuotaPoller` 非阻塞单次告警。
  - `test/sanitize.test.js`（4 项）：CSI/OSC/DCS 清洗、11 类密钥脱敏、中文 slug 与 PowerShell 转义、1 MB 单行抗 ReDoS 线性性能回归（~7 ms）。
  - `test/shortcuts.test.js`（1 项）：独立 `(Relay)` 快捷方式无损创建、防覆盖原版、Windows 反向读取 `.lnk` 元数据（含中文+空格工作目录）、一键精准清理。
  - `test/snapshot-handoff.test.js`（3 项）：Git 完整快照与零仓库污染、unborn HEAD 与非 Git 目录捕获、中文路径/子目录 + 本轮提交 + >600 KB 流式日志无损归档与脱敏。
- **实机 0 Token 验证**：
  - `node dist/cli.js doctor`：ConPTY `✔ 正常`，识别 `codex`、`agy`（`~88.9%`）、`claude`（直调原生 `claude.exe`）。
  - `node dist/cli.js watch --once`：正常输出 3 个已安装 CLI 状态与 `agy` 实时余量。
  - `npm.cmd pack --dry-run`：31 个文件，47.7 kB，无个人隐私或临时文件。
- **本机零副作用确认**：整个开发与测试过程**未写入**用户真实 Desktop、未修改任何注册表或系统文件、未消耗任何大模型推理 Token。

---

## 四、诚实的客观边界说明

1. **官方额度查询能力因厂商而异**：`agy` 支持官方 0 Token `agy usage --json`；`codex` 支持读取本地非凭据 rollout 遥测及屏幕实时输出；`claude`、`gemini`、`opencode`、`aider`、`copilot` 等官方未公开免认证/无消耗余量命令，默认启动前如实显示“余量未知”，运行中依靠 429/限流实时识别与 `Ctrl+]` 随时接力，也支持用户在 `~/.cli-relay/adapters.json` 中自行接入第三方只读余量命令。
2. **本机端到端实测说明**：真实 ConPTY、真实 Windows `.lnk` 快捷方式、真实 Git 快照、真实 `agy usage --json` 探测、真实本机 `codex`/`agy`/`claude` 可执行文件解析均已完成实机验证；多跳 429 撞墙切换通过真实 ConPTY + 模拟限流 CLI 完成全链路验证（未故意烧光你的真实订阅额度）。
