<div align="center">

<img src="./assets/hero.svg" alt="cli-relay — 通用主流 AI CLI 透明接力器" width="100%" />

<p align="center">
  <a href="./README.md">English</a> &nbsp;|&nbsp; <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://github.com/cjs2005629611-sys/cli-relay/actions/workflows/ci.yml"><img src="https://github.com/cjs2005629611-sys/cli-relay/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="https://github.com/cjs2005629611-sys/cli-relay/releases"><img src="https://img.shields.io/github/v/release/cjs2005629611-sys/cli-relay?color=38bdf8" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-34d399.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-818cf8.svg" alt="跨平台" />
  <img src="https://img.shields.io/badge/%E4%BA%A4%E6%8E%A5%E6%88%90%E6%9C%AC-0%20Token-f59e0b.svg" alt="0 Token 交接" />
  <a href="https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay"><img src="https://img.shields.io/badge/Agensi.io-%E5%85%8D%E8%B4%B9%20Agent%20Skill-6366f1.svg" alt="Agensi.io 免费 Agent Skill" /></a>
</p>

<h3>
  Codex、Claude Code、Antigravity 干到一半额度用完了？<br/>
  本地 <b>0 Token</b> 打包完整现场，一键交给任意另一个 AI CLI（或复制到 Cursor / 网页版）同目录无缝做完。
</h3>

<p align="center">
  <code>0 Token 消耗</code> &nbsp;·&nbsp; <code>&lt; 50ms 秒开</code> &nbsp;·&nbsp; <code>内置 12 大主流 CLI</code> &nbsp;·&nbsp; <code>中英自动适配</code> &nbsp;·&nbsp; <code>按 [c] 跨 IDE/网页剪贴板</code> &nbsp;·&nbsp; <code>31/31 CI 全绿</code>
</p>

```bash
# 5 秒免克隆离线体验撞 429 自动打包与接力（0 Token，不写你项目任何文件）：
npx github:cjs2005629611-sys/cli-relay demo

# 一行命令体检本机已安装的 AI CLI（Node >= 22，零 C++ 编译依赖）：
npx github:cjs2005629611-sys/cli-relay init
```

</div>

---

## 效果一览

<div align="center">
  <img src="./assets/demo.gif" alt="cli-relay 动态演示：Codex 撞 429 → 0 Token 打包现场 → 选 Antigravity 同目录无缝收尾" width="95%" />
</div>

直接双击桌面独立的 `(Relay)` 快捷方式（`Codex CLI (Relay)`、`Antigravity CLI (Relay)`、`Claude Code (Relay)`），照常使用原生 CLI 交互界面，**零学习成本、不改变日常习惯**：

1. **启动前余量 `≤ 10%`（可配）**：主动提示并列出本机全部已安装 CLI 及实时余量，你可以继续用当前 CLI，也可以开跑前直接切换任意其他 CLI。
2. **运行中余量降到 `≤ 10%`**：**绝不暂停、绝不强杀正在干活的任务**，仅发送非阻塞桌面/终端提醒——趁最后 10% 顺利做完就直接收工；想提前换人也可随时按 `Ctrl+]` 安全交接。
3. **撞到 `0% / HTTP 429 / 额度用尽` 跑不动时**：本地 **0 Token** 自动打包**完整现场**（完整原始任务 + 交互中输入的指令 + 完整 `git diff` / 文件改动 + 去 ANSI 脱敏日志），停下来弹出候选菜单让你按数字选下一个 CLI，回车后在**同一窗口、同一工作目录**无缝接着干完！

---

## 为什么选择 `cli-relay`？（痛点对比）

| 使用场景 | 不用 `cli-relay` | 使用 `cli-relay` |
|---|---|---|
| **日常启动习惯** | 每次都要记额外包装命令，容易忘 | **双击桌面 `(Relay)` 快捷方式即用**，保留原生 TUI 体验 |
| **任务中途剩 10% 额度** | 要么毫无察觉突然挂掉，要么弹窗直接把任务打断 | **非阻塞提醒不打断干活**，随时可按 `Ctrl+]` 主动优雅交接 |
| **写代码写一半撞 `429 / 0%`** | 手动翻终端复制上下文、重新解释改了哪些文件、白做一半 | **本地 0 Token 自动生成完整交接单**（`prompt.md` + `diff.patch` + `clean.log` + `handoff.md`） |
| **多工具双向互通** | 被单个 CLI 额度锁死，跨工具上下文割裂 | **内置 12 大主流 CLI 任意双向互接** + 按 `c` 复制给 Cursor/网页版 + 15 行 JSON 扩展 |
| **Windows 坑位兼容** | 长提示词超 8191 字符截断、Node 24 调 `.cmd` 报 `EINVAL` | **自动解包 npm `.cmd` 垫片直调 `.exe`/`.js`**，`stdin`/文件引用彻底绕开长度限制 |
| **电脑安全与仓库干净** | 怕改注册表、怕弄坏原版软件、怕代码仓库塞满垃圾文件 | **零注册表、零提权、零仓库污染、11 类密钥自动脱敏、100% 人工拍板** |

---

## 核心优点

- **对电脑“零伤害”安全承诺**：
  - 不改 Windows 注册表、不装驱动、不申请管理员（UAC）权限、无需安装 Visual Studio / C++ 编译环境（采用 `@lydell/node-pty` 官方 N-API 预编译包，调用系统自带标准 ConPTY/PTY）。
  - 绝不修改原版 CLI 和原版桌面快捷方式，只新建独立的 `<CLI> (Relay)` 快捷方式；运行 `cli-relay shortcut remove` 一键 100% 复原。
  - 绝不在你的代码仓库里创建任何文件，所有会话与日志统一存在 `~/.cli-relay/sessions/`；采集进度仅执行只读 `git` / 文件扫描。
  - 绝不读取 `auth.json` 等登录凭据；支持**跨 PTY 字节分块流式脱敏**，落盘前自动打码 **16 类敏感信息**（`Bearer`、JWT、`sk-`、`xai-`、`gsk_`、`hf_`、`npm_`、`glpat-`、`AIza`、AWS `AKIA`、GitHub `ghp_`/`github_pat_`、Slack、跨行私钥块、`api_key`/`password`、URL 账密），线性 $O(N)$ 算法防 ReDoS（1 MB 清洗仅 ~7 ms）。
- **完整度优先 + 断点速览、0 Token 采集**：在交接单顶部自动提取 **Git 分支名 + 项目规范文件（`AGENTS.md`/`CLAUDE.md`/`.cursorrules`）+ 构建/测试报错行 + 中断前最后 25 行现场**，下方完整保存原始目标、交互终端中实际敲下的指令、全量 `git diff`（含暂存、未暂存、重命名、本轮新增提交、中文路径、新增未跟踪文本文件，自动跳过二进制）及完整流式终端日志；非 Git 项目目录执行 `cli-relay handoff` 同样自动采集近期修改的项目源码；**接力器本身消耗 0 Token**。
- **不仅支持 CLI 互接，还能一键跨到 Cursor / Windsurf / 网页版 AI**：在切换菜单按 **`c`**（或直接运行 `cli-relay handoff --copy`），立即把脱敏后的完整交接单复制到系统剪贴板，去任何桌面 IDE 或网页聊天框直接 `Ctrl+V` 续跑！
- **中英文自动适配 + 终端 Shell 快捷封装**：自动跟随系统语言切换中英文界面与交接单（可 `--lang en|zh` 随时切换）；除桌面 `(Relay)` 快捷方式外，还提供只读 `cli-relay shell-init powershell|zsh|bash|fish` 一键生成 `r-codex` / `r-claude` 等终端命令（或 `--shadow` 无递归拦截别名）。
- **100% 由你拍板**：任何一次切换都必须经过你亲自输入编号并回车确认，绝不背着你偷偷换号或无限重试扣费；按 `q` 退出后随时可用 `cli-relay resume` 恢复现场。
- **架构极简、面向未来**：不仅内置 **12 大主流编程 CLI**，市场上任何其他或未来新出的 CLI 只需往 `~/.cli-relay/adapters.json` 里填十几行 JSON 即可加入互相接力池，无需改一行源码。

---

## 工作原理

```mermaid
flowchart LR
    A[双击桌面 CLI Relay 快捷方式] --> B{启动前余量 <= 10%?}
    B -- 健康 / 未知 --> C[透明 ConPTY / PTY 交互外壳]
    B -- 低于阈值 --> D[弹窗列出全部 CLI 供你选择]
    D --> C
    C --> E[后台非阻塞额度守卫]
    E -. 中途降到 <= 10% .-> F[仅发桌面/OSC 9 提醒<br/>绝不暂停或强杀任务]
    C -- 正常完成 exit 0 --> G[任务顺利收工 ✔]
    C -- 撞 429 / 0% 耗尽<br/>或按 Ctrl+] 热键 --> H[本地 0 Token 打包完整现场<br/>目标 + 完整 diff + 脱敏日志]
    H --> I[弹出候选 CLI 列表<br/>你按数字选择接棒者]
    I -- 选定目标 CLI --> C
    I -- 按 q 暂存退出 --> J[随时 cli-relay resume 续接]
```

---

## 支持的主流 CLI（内置 12 大主流工具 · 任意双向互接）

| ID | 工具名称 | 交互投递方式 | 无头投递方式 | 内置额度能力 |
|---|---|---|---|---|
| `codex` | **OpenAI Codex CLI** | 位置参数（`-C <cwd>`） | `stdin`（`codex exec -`） | 读取本地非凭据 rollout 遥测 + TUI 实时余量捕获 |
| `agy` | **Google Antigravity CLI** | `--prompt-interactive` | `--print` | 原生 **0 Token** 调用 `agy usage --json` 精确读取 5h/周余量 |
| `claude` | **Anthropic Claude Code** | 位置参数 | `stdin`（`claude -p`） | 实时 429/限流识别（可外接自定义只读探针） |
| `gemini` | **Google Gemini CLI** | `-i` | `-p` | 实时 429/限流识别（可外接自定义只读探针） |
| `qwen` | **Qwen Code CLI（通义千问）** | `-i` | `-p` | 实时 429/限流识别（可外接自定义只读探针） |
| `cursor-agent` | **Cursor CLI** | 位置参数 | `-p` | 实时 429/限流识别（可外接自定义只读探针） |
| `opencode` | **OpenCode CLI** | `--prompt` | `run <prompt>` | 实时 429/限流识别（可外接自定义只读探针） |
| `aider` | **Aider CLI** | `--message-file` | `--yes-always --message-file` | 实时 429/限流识别（原生直读完整交接单文件） |
| `copilot` | **GitHub Copilot CLI** | `-i` | `-p` | 实时 429/限流识别（可外接自定义只读探针） |
| `cline` | **Cline CLI** | 位置参数 | `-y` | 实时 429/限流识别（可外接自定义只读探针） |
| `goose` | **Goose CLI (Block)** | `session --text` | `run -t` | 实时 429/限流识别（可外接自定义只读探针） |
| `kiro` | **Kiro CLI (AWS)** | `chat` | `chat --no-interactive` | 实时 429/限流识别（可外接自定义只读探针） |
| *自定义* | **市场上任意其他 CLI** | `positional` / `flag` / `stdin` / `file-flag` | 4 种交付协议全支持 | 支持声明式 `command-json` / `command-regex` 只读探针 |

> 接入其他新出的 CLI 只需参考 [examples/adapters.custom.example.json](./examples/adapters.custom.example.json) 编辑 `~/.cli-relay/adapters.json`。

---

## 10 秒快速上手

**前置要求**：Node.js `>= 22.0.0`（已在 Node 22 & 24 实测通过，无需任何 C++ 编译工具）。

**方式一：一行命令直接体验 / 全局安装（推荐）**

```bash
# 免克隆直接运行体检
npx github:cjs2005629611-sys/cli-relay init

# 或全局安装后在任意目录直接用 `cli-relay`
npm install -g github:cjs2005629611-sys/cli-relay
cli-relay shortcut create
```

**方式二：克隆源码本地运行**

```bash
git clone https://github.com/cjs2005629611-sys/cli-relay.git
cd cli-relay
npm install && npm run build
node dist/cli.js init
node dist/cli.js shortcut create
```

**方式三：直接获取免费 AI Agent Skill（[Agensi.io](https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay)）**

如果你在用 **Claude Code、Cursor、Codex、Copilot 等 20+ AI Agent**，可以直接在 **[Agensi.io 官方市场免费获取 CLI-Relay Skill](https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay)**（免费，内置零依赖本地交接单打包脚本与完整接棒核对清单，开箱即用）。

以后直接**双击桌面的 `Codex CLI (Relay)` / `Antigravity CLI (Relay)` / `Claude Code (Relay)`** 照常使用即可！

---

## 常用命令一览

| 命令 | 说明 |
|---|---|
| `cli-relay init` | 初始化 `~/.cli-relay/` 配置并体检 ConPTY 与已安装 CLI |
| `cli-relay demo [--non-interactive]` | 5 秒离线 0 Token 演示撞 429 → 自动脱敏 → 接力选单 / 复制剪贴板 |
| `cli-relay shell-init <powershell\|bash\|zsh\|fish> [--shadow]` | 输出只读终端快捷命令片段（`r-codex` 等，或带防递归保护的 `--shadow`） |
| `cli-relay doctor [--json]` | 检查 ConPTY 健康度、CLI 可执行路径与实时额度（0 Token） |
| `cli-relay status` | 快速查看本机所有主流 CLI 状态与余量 |
| `cli-relay adapters [list]` | 查看全部 12 个内置与自定义 CLI 适配器、投递方式与探针类型 |
| `cli-relay shortcut create [cli...] [--dir <目录>] [--cwd <目录>] [--force]` | 新建独立 `(Relay)` 桌面快捷方式（绝不覆盖原版） |
| `cli-relay shortcut remove [--dir <目录>]` | 一键精准清理全部 `(Relay)` 快捷方式 |
| `cli-relay wrap <cli> [--] [透传参数...]` | 以透明 ConPTY/PTY 外壳启动指定 CLI |
| `cli-relay run [--cli <id>] [--headless] "<任务描述>"` | 直接跑任务，撞额度自动打包并让你选下一个 CLI 接力 |
| `cli-relay handoff [--to <cli>] [--copy] ["<任务说明>"]` | 打包当前目录改动（Git / 非 Git 均支持），直切 `--to`、选菜单或 `--copy` 复制剪贴板 |
| `cli-relay resume [sessionId] [--to <cli>]` | 恢复此前按 `q` 暂存的接力现场并选目标 CLI 续跑 |
| `cli-relay watch [--interval-sec 60] [--once]` | 后台定时巡检各 CLI 额度，≤ 阈值发桌面提醒 |
| `cli-relay config init \| show \| set <配置项> <值>` | 初始化、查看或一键校验修改 `~/.cli-relay/config.json` |
| `cli-relay sessions list \| show [id] \| export [id] [--copy] \| clean` | 查看、检视、导出/复制或清理 `~/.cli-relay/sessions/` 历史档案 |
| `cli-relay stats [--json]` | 查看本地 0 Token 接力统计（节省次数、各 CLI 使用/耗尽分布） |

### 交互热键

- 在任何被托管的交互式 CLI 窗口中，随时按 **`Ctrl+]`**（可在 `config.json` 中改为 `ctrl+\`）即可优雅结束当前棒、本地 0 Token 打包完整现场并弹出候选 CLI 切换菜单。

---

## 配置文件说明

配置文件位于 `~/.cli-relay/config.json`（完整示例见 [examples/config.example.json](./examples/config.example.json)）：

```json
{
  "lowQuotaThresholdPercent": 10,
  "quotaPollIntervalSec": 45,
  "quotaCacheTtlSec": 30,
  "preferredOrder": ["codex", "agy", "claude", "gemini", "opencode", "aider", "copilot"],
  "hotkeySwitch": "ctrl+]",
  "desktopNotifications": true,
  "maxHopsPerSession": 8,
  "redactSecretsInLogs": true,
  "maxInlinePromptChars": 3200,
  "maxUntrackedFileBytes": 524288
}
```

---

## 诚实说明：配额探测的客观边界

`cli-relay` **绝不伪造百分比**，也**绝不偷读你的登录凭据**：

- **Antigravity (`agy`)**：原生通过官方 `agy usage --json`（0 Token）精确读取 5 小时 / 每周余量与重置时间。
- **Codex (`codex`)**：读取 `~/.codex/sessions/` 中非凭据的本地 rollout 遥测及 TUI 屏幕输出；若无近期数据，如实显示“余量未知”。
- **其他 CLI（`claude` / `gemini` / `opencode` / `aider` / `copilot`）**：未配置自定义探针时启动前如实显示“余量未知”，但运行中的 **429/限流实时识别、`Ctrl+]` 手动换棒、0 Token 完整现场打包与跨工具无缝续跑** 全部开箱即用；你也可在 `adapters.json` 中为任意 CLI 绑定 `command-json` 或 `command-regex` 只读余量探针。

---

## 本地测试与工程文档

```bash
npm test
```

项目包含 **31 项全自动测试**（覆盖 ConPTY 端到端多跳接力、跨分块流式密钥脱敏、中英双语自动切换、离线 Demo、全平台 Shell Hook、非 Git 手动打包与 Git 重命名解析等），详细工程审计记录见 [docs/AUDIT-AND-OPTIMIZATION-REPORT.md](./docs/AUDIT-AND-OPTIMIZATION-REPORT.md)。

- 参与贡献 / 新增 CLI 适配器：[CONTRIBUTING.md](./CONTRIBUTING.md)
- 安全架构与漏洞反馈：[SECURITY.md](./SECURITY.md)
- 版本更新日志：[CHANGELOG.md](./CHANGELOG.md)
## 支持本项目

如果 `cli-relay` 帮你躲过了一次写代码写一半撞 `429` 的抓狂瞬间，欢迎顺手点一颗 **Star ⭐** —— 这能让更多被限额折磨的开发者看到它，也会激励我持续适配更多新出的 AI CLI！

- 开源协议：[MIT](./LICENSE)
