<div align="center">

<img src="./assets/hero.svg" alt="cli-relay — Universal AI CLI Quota Monitor and Zero-Token Handoff Relay" width="100%" />

<p align="center">
  <strong>English</strong> &nbsp;|&nbsp; <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/cjs2005629611-sys/cli-relay/actions/workflows/ci.yml"><img src="https://github.com/cjs2005629611-sys/cli-relay/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="https://github.com/cjs2005629611-sys/cli-relay/releases"><img src="https://img.shields.io/github/v/release/cjs2005629611-sys/cli-relay?color=38bdf8" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-34d399.svg" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg" alt="Node >= 22" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-818cf8.svg" alt="Cross Platform" />
  <img src="https://img.shields.io/badge/handoff%20cost-0%20Tokens-f59e0b.svg" alt="0-Token Handoff" />
  <a href="https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay"><img src="https://img.shields.io/badge/Agensi.io-Free%20Agent%20Skill-6366f1.svg" alt="Agensi.io Free Agent Skill" /></a>
</p>

<h3>
  Hit a usage limit in Codex, Claude Code, or Antigravity?<br/>
  Hand off your entire workspace &amp; conversation to any other AI CLI in 1 keypress — <b>0 tokens wasted, 0 workflow disruption</b>.
</h3>

<p align="center">
  <code>0 Tokens Overhead</code> &nbsp;·&nbsp; <code>&lt; 50ms Launch</code> &nbsp;·&nbsp; <code>12 Built-in CLIs</code> &nbsp;·&nbsp; <code>EN / 中文 Auto-Locale</code> &nbsp;·&nbsp; <code>CLI → IDE/Web Clipboard [c]</code> &nbsp;·&nbsp; <code>31/31 CI Tests</code>
</p>

```bash
# Experience a 5-second offline HTTP 429 handoff demo (0 tokens, zero files written):
npx github:cjs2005629611-sys/cli-relay demo

# Or scan your real installed AI CLIs in 1 line (Node >= 22, zero C++ compiler):
npx github:cjs2005629611-sys/cli-relay init
```

</div>

---

## See It in Action

<div align="center">
  <img src="./assets/demo.gif" alt="cli-relay animated terminal handoff demo: Codex hits 429 → 0-token bundle → pick Antigravity → finish seamlessly" width="95%" />
</div>

Double-click your desktop shortcut (`Codex CLI (Relay)`, `Antigravity CLI (Relay)`, `Claude Code (Relay)`) and use your favorite AI CLI's **native interactive TUI** exactly as you always do:

1. **Before launch (`≤ 10%` remaining)**: Asks upfront and displays all installed CLIs with live quota/status so you can stay or switch immediately.
2. **Mid-task (`≤ 10%` remaining)**: **Never pauses or kills your active task** — fires a non-blocking desktop/terminal alert so you can finish cleanly (or press `Ctrl+]` anytime to hand off early).
3. **On hard limit (`0% / HTTP 429 / usage limit`)**: Locally packs the **complete context at 0 tokens** (original goal + interactive prompts + full `git diff` / file delta + ANSI-cleaned, secret-redacted logs), pauses cleanly, and lets you pick the next CLI by number to continue in the **exact same terminal window & working directory**.

---

## Why `cli-relay`?

| Pain Point | Without `cli-relay` | With `cli-relay` |
|---|---|---|
| **Daily launch friction** | Must remember custom wrapper commands every time | **Double-click native `(Relay)` desktop shortcut** — zero habit change |
| **Mid-task 10% warning** | Either no warning until sudden death, or intrusive popups that break work | **Non-blocking alert** while your task keeps running; `Ctrl+]` switches whenever you want |
| **Hitting `429` / `0%` mid-refactor** | Manually copy-paste terminal history, explain diffs, repeat half the work | **0-token automatic bundle** (`prompt.md` + `diff.patch` + `clean.log` + `handoff.md`) |
| **Multi-CLI vendor lock-in** | Stuck in one vendor's quota window or complex proxy setup | **Any-to-any relay** across **12 built-in CLIs** + CLI-to-IDE/Web clipboard export (`[c]`) + custom JSON |
| **Windows long-prompt crashes** | Prompts over 8,191 chars crash `CreateProcessW` / `.cmd` shims fail with `EINVAL` | **Auto-unwraps npm `.cmd` shims**, uses `stdin`/`--message-file`/single-line file-reference bootstrap |
| **Safety & Repo cleanliness** | Risky PATH hijacks, dirty `.tmp` files in repos, or leaked API keys in logs | **Zero registry edits, zero repo pollution, 11-class automatic secret redaction** |

---

## Core Advantages

- **Zero-Friction Desktop Shortcuts**: Generates independent `<CLI> (Relay)` shortcuts (`.lnk` on Windows, `.command` on macOS, `.desktop` on Linux) without touching your original CLI shortcuts or system PATH. Remove them all anytime with one command.
- **Complete Context + Instant Breakpoint Digest (0 Tokens)**: Captures Git branch, repo rule files (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`), auto-extracted build/test error hints, last 25 lines before interruption, full `git diff` (staged, unstaged, session commits, untracked UTF-8/CJK text files, skipping binaries), non-Git file deltas, user-typed interactive prompts, and complete disk-streamed logs — all locally at **zero LLM cost**.
- **CLI-to-CLI *and* CLI-to-IDE/Web (`[c]` / `--copy`)**: Press **`c`** right inside the switch menu (or run `cli-relay handoff --copy`) to copy the complete, secret-redacted handoff bundle to your clipboard and paste directly into **Cursor, Windsurf, ChatGPT Web, or Claude.ai**.
- **100% Human-in-the-Loop Control**: Never silently switches accounts or burns another subscription behind your back. Every handoff shows a live-ranked candidate menu and waits for your explicit keypress (or `q` to save and `cli-relay resume` later).
- **Zero-Harm Security Architecture**:
  - No Windows Registry modifications, no drivers, no admin/UAC elevation, no Visual Studio / C++ compiler required (ships prebuilt `@lydell/node-pty` N-API ConPTY/PTY binaries).
  - Never writes a single file into your project repository (all archives live under `~/.cli-relay/sessions/`).
  - Never reads CLI credential files (`auth.json`, keychains, etc.).
  - Automatically redacts **16 secret classes** (Bearer tokens, JWTs, `sk-*`, `xai-*`, `gsk_*`, `hf_*`, `npm_*`, `glpat-*`, `AIza*`, AWS `AKIA*`, GitHub `ghp_`/`github_pat_`, Slack `xox*`, chunk-safe multi-line PEM private keys, `api_key`/`password`, URL basic auth) at linear $O(N)$ speed (~7 ms per 1 MB) — even when split across PTY read chunks.
- **Bilingual Auto-Locale & Terminal Shell Hooks**: Automatically speaks English or Simplified Chinese based on your OS (`--lang en|zh` to override), and generates safe read-only wrappers for PowerShell, Bash, Zsh, and Fish (`cli-relay shell-init zsh`).
- **Universal & Future-Proof**: Ships with **12 mainstream CLIs** out of the box and supports any existing or future CLI by dropping a small JSON entry into `~/.cli-relay/adapters.json` — zero source code edits.

---

## How It Works

```mermaid
flowchart LR
    A[Double-click CLI Relay Shortcut] --> B{Pre-run Quota <= 10%?}
    B -- No / Healthy --> C[Transparent ConPTY / PTY Wrapper]
    B -- Yes --> D[Ask User: Keep or Pick Another CLI]
    D --> C
    C --> E[Background Non-Blocking Quota Poller]
    E -. Drops <= 10% .-> F[Desktop / OSC 9 Notice Only<br/>Never Kills Running Task]
    C -- Clean Exit 0 --> G[Done ✔]
    C -- 429 / 0% Exhausted<br/>or Ctrl+] Hotkey --> H[0-Token Complete Handoff Bundle<br/>prompt + full diff + redacted log]
    H --> I[Interactive Candidate Menu<br/>User Picks Next CLI]
    I -- Number / Name --> C
    I -- q --> J[Saved for `cli-relay resume`]
```

---

## Supported AI CLIs (12 Built-in · Any-to-Any Bidirectional Relay)

| CLI ID | Tool | Interactive Delivery | Headless Delivery | Built-in Quota Telemetry |
|---|---|---|---|---|
| `codex` | **OpenAI Codex CLI** | Positional (`-C <cwd>`) | `stdin` (`codex exec -`) | Local non-credential rollout JSONL + live TUI output |
| `agy` | **Google Antigravity CLI** | `--prompt-interactive` | `--print` | Native 0-token `agy usage --json` (5h & weekly windows) |
| `claude` | **Anthropic Claude Code** | Positional | `stdin` (`claude -p`) | Live 429/limit detection (extensible via custom probe) |
| `gemini` | **Google Gemini CLI** | `-i` | `-p` | Live 429/limit detection (extensible via custom probe) |
| `qwen` | **Qwen Code CLI (Alibaba)** | `-i` | `-p` | Live 429/limit detection (extensible via custom probe) |
| `cursor-agent` | **Cursor CLI** | Positional | `-p` | Live 429/limit detection (extensible via custom probe) |
| `opencode` | **OpenCode CLI** | `--prompt` | `run <prompt>` | Live 429/limit detection (extensible via custom probe) |
| `aider` | **Aider CLI** | `--message-file` | `--yes-always --message-file` | Live 429/limit detection (extensible via custom probe) |
| `copilot` | **GitHub Copilot CLI** | `-i` | `-p` | Live 429/limit detection (extensible via custom probe) |
| `cline` | **Cline CLI** | Positional | `-y` | Live 429/limit detection (extensible via custom probe) |
| `goose` | **Goose CLI (Block)** | `session --text` | `run -t` | Live 429/limit detection (extensible via custom probe) |
| `kiro` | **Kiro CLI (AWS)** | `chat` | `chat --no-interactive` | Live 429/limit detection (extensible via custom probe) |
| *Custom* | **Any other CLI** | `positional` / `flag` / `stdin` / `file-flag` | Same 4 modes | `command-json` or `command-regex` read-only probe |

> Want to add another CLI? Copy [examples/adapters.custom.example.json](./examples/adapters.custom.example.json) into `~/.cli-relay/adapters.json` — no recompilation required.

---

## Quick Start (10 Seconds)

**Prerequisites**: Node.js `>= 22.0.0` (verified on Node 22 & 24; zero C++ build tools needed).

**Option A — 1-line instant try / global install (recommended):**

```bash
# 5-second offline demo (zero files touched)
npx github:cjs2005629611-sys/cli-relay demo

# Run immediately without cloning
npx github:cjs2005629611-sys/cli-relay init

# Or install globally for Desktop shortcuts OR terminal shell wrappers
npm install -g github:cjs2005629611-sys/cli-relay
cli-relay shortcut create        # Windows/macOS/Linux Desktop (Relay) icons
eval "$(cli-relay shell-init zsh)" # Optional terminal wrappers (r-codex, r-claude, r-agy...)
```

**Option B — Clone locally:**

```bash
git clone https://github.com/cjs2005629611-sys/cli-relay.git
cd cli-relay
npm install && npm run build
node dist/cli.js init
node dist/cli.js shortcut create
```

**Option C — Use as a Free AI Agent Skill on [Agensi.io](https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay):**

Already use **Claude Code, Cursor, Codex, Copilot, or 20+ other AI agents**? Install the official free `SKILL.md` package on **[Agensi.io → CLI-Relay Skill](https://www.agensi.io/skills/cli-relay-0-token-ai-cli-handoff-quota-relay)** (free, self-contained with a zero-dependency local handoff packager + full takeover checklist).

Now just **double-click `Codex CLI (Relay)` / `Antigravity CLI (Relay)` / `Claude Code (Relay)` on your Desktop** and work as usual!

---

## Command Reference

| Command | Description |
|---|---|
| `cli-relay init` | Initialize `~/.cli-relay/` config & run a 0-token system/CLI diagnostic |
| `cli-relay demo [--non-interactive]` | 5-second offline 0-token walkthrough of HTTP 429 → redaction → switch/copy |
| `cli-relay shell-init <powershell\|bash\|zsh\|fish> [--shadow]` | Print read-only terminal wrapper functions (`r-codex`, or opt-in `--shadow` aliases) |
| `cli-relay doctor [--json]` | Check ConPTY health, detected CLIs, resolved binaries, and live quota |
| `cli-relay status` | Quick overview of all registered CLIs and remaining quota |
| `cli-relay adapters [list]` | List all 12 built-in + custom adapters, delivery modes, and quota probes |
| `cli-relay shortcut create [cli...] [--dir <dir>] [--cwd <dir>] [--force]` | Create safe independent `(Relay)` shortcuts without altering originals |
| `cli-relay shortcut remove [--dir <dir>]` | Cleanly remove all `(Relay)` shortcuts (never deletes original shortcuts) |
| `cli-relay wrap <cli> [--] [args...]` | Launch any CLI inside the transparent ConPTY/PTY wrapper |
| `cli-relay run [--cli <id>] [--headless] "<task>"` | Run a task directly and pick the next CLI if a quota limit is hit |
| `cli-relay handoff [--to <cli>] [--copy] ["<note>"]` | Package workspace edits (Git or non-Git) and switch directly (`--to`), pick in menu, or copy (`--copy`) |
| `cli-relay resume [sessionId] [--to <cli>]` | Resume a previously paused handoff session with any chosen CLI |
| `cli-relay watch [--interval-sec 60] [--once]` | Background quota guard with desktop notifications when `≤ threshold` |
| `cli-relay config init \| show \| set <key> <value>` | Initialize, inspect, or update `~/.cli-relay/config.json` with schema validation |
| `cli-relay sessions list \| show [id] \| export [id] [--copy] \| clean` | Inspect, export/copy to clipboard, or purge saved handoff bundles |
| `cli-relay stats [--json]` | View local 0-token handoff analytics (sessions, 429 saves, per-CLI breakdown) |

### Interactive Hotkey

- Press **`Ctrl+]`** (configurable to `Ctrl+\` in `config.json`) at any time inside an interactive wrapped CLI to gracefully exit the current hop, pack the full workspace & transcript locally at 0 tokens, and open the CLI picker menu.

---

## Configuration

Edit `~/.cli-relay/config.json` (see [examples/config.example.json](./examples/config.example.json)):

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

## Honest Boundaries on Quota Visibility

`cli-relay` **never fabricates percentages** and **never reads private credential files**:

- **Antigravity (`agy`)**: Reads exact official 5-hour and weekly remaining percentages via `agy usage --json` (0 tokens).
- **Codex (`codex`)**: Reads non-credential local rollout telemetry (`~/.codex/sessions/**/rate_limits`) and passively extracts live TUI output percentages; displays *"Quota unknown"* honestly when no fresh telemetry exists.
- **Other CLIs (`claude`, `gemini`, `opencode`, `aider`, `copilot`)**: Display *"Quota unknown"* unless you attach a read-only `command-json` / `command-regex` probe in `adapters.json`, while still providing **full real-time 429/usage-limit detection, `Ctrl+]` manual handoff, and complete 0-token context packaging**.

---

## Development & Testing

```bash
npm test
```

The test suite covers **31 automated tests** (ConPTY end-to-end multi-hop handoff, chunk-boundary-safe streaming secret redaction, bilingual auto-locale, interactive demo, shell-init wrappers, Windows `.cmd` shim unwrapping, real `.lnk` verification with CJK/space paths, Git rename/branch + breakpoint digest + unborn-HEAD/non-Git manual handoffs, clipboard selector option, ReDoS performance regression, and full CLI subcommands). See [docs/AUDIT-AND-OPTIMIZATION-REPORT.md](./docs/AUDIT-AND-OPTIMIZATION-REPORT.md) for the engineering audit.

---

## Contributing & Security

- Contributions (especially new CLI adapters and quota probes!) are very welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md).
- Security model & responsible disclosure — see [SECURITY.md](./SECURITY.md).
- Changelog — see [CHANGELOG.md](./CHANGELOG.md).

## Support This Project

If `cli-relay` saved you from a mid-refactor `HTTP 429` or 5-hour quota wall, please consider giving it a **Star ⭐** on GitHub — it helps more developers discover the project and motivates new CLI adapter support!

## License

[MIT](./LICENSE)
