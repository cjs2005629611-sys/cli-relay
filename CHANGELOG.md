# Changelog

All notable changes to `cli-relay` are documented in this file.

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
