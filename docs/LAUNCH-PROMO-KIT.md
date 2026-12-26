# `cli-relay` 全平台推广首发文案包（一键复制可发）

> **仓库地址**：https://github.com/cjs2005629611-sys/cli-relay
> **配图建议**：发帖时优先附带仓库里的 **`assets/demo.gif`**（动态演示）和 **`assets/social-preview.png`**（封面图），点击率和涨 Star 转化率最高！

---

## 1. V2EX（节点：`/go/create` 分享创造）

**标题**（选一个）：
- 写了个开源小工具 cli-relay：Codex / Claude Code / Antigravity 干到一半撞 429 额度用尽时，0 Token 自动打包现场一键切给另一个 CLI 接着干
- 开源了一个 AI 编程 CLI 透明接力器 cli-relay（支持 Codex/Claude/Antigravity/Gemini/Aider 等双向互接，0 Token 交接）

**正文**：
最近同时在用 Codex CLI、Antigravity 和 Claude Code 写代码，最烦的一个瞬间就是：重构写到一半、改了五六个文件，突然弹一个 `HTTP 429 / usage limit reached`。

以前每次都要自己翻终端记录、看 `git diff`、手动复制上下文粘给下一个工具，还经常让下一个工具把前面已经写好的部分推倒重来。

于是写了个轻量开源工具 **`cli-relay`**，思路尽量克制：

1. **不改使用习惯**：运行 `cli-relay shortcut create` 在桌面新建独立的 `(Relay)` 快捷方式（不动原版快捷方式、不改注册表），以后照常双击用原生交互 TUI。
2. **启动前 ≤ 10% 提醒**：开跑前发现余量低，列出本机所有 CLI 让你决定继续还是换人。
3. **干活中途 ≤ 10% 绝不打断**：只发非阻塞桌面通知，不会强杀正在跑的任务；真想提前换人随时按 `Ctrl+]`。
4. **撞 0% / 429 彻底跑不动时**：本地 **0 Token** 自动打包完整现场（原始任务 + 交互中敲过的指令 + 完整 `git diff`/新增文本文件 + 去 ANSI 脱敏日志），停下来让你按数字选下一个 CLI，回车后在同一目录无缝续跑。

**诚实说明边界**（不吹牛）：
- Antigravity (`agy`) 能通过官方 `agy usage --json` 0 Token 拿到精确余量；
- Codex 读取本地非凭据 rollout 遥测；
- Claude / Gemini 等无官方免消耗查询接口的默认如实显示“余量未知”，运行中靠实时 429 识别 + `Ctrl+]` 随时接力，也支持自己在 `~/.cli-relay/adapters.json` 里加 15 行 JSON 接入任何新 CLI 或自定义余量探针。

**安全承诺**：不改注册表、不装驱动、免 C++ 编译（预编译 ConPTY）、不在你的业务仓库建任何文件、自动脱敏 11 类密钥。

GitHub：https://github.com/cjs2005629611-sys/cli-relay （MIT 协议，欢迎 Star / 提新 CLI 适配器 PR！）

---

## 2. Linux.do（类别：开发调优 / 搞七捻三）

**标题**：
开源一个多 AI CLI 额度接力器 `cli-relay`：Codex / Claude Code / Antigravity 撞 429 跑不动时，本地 0 Token 打包完整现场无缝切下一个 CLI

**正文**：
佬友们好，大家手上基本都不止一个订阅（Codex / Claude Code / Antigravity / Gemini CLI / Aider 等），经常遇到一个窗口干到一半撞 5 小时限额，切换工具时上下文全断、重新解释半天。

我折腾了一个完全本地运行的开源 CLI 外壳 **`cli-relay`**：
- **零侵入桌面快捷方式**：`cli-relay shortcut create` 一键生成 `Codex CLI (Relay)` 等独立快捷方式，不覆盖原版、不改注册表、不需要管理员权限。
- **不打断干活**：任务运行中降到 10% 只弹桌面通知绝不强杀；也可以随时按 `Ctrl+]` 主动交接。
- **0 Token 完整交接**：撞 429 / 0% 后，自动收集 `prompt.md`、`diff.patch`（支持中文路径、新增提交、非 Git 目录，自动跳过二进制）、脱敏日志 `clean.log`（自动过滤 Bearer / JWT / `sk-` / `AIza` / `ghp_` / AWS Key 等 11 类密钥），然后弹出编号菜单让你亲自选下一个接棒的 CLI。
- **支持自定义扩展**：内置 7 大主流 CLI，往 `~/.cli-relay/adapters.json` 写十几行 JSON 就能接入任何新出的 CLI。
- **绕开 Windows 坑位**：自动解包 npm `.cmd` 垫片直调原生 `.exe`/`.js`（避开 Node 24 `spawn EINVAL`），长交接单走 `stdin` 或单行文件引用避开 8191 字符命令行限制。

仓库地址：https://github.com/cjs2005629611-sys/cli-relay
（附 `assets/demo.gif` 动态演示图）
如果觉得有用欢迎点个 Star，也欢迎来提 PR 补充你常用的 CLI 适配！

---

## 3. 掘金 / 知乎（深度技术分享文）

**标题**：
我做了一个 0 Token 的 AI 编程 CLI 自动接力器：当 Codex / Claude Code 撞 429 时，如何把完整现场无缝交给 Antigravity 续跑？

**结构大纲（可直接发布）**：
1. **痛点**：同时订阅 2-3 个 AI 编程 CLI 是常态，但 5h/周限额随时把任务腰斩；用大模型总结交接又费钱又丢细节。
2. **核心设计取舍**（最吸引技术读者）：
   - 为什么选 **ConPTY/PTY 透明外壳 + 独立 `(Relay)` 快捷方式**（零学习成本、不动原版软件）；
   - 为什么运行中 ≤ 10% **只提醒不暂停**，真正 0% / 429 才停下来**人工按数字拍板**；
   - 为什么坚持 **0 Token 本地打包完整现场**（`git diff` + 交互输入流采集 + 磁盘流式防 OOM）。
3. **开发过程中真实踩到的 4 个硬核坑**（干货拉满，知乎/掘金最爱看）：
   - **坑 1**：Windows Node 24 `spawn(*.cmd)` 触发 `EINVAL`（CVE-2024-27980），而实测新版 Claude Code 的 `claude.cmd` 包装的是原生 `claude.exe` —— 通过通用 `.cmd` shim 解包器同时兼容原生 `.exe` 和 Node `.js`。
   - **坑 2**：600 KB 压缩代码单行压测揪出 URL 账密脱敏正则的 $O(N^2)$ ReDoS 回溯 —— 有界化改造后 1 MB 清洗从 >120 秒降到 **7 ms**（提速 17,000 倍）。
   - **坑 3**：ANSI 方向键（`\x1b[A`）中 `[`（`0x5b`）落在 CSI 终结符区间导致输入采集器漏字母 —— 改造成完整 ESC/CSI/SS3 状态机彻底根治。
   - **坑 4**：英文版 Windows `WScript.Shell` 快捷方式不支持非 ASCII 工作目录 —— 引入 `--cwd-b64` ASCII 安全透传并在 GitHub Actions Ubuntu + Windows 双平台 26 项自动化测试全绿验证。
4. **30 秒上手命令 + 动态演示 GIF + GitHub 链接**：https://github.com/cjs2005629611-sys/cli-relay

---

## 4. Hacker News (`Show HN`)

**Title** *(strictly <= 80 chars, HN style)*:
`Show HN: cli-relay – 0-token handoff between Codex, Claude Code, and any AI CLI`

**URL**:
`https://github.com/cjs2005629611-sys/cli-relay`

**First Comment (paste immediately after submitting)**:
> Hi HN! I built `cli-relay` because I rotate between Codex CLI, Claude Code, and Google Antigravity, and hitting a 5-hour usage limit or HTTP 429 mid-refactor always meant manually copying terminal output and explaining half-finished diffs to the next tool.
>
> Instead of an LLM proxy or another agent platform, `cli-relay` is a thin, zero-harm ConPTY/PTY wrapper that lets you keep using your CLIs' native interactive TUIs:
>
> - **Before start (`<= 10%`)**: Prompts with all installed CLIs and live status so you can switch upfront.
> - **Mid-task (`<= 10%`)**: Emits a non-blocking desktop/OSC 9 alert without ever pausing or killing active work (press `Ctrl+]` anytime if you want to hand off early).
> - **On exhaustion (`0% / 429`)**: Locally packs the full context at **0 tokens** (`prompt.md`, full `git diff` + untracked text files or non-Git file delta, ANSI-stripped logs with 11-class linear-time secret redaction) outside your repo (`~/.cli-relay/sessions/`), then shows a numbered menu so you explicitly pick which CLI takes over in the same directory.
>
> Built-in adapters for `codex`, `agy`, `claude`, `gemini`, `opencode`, `aider`, and `copilot`, plus declarative JSON extensibility (`~/.cli-relay/adapters.json`).
>
> Honest note on quota visibility: `cli-relay` never reads private auth files (`auth.json`/keychains) and never fabricates percentages. `agy` supports native 0-token `agy usage --json`, `codex` reads local non-credential rollout telemetry, and others show "unknown" unless you attach a read-only probe — while real-time 429 detection, `Ctrl+]` handoff, and 0-token context packaging work across every CLI.
>
> Feedback and adapter PRs welcome!

---

## 5. Reddit（`r/ClaudeAI` · `r/OpenAI` · `r/commandline`）

**Title**:
`I built an open-source 0-token relay to hand off sessions between Claude Code, Codex CLI, Antigravity, Gemini CLI, and Aider when you hit a rate limit`

**Post Body** *(upload `assets/demo.gif` directly as a media post + put this in the comment/body)*:
> When you hit a 5-hour limit or `HTTP 429` mid-refactor, switching from Claude Code to Codex/Antigravity/Aider usually means copy-pasting logs and re-explaining everything.
>
> I open-sourced **`cli-relay`** (MIT, Windows/macOS/Linux, zero C++ build tools needed):
> - Double-click generated `(Relay)` shortcuts to keep using your native TUI without typing wrapper commands.
> - Non-blocking `<= 10%` alerts (never kills running tasks); press `Ctrl+]` anytime to hand off early.
> - On `429` / usage limit, packs your full original prompt, typed commands, full `git diff` (or non-Git file changes), and redacted logs locally at **0 tokens** into `~/.cli-relay/sessions/` (zero files added to your repo).
> - Shows an interactive menu so **you** pick the next CLI, which launches in the exact same folder to finish the job.
> - Works with 7 built-in CLIs + any custom CLI via `~/.cli-relay/adapters.json`.
>
> Repo: https://github.com/cjs2005629611-sys/cli-relay
> Happy to answer questions or add adapters for other CLIs you use!

---

## 6. X / Twitter 英文发布串（5-Tweet Thread）

- **Tweet 1 (配 `assets/demo.gif`!)**:
  > Hit a 5-hour usage limit or HTTP 429 halfway through a refactor in Codex or Claude Code?
  >
  > I just open-sourced **cli-relay** — a 0-token handoff wrapper that packs your full workspace diff + redacted logs and lets you switch to Antigravity, Claude, Codex, Gemini, or Aider in 1 keypress. 🧵👇
  >
  > https://github.com/cjs2005629611-sys/cli-relay

- **Tweet 2**:
  > No workflow change required:
  > Run `cli-relay shortcut create` once → double-click `Codex CLI (Relay)` or `Claude Code (Relay)` just like your normal shortcut.
  >
  > Native TUI stays 100% intact via ConPTY/PTY. Original shortcuts & OS registry are never touched.

- **Tweet 3**:
  > Smart, non-intrusive quota lifecycle:
  > • Pre-run ≤ 10%: asks if you want to switch before starting
  > • Mid-run ≤ 10%: non-blocking alert ONLY (never kills active tasks!)
  > • Hit 0% / 429 (or press Ctrl+]): packs complete context at 0 tokens → you pick the next CLI

- **Tweet 4**:
  > Built with a zero-harm security boundary:
  > ✔ Zero files written inside your code repos
  > ✔ Never reads `auth.json` or credential files
  > ✔ Auto-redacts 11 secret types (Bearer, JWT, sk-, AIza, AKIA, ghp_, private keys) in ~7ms/MB
  > ✔ 100% human-in-the-loop — never switches silently

- **Tweet 5**:
  > Supports 7 CLIs out of the box (`codex`, `agy`, `claude`, `gemini`, `opencode`, `aider`, `copilot`) + any future CLI via 15 lines of JSON in `~/.cli-relay/adapters.json`.
  >
  > MIT licensed · Cross-platform · 26 automated tests.
  > Star / fork / PR your favorite CLI adapter ⭐:
  > https://github.com/cjs2005629611-sys/cli-relay

---

## 7. 小红书图文 & B 站 / 抖音 45 秒脚本

### 小红书标题
`Codex/Claude 写代码撞 429 额度用尽？我开源了个 0 Token 接力神器🔥`

**图文卡片文案（配 `social-preview.png` + `demo.gif` 截图）**：
- **P1 封面**：直接用 `assets/social-preview.png`
- **P2 痛点**：写到一半突然 429 额度耗尽，前面改了 5 个文件，换另一个 CLI 还得重头解释？
- **P3 解决方案**：双击桌面 `(Relay)` 快捷方式照常聊天 → 剩 10% 只提醒不打断 → 真撞 0% 本地 0 Token 自动打包全部改动和脱敏日志 → 按数字选另一个 CLI 同目录无缝写完！
- **P4 支持列表**：Codex / Antigravity / Claude Code / Gemini / OpenCode / Aider / Copilot 任意双向互接，还能填 JSON 接新工具！
- **P5 零伤害安全**：不改注册表、不装驱动、不污染项目目录、11 类密钥自动打码、完全开源（MIT）。

### B 站 / 抖音 45 秒实演示口播稿
- **0–5s（钩子）**：“用 Codex 或 Claude Code 写代码最崩溃的瞬间，是不是改到一半突然弹个 429 额度用完？”
- **5–15s（展示方案）**：“所以我写了个完全开源的本地工具 `cli-relay`。你甚至不用改习惯，直接双击桌面生成的 `(Relay)` 快捷方式照常聊天。”
- **15–30s（核心演示，录屏配 `demo.gif` 流程）**：“中途额度掉到 10%，它只发个提醒绝不打断你干活；等真撞到 0% 跑不动了，它会在本地 **0 Token** 自动打包你的原始需求、完整 `git diff` 和自动打码密钥的日志，然后让你按个数字，比如选 Antigravity，直接在同一目录接着把剩下测试跑完！”
- **30–45s（收尾 + CTA）**：“不改注册表、不污染代码仓库、内置 7 大主流 CLI 随便双向互接，MIT 开源，链接放评论区，觉得实用顺手点个 Star！”
