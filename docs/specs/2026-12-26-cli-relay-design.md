# `cli-relay` 架构设计规范（Universal CLI-to-CLI Handoff Runner）

日期：2026-12-26
项目：`cli-relay`

## 1. 目标与核心约束

### 1.1 目标
打造一个**极简、零侵入、跨平台、全主流 CLI 通用**的命令行接力器：
- 用户可像平时一样**直接双击独立桌面快捷方式**打开熟悉的 CLI 交互界面正常使用，无需每次额外输入 `relay run`；
- 支持市面上主流编程 CLI 之间**任意方向双向互接**（内置 `codex`、`agy`、`claude`、`gemini`、`opencode`、`aider`、`copilot`，并支持通过 `~/.cli-relay/adapters.json` 声明式扩展任何新 CLI）；
- 满足严格的人工可控切换体验：
  1. **启动前余量 `≤ 10%`（可配）**：主动询问并展示所有可用 CLI 列表（附实时余量/未知状态），由用户决定继续或改用任意其他 CLI；
  2. **运行中余量降到 `≤ 10%`**：**绝不暂停、绝不强杀正在运行的任务**，仅发出非阻塞桌面通知提醒（任务可趁最后余量正常跑完；用户也可随时按 `Ctrl+]` 主动安全交接）；
  3. **撞到 `0% / 429 / 额度用尽` 彻底跑不动时**：接力器本地 **0 Token** 自动打包完整现场，暂停并展示候选 CLI 列表由用户按数字选择接棒者，选定后在同一终端窗口、同一工作目录无缝继续。
- **交接单完整度优先**：绝不做激进截断丢失细节，完整落盘原始任务、完整 `git status` / `diff.patch` 与完整脱敏过程日志 `step-N.clean.log`，同时支持随时保存并在后续通过 `cli-relay resume` 恢复。

### 1.2 对电脑“零伤害”安全底线
1. 不修改 Windows 注册表、不装驱动、不申请管理员（UAC）权限；
2. 不修改原版 CLI 程序文件，不修改/覆盖用户原有桌面快捷方式（仅新建带 `(Relay)` 后缀的独立快捷方式，删除即可 100% 复原）；
3. 不在用户业务代码仓库内生成任何临时文件或修改 Git 配置（全部会话与日志存放于 `~/.cli-relay/sessions/`，对代码目录仅执行只读 `git status` / `git diff` 或只读文件遍历）；
4. 零私自联网、零读取/上传用户凭据文件（`auth.json` 等绝不读取）；日志落盘前强制执行敏感凭据脱敏；
5. 使用 `@lydell/node-pty` 官方 N-API 预编译包调用 Windows 系统自带标准 ConPTY（与 VS Code / Windows Terminal 同源），零 C++ 编译依赖，关闭窗口即干净退出所有子进程。

## 2. 系统架构与模块边界

| 模块 | 文件 | 职责 |
|---|---|---|
| 类型与模式 | `src/types.ts` | Zod 严格校验配置、自定义适配器、配额读数、会话元数据与交接单结构 |
| 清洗与脱敏 | `src/sanitize.ts` | 完整剥离 ANSI CSI/OSC/DCS 控制符、归一化回车，脱敏 Bearer/sk-/AIza/ghp_/私钥/token= 等疑似密钥 |
| 配置管理 | `src/config.ts` | 读写 `~/.cli-relay/config.json` 与 `~/.cli-relay/adapters.json`（支持自定义 `CLI_RELAY_HOME` 便于完全隔离测试） |
| 通用 CLI 适配器 | `src/adapters.ts` | 内置 7 大主流 CLI + 声明式自定义适配器合并；Windows `.exe`/`.cmd`/npm `.js` 安全解析；本机可用性探测 |
| 额度与耗尽检测 | `src/quota.ts` | 支持 4 类诚实探针（`agy usage --json`、`codex` 本地非凭据 rollout JSONL `rate_limits`、通用只读命令 JSON/正则、PTY 实时输出被动捕获）；无数据时标 `unknown` 绝不造假；精准区分 429/额度耗尽与普通代码报错；后台非阻塞轮询器 |
| 工作区快照 | `src/snapshot.ts` | 只读采集起跑基线与完整代码改动（Git 仓库完整 staged + unstaged diff + 未跟踪文本文件；非 Git 目录递归文件增量对比），自动跳过二进制与大体积依赖目录 |
| 完整交接打包 | `src/handoff.ts` | 0 Token 组装 `prompt.md`、`step-N.clean.log`、`diff-N.patch`、`handoff-N.md`、`session.json`；按目标 CLI 能力自动选择 stdin / 文件引导，彻底规避 Windows 8191 字符命令行限制 |
| 透明 ConPTY 外壳 | `src/pty-host.ts` | 透明透传原生交互 TUI（键盘、窗口缩放、彩色输出）；监听热键 `Ctrl+]` 安全交接；实时识别交互式 TUI 内不自动退出的限流提示条；非 TTY 环境自动降级到标准管道模式便于自动化测试与脚本运行 |
| 交互选人菜单 | `src/selector.ts` | 展示所有可用 CLI 的安装状态、实时余量、重置/冷却时间；支持数字选择、`[0]` 继续、`[q]` 保存并退出 |
| 非阻塞通知 | `src/notify.ts` | Windows 非阻塞桌面提醒与终端 OSC 9 提醒，绝不卡死或污染正在运行的交互画面 |
| 桌面快捷方式 | `src/shortcuts.ts` | 无损创建/删除 `<DisplayName> (Relay).lnk`（Windows PowerShell WScript.Shell，仅操作用户显式指定的目录，绝不覆盖同名原版快捷方式） |
| 接力主引擎 | `src/engine.ts` | 串联 `wrap`（快捷方式交互入口）、`run`（单任务执行）、`handoff`（手动打包接盘）、`resume`（断点续接）、`watch`（后台额度守卫） |
| CLI 入口 | `src/cli.ts` | 提供 `wrap` / `run` / `handoff` / `resume` / `doctor` / `status` / `watch` / `shortcut` / `config` / `sessions` 全部子命令 |

## 3. 核心交互时序

1. **双击 `Codex (Relay)` 桌面快捷方式** → 执行 `cli-relay wrap codex`：
   - 检测当前目录；读取 `codex` 实时余量探针；
   - 若余量已知且 `≤ 10%` → 启动前弹出菜单（`[0] 继续 codex` / `[1..N] 选其他 CLI` / `[q] 退出`）；
   - 启动选定 CLI 进入透明 ConPTY 原生交互界面；同时启动后台非阻塞额度轮询；
   - 运行中若余量降到 `≤ 10%` → 发一条非阻塞桌面通知，**任务继续照常运行**；
   - 运行中若实时输出出现限流耗尽提示但 TUI 未自动退出 → 发提醒提示可按 `Ctrl+]` 立即打包切换；
   - 当 CLI 因 `0% / 429 / 额度用尽` 退出，或用户按下 `Ctrl+]` 主动交接：
     1. 优雅结束当前进程并等待落盘；
     2. 本地 0 Token 采集完整 `diff-N.patch` + 完整脱敏 `step-N.clean.log` → 生成完整 `handoff-N.md`；
     3. 刷新全部已安装 CLI 的实时余量，弹出交互式选择菜单；
     4. 用户按数字选择目标 CLI（如 `agy` / `claude` / `gemini`）→ 在当前终端、当前目录以交互模式启动目标 CLI 并自动注入完整交接引导，直接续跑；若选 `q` 则保留完整现场，之后随时可 `cli-relay resume` 续接。

## 4. 验证与验收标准
- TypeScript `strict: true` 零报错编译；
- 全部离线自动化测试通过（涵盖清洗脱敏、7 大内置+自定义适配器、真实 `agy --json` 与 `codex` rollout 解析、429 与普通报错隔离、Git 与非 Git 完整 diff 打包、真实 `@lydell/node-pty` ConPTY 跨 CLI 双向接力、启动前/运行中 `≤ 10%` 行为、`Ctrl+]` 热切换、保存后 `resume` 恢复、快捷方式无损创建与清理）；
- 本机真实 `cli-relay doctor` 与 `cli-relay status` 验证（0 Token 只读验证本机 `codex` 与 `agy` 探测、真实 `agy usage --json` 余量读数、真实 ConPTY 启动健康检查）。
