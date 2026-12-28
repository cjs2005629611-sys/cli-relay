# Changelog

All notable changes to `cli-relay` are documented in this file.

## [1.2.0] - 2026-12-28

### Added
- **Automatic Bilingual UI & Handoffs (`en` / `zh`)**: Zero-dependency locale detection (`src/i18n.ts`) automatically adapts `--help`, `init`, `doctor`/`status`, interactive candidate menus, and generated `handoff-N.md` / bootstrap prompts to English on international systems and Simplified Chinese on Chinese systems. Override anytime via `--lang en|zh`, `CLI_RELAY_LANG`, or `cli-relay config set language en|zh|auto`.
- **5-Second Offline Interactive Demo (`cli-relay demo`)**: First-time visitors can run `npx github:cjs2005629611-sys/cli-relay demo` (0 tokens, zero files created on disk) to watch a simulated `HTTP 429` exhaustion → live secret redaction → breakpoint digest → interactive CLI picker / `[c]` clipboard copy right in their terminal.
- **Zero-Harm Terminal Shell Wrappers (`cli-relay shell-init <powershell|bash|zsh|fish> [--shadow]`)**: Prints read-only wrapper functions (`r-codex`, `r-claude`, `r-agy`, etc., or opt-in `--shadow` aliases guarded by `CLI_RELAY_ACTIVE=1` against recursion) for macOS, Linux, and terminal-first developers without editing dotfiles automatically.
- **Direct 1-Command Target Handoff (`--to <cli>`)**: `cli-relay handoff --to agy "<task>"` and `cli-relay resume --to claude` skip the interactive menu when you already know which CLI should take over.
- **Human-Friendly Relative Quota Reset Countdowns**: Displays concise countdowns (e.g. `~89.4% left · resets in 2h 15m` / `剩余 ~89.4% · 2小时15分后重置`) in `doctor`, `status`, and the switch menu.
- **5 New Secret Redaction Classes (11 → 16 total)**: Added linear-time redaction for xAI (`xai-*`), Groq (`gsk_*`), HuggingFace (`hf_*`), npm (`npm_*`), and GitLab (`glpat-*`) tokens.

### Fixed
- **Security — Chunk-Boundary-Safe Streaming Secret Redaction (`src/pty-host.ts`, `src/sanitize.ts`)**: Buffered live PTY stream redaction across line boundaries and multi-line PEM private key blocks so secrets split across OS/ConPTY chunk reads can never touch `step-N.stream.log` unredacted.
- **Non-Git Manual Handoff (`cli-relay handoff` / `handoff --copy`)**: Fixed a bug where manual handoffs in plain non-Git folders compared the workspace baseline against itself 1ms later and captured 0 files; now snapshots up to 40 most-recently-modified project files cleanly within a 512 KB budget.
- **Session Resume File List (`cli-relay resume`)**: Fixed `resumeSavedSession` passing hardcoded `changedFiles: []` into argv bootstrap prompts; now preserves `StepRecord.changedFiles` merged with live Git dirty files.
- **Git Rename Path Parsing**: Fixed `git status --short` rename lines (`R  old.ts -> new.ts`) extracting the clean destination path instead of raw arrow text.
- **Strict `--` & Forwarded Argument Parsing (`src/cli.ts`)**: Stopped parsing `cli-relay` options once `--` or the wrapped target CLI/prompt begins so forwarded flags are never stripped.

## [1.1.0] - 2026-12-28

### Added
- **5 New Built-in Mainstream AI CLIs (7 → 12 total)**: Added `qwen` (Qwen Code CLI), `cursor-agent` (Cursor CLI), `cline` (Cline CLI), `goose` (Block Goose CLI), and `kiro` (AWS Kiro CLI) for out-of-the-box any-to-any handoffs.
- **CLI-to-IDE / Web AI Clipboard Handoff (`[c]` & `--copy`)**: Added zero-dependency cross-platform UTF-8 clipboard support (`src/clipboard.ts`). Press `c` in the interactive switch menu or run `cli-relay handoff --copy` / `cli-relay sessions export [id] --copy` to paste complete redacted context straight into Cursor, Windsurf, ChatGPT Web, or Claude.ai.
- **0-Token Smart Breakpoint Digest (`## 0. 断点速览`)**: Automatically captures current Git branch (`gitBranch`), extracts recent build/test error hints (`error TS...`, `AssertionError`, `FAIL ...`), and includes the last 25 terminal lines at the top of `handoff-N.md` so receiving CLIs understand the exact stopping point immediately.
- **Ergonomic CLI Management Commands**:
  - `cli-relay config set <key> <value>` with strict Zod validation;
  - `cli-relay adapters [list]` showing all 12 built-in + custom adapters and delivery protocols;
  - `cli-relay sessions export [id] [--copy]`;
  - `cli-relay stats [--json]` local 0-token handoff analytics.
- **Smart Shortcut Working Directory**: Running `cli-relay shortcut create` from inside the `cli-relay` repo without `--cwd` now defaults to the user's home directory instead of opening shortcuts inside the tool's source folder.

### Performance & Fixes
- **Instant Desktop Shortcut Startup (100× faster in Home/Non-Git dirs)**: Fixed a real-world launch lag where double-clicking a desktop shortcut opening in the user's home directory (`~` / `C:\Users\<Name>`) recursively hashed up to 4,000 files in `AppData`/system folders before launching the CLI. Broad user/system root folders now skip deep non-Git scanning (< 50 ms startup), normal non-Git project scans use metadata-only `statSync` with an 800 ms deadline, and interactive sessions print instant startup feedback immediately.

## [1.0.0] - 2026-12-26

### Added
- **Transparent ConPTY / PTY Wrapper (`cli-relay wrap`)**: Powered by prebuilt `@lydell/node-pty` N-API binaries (Windows, macOS, Linux; zero C++ build toolchain required).
- **7 Built-in AI CLIs + Custom JSON Extensibility**: `codex`, `agy` (Google Antigravity), `claude` (Claude Code), `gemini`, `opencode`, `aider`, `copilot`, plus `~/.cli-relay/adapters.json` for adding any custom CLI without touching source code.
- **Non-Disruptive Quota Monitoring**:
  - Pre-run low-quota check (`≤ 10%` configurable) with fast single-CLI probe and TTL cache.
  - Non-blocking background `QuotaPoller` + passive PTY output observer (OSC 9 & OS desktop notifications; never pauses or kills active work).
  - Real-time HTTP 429 / usage-limit exhaustion detection + `Ctrl+]` (or `Ctrl+\`) manual safe switch hotkey.
- **Complete 0-Token Handoff Bundles**: Captures original task, captured interactive user prompts, full Git diff (staged, unstaged, session commits, UTF-8/CJK untracked files, binary skipping) or non-Git file delta, and disk-streamed ANSI-stripped logs with 11-class ReDoS-safe secret redaction.
- **Zero-Harm Desktop Shortcuts (`cli-relay shortcut create | remove`)**: Creates isolated `<CLI> (Relay)` shortcuts with `--pause-on-exit` without touching original shortcuts or OS registries.
- **Full CLI Suite**: `init`, `doctor`, `status`, `wrap`, `run`, `handoff`, `resume`, `watch`, `shortcut`, `config`, `sessions` (`list | show | clean`).
- **Windows Hardening**: Automatic npm `.cmd` shim unwrapping for both native `.exe` (e.g., Claude Code) and Node `.js` CLIs, avoiding Node 22/24 `spawn EINVAL`, plus single-line Windows argv bootstrap protection.
- **26 Automated Tests**: Full offline verification suite across ConPTY end-to-end handoffs, shortcuts, snapshots, quota probes, ReDoS performance, and CLI subcommands.
