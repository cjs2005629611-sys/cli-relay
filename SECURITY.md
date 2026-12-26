# Security Policy

## Architecture Guarantees

`cli-relay` is designed around a **zero-harm, local-only** security boundary:

- **No privilege escalation**: Runs strictly as a standard unprivileged user process (no UAC/sudo, no kernel drivers, no Windows Registry writes).
- **No credential scraping**: Never reads CLI login/token files (`auth.json`, OS keychains, browser cookies).
- **No external telemetry**: Makes zero outbound network calls of its own (only invokes a CLI's own read-only status command such as `agy usage --json` when configured).
- **Automatic secret redaction**: Masks 11 classes of common credentials (Bearer tokens, JWTs, API keys, AWS keys, GitHub tokens, Slack tokens, PEM private keys, `password=`/`api_key=`, URL basic auth) using linear-time ($O(N)$) ReDoS-safe regular expressions before writing `prompt.md`, `diff.patch`, `step-N.clean.log`, or `handoff-N.md`.
- **Safe command spawning**: Unwraps Windows npm `.cmd` shims directly to `.exe`/Node `.js` without `shell: true`, preventing command-injection vulnerabilities.

## Reporting a Vulnerability

If you discover a security vulnerability (such as secret leakage, command injection, or path traversal), please open a [GitHub Security Advisory](https://github.com/cjs2005629611-sys/cli-relay/security/advisories/new) rather than posting exploit details in a public issue. We will respond promptly and coordinate a fix.
