# Contributing to `cli-relay`

Thank you for your interest in contributing to `cli-relay`! Contributions of all kinds — bug fixes, new AI CLI adapters, quota probes, documentation improvements, and cross-platform testing — are warmly welcomed.

## Core Design Principles

Before submitting a PR, please keep these invariants intact:

1. **Zero-Harm Guarantee**: Never modify OS registries, system PATH, user original shortcuts, or user repositories.
2. **0-Token Local Handoff**: Never introduce mandatory LLM calls inside the relay runner itself.
3. **Human-in-the-Loop**: Never silently switch CLIs behind the user's back; always present an explicit selection prompt.
4. **Honest Telemetry**: Never fabricate remaining quota percentages; return `status: "unknown"` when no verified read-only source exists.
5. **No Credential Access**: Never read private auth files (`auth.json`, keychains, `.env` secrets).

## Local Development

```bash
git clone https://github.com/cjs2005629611-sys/cli-relay.git
cd cli-relay
npm install
npm test
```

## Adding a Built-In CLI Adapter

1. Add the adapter entry in `src/adapters.ts` following `AdapterDefinitionSchema` (`src/types.ts`).
2. Verify the real CLI's `--help` flags for both `interactive` and `headless` delivery (`positional`, `flag`, `stdin`, or `file-flag`).
3. Add tight, false-positive-resistant `exhaustionPatterns` (never match generic compiler/network errors).
4. Add unit tests in `test/adapters.test.js` and `test/quota.test.js`.
5. Run `npm test` and confirm all tests pass.

> Tip: You can also test any new adapter locally without editing source code by adding it to `~/.cli-relay/adapters.json` first!
