import { existsSync, readFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join } from "node:path";
import {
  AdapterDefinitionSchema,
  type AdapterDefinition,
  type LaunchSpec,
} from "./types.js";
import { loadCustomAdapters } from "./config.js";

/**
 * Common exhaustion patterns shared across virtually all LLM coding CLIs.
 * Intentionally excludes generic compiler/runtime/network-DNS errors so normal bugs never trigger a handoff.
 */
export const COMMON_EXHAUSTION_PATTERNS: readonly string[] = [
  "\\bHTTP\\s*429\\b",
  "\\bstatus(?:\\s*code)?\\s*[:=]?\\s*429\\b",
  "\\b429\\s+Too\\s+Many\\s+Requests\\b",
  "\\bToo\\s+Many\\s+Requests\\b",
  "\\bRateLimitError\\b",
  "\\brate[\\s_-]?limit(?:\\s+exceeded|\\s+reached|\\s+error|\\s+hit)\\b",
  "(?:error|failed|blocked|rejected|throttled).*\\brate[\\s_-]?limit",
  "\\busage\\s+limit(?:\\s+(?:reached|exceeded|hit))\\b",
  "\\bquota(?:\\s+(?:exceeded|exhausted|limit\\s+reached|depleted))\\b",
  "\\binsufficient_quota\\b",
  "\\bRESOURCE_EXHAUSTED\\b",
  "\\bexceeded\\s+your\\s+current\\s+quota\\b",
  "\\bhit\\s+(?:your|the)\\s+(?:5-hour|weekly|daily|usage|session|plan)?\\s*limit\\b",
  "\\bout\\s+of\\s+(?:credits|quota|usage)\\b",
  "\\bcredit\\s+balance\\s+is\\s+too\\s+low\\b",
  "额度(?:已用尽|已耗尽|用完|达到上限)",
  "(?:触发|达到|超出)(?:使用|频率|速率|配额)限制",
  "请稍后再试.*(?:限流|额度|配额)",
];

const BUILTIN_ADAPTERS_RAW: AdapterDefinition[] = [
  {
    id: "codex",
    displayName: "Codex CLI (OpenAI)",
    command: "codex",
    winNpmPackageBin: "@openai/codex/bin/codex.js",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "positional",
      cwdFlag: "-C",
    },
    headless: {
      baseArgs: ["exec", "--skip-git-repo-check", "--color", "never"],
      delivery: "stdin",
      stdinMarker: "-",
      cwdFlag: "-C",
    },
    exhaustionPatterns: [
      "You've hit your usage limit",
      "usage_limit_reached",
      "purchase more credits",
      "try again at\\s+\\d{1,2}:\\d{2}",
    ],
    liveQuotaPatterns: [
      { regex: "5h\\s+limit\\s*[:：]\\s*(\\d+(?:\\.\\d+)?)%\\s*(?:left|remaining)", kind: "remaining" },
      { regex: "weekly\\s+limit\\s*[:：]\\s*(\\d+(?:\\.\\d+)?)%\\s*(?:left|remaining)", kind: "remaining" },
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+remaining", kind: "remaining" },
    ],
    quotaProbe: {
      kind: "codex-rollout",
      maxAgeMinutes: 360,
    },
    notes: "OpenAI Codex CLI（支持本地 rollout 遥测余量读取与 429/usage limit 实时识别）",
  },
  {
    id: "agy",
    displayName: "Antigravity CLI (Google)",
    command: "agy",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "--prompt-interactive",
    },
    headless: {
      baseArgs: ["--output-format", "text"],
      delivery: "flag",
      promptFlag: "--print",
    },
    exhaustionPatterns: [
      "quota\\s+exhausted",
      "RESOURCE_EXHAUSTED",
      "model\\s+quota\\s+limit",
      "AI\\s+credits\\s+exhausted",
    ],
    liveQuotaPatterns: [
      { regex: "(?:Five\\s+Hour|Weekly)\\s+Limit\\s+Remaining\\s+(\\d+(?:\\.\\d+)?)%", kind: "remaining" },
    ],
    quotaProbe: {
      kind: "agy-json",
      timeoutMs: 12000,
    },
    notes: "Google Antigravity CLI（原生通过 `agy usage --json` 0 Token 读取官方实时余量）",
  },
  {
    id: "claude",
    displayName: "Claude Code (Anthropic)",
    command: "claude",
    winNpmPackageBin: "@anthropic-ai/claude-code/cli.js",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "positional",
    },
    headless: {
      baseArgs: ["-p"],
      delivery: "stdin",
    },
    exhaustionPatterns: [
      "Claude\\s+(?:AI\\s+)?usage\\s+limit\\s+reached",
      "5-hour\\s+limit\\s+reached",
      "weekly\\s+limit\\s+reached",
      "Your\\s+limit\\s+will\\s+reset",
      "overloaded_error",
    ],
    liveQuotaPatterns: [
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+of\\s+(?:5h|weekly|session)\\s+limit\\s+used", kind: "used" },
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+(?:quota\\s+)?remaining", kind: "remaining" },
    ],
    quotaProbe: { kind: "none" },
    notes: "Anthropic Claude Code CLI",
  },
  {
    id: "gemini",
    displayName: "Gemini CLI (Google)",
    command: "gemini",
    winNpmPackageBin: "@google/gemini-cli/dist/index.js",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-i",
    },
    headless: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-p",
    },
    exhaustionPatterns: [
      "RESOURCE_EXHAUSTED",
      "Quota\\s+exceeded\\s+for\\s+quota\\s+metric",
      "daily\\s+request\\s+limit",
    ],
    liveQuotaPatterns: [
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+remaining", kind: "remaining" },
    ],
    quotaProbe: { kind: "none" },
    notes: "Google Gemini CLI",
  },
  {
    id: "opencode",
    displayName: "OpenCode CLI",
    command: "opencode",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "--prompt",
    },
    headless: {
      baseArgs: ["run"],
      delivery: "positional",
    },
    exhaustionPatterns: [
      "RateLimitError",
      "provider\\s+rate\\s+limit",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "OpenCode 开源编程 CLI",
  },
  {
    id: "aider",
    displayName: "Aider CLI",
    command: "aider",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "file-flag",
      fileFlag: "--message-file",
    },
    headless: {
      baseArgs: ["--yes-always"],
      delivery: "file-flag",
      fileFlag: "--message-file",
    },
    exhaustionPatterns: [
      "litellm\\.RateLimitError",
      "RateLimitError",
      "exceeded\\s+quota",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "Aider AI 结对编程 CLI（原生支持 --message-file 完整读取交接单）",
  },
  {
    id: "copilot",
    displayName: "GitHub Copilot CLI",
    command: "copilot",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-i",
    },
    headless: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-p",
    },
    exhaustionPatterns: [
      "premium\\s+requests?\\s+(?:limit|quota)",
      "monthly\\s+allowance\\s+(?:reached|exhausted)",
      "secondary\\s+rate\\s+limit",
    ],
    liveQuotaPatterns: [
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+(?:premium\\s+)?remaining", kind: "remaining" },
    ],
    quotaProbe: { kind: "none" },
    notes: "GitHub Copilot CLI",
  },
  {
    id: "qwen",
    displayName: "Qwen Code CLI (Alibaba)",
    command: "qwen",
    winNpmPackageBin: "@qwen-code/qwen-code/dist/index.js",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-i",
    },
    headless: {
      baseArgs: [],
      delivery: "flag",
      promptFlag: "-p",
    },
    exhaustionPatterns: [
      "Throttling\\.RateQuota",
      "daily\\s+quota\\s+exceeded",
      "free\\s+tier\\s+limit",
    ],
    liveQuotaPatterns: [
      { regex: "(\\d+(?:\\.\\d+)?)%\\s+remaining", kind: "remaining" },
    ],
    quotaProbe: { kind: "none" },
    notes: "通义千问 Qwen Code CLI（开源终端编程智能体）",
  },
  {
    id: "cursor-agent",
    displayName: "Cursor CLI (cursor-agent)",
    command: "cursor-agent",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "positional",
    },
    headless: {
      baseArgs: ["-p"],
      delivery: "positional",
    },
    exhaustionPatterns: [
      "usage\\s+limit\\s+reached",
      "fast\\s+requests?\\s+(?:limit|exhausted)",
      "monthly\\s+usage\\s+limit",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "Cursor 官方终端代理 CLI",
  },
  {
    id: "cline",
    displayName: "Cline CLI",
    command: "cline",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: [],
      delivery: "positional",
    },
    headless: {
      baseArgs: ["-y"],
      delivery: "positional",
    },
    exhaustionPatterns: [
      "insufficient\\s+credits",
      "credit\\s+limit\\s+reached",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "Cline 开源编程 CLI",
  },
  {
    id: "goose",
    displayName: "Goose CLI (Block)",
    command: "goose",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: ["session"],
      delivery: "flag",
      promptFlag: "--text",
    },
    headless: {
      baseArgs: ["run"],
      delivery: "flag",
      promptFlag: "-t",
    },
    exhaustionPatterns: [
      "RateLimitError",
      "provider\\s+quota\\s+exceeded",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "Block 开源终端 AI Agent Goose CLI",
  },
  {
    id: "kiro",
    displayName: "Kiro CLI (AWS)",
    command: "kiro-cli",
    versionArgs: ["--version"],
    interactive: {
      baseArgs: ["chat"],
      delivery: "positional",
    },
    headless: {
      baseArgs: ["chat", "--no-interactive"],
      delivery: "positional",
    },
    exhaustionPatterns: [
      "ThrottlingException",
      "monthly\\s+limit\\s+reached",
      "ServiceQuotaExceededException",
    ],
    liveQuotaPatterns: [],
    quotaProbe: { kind: "none" },
    notes: "AWS Kiro CLI（原 Amazon Q Developer CLI）",
  },
];

export function getBuiltinAdapters(): AdapterDefinition[] {
  return BUILTIN_ADAPTERS_RAW.map((a) => AdapterDefinitionSchema.parse(a));
}

/**
 * Load all adapters: built-ins merged with user custom overrides from ~/.cli-relay/adapters.json.
 * Custom adapter with the same `id` cleanly overrides built-in config!
 */
export function loadAllAdapters(
  relayHome?: string,
  extraAdapters: AdapterDefinition[] = [],
): AdapterDefinition[] {
  const map = new Map<string, AdapterDefinition>();
  for (const a of getBuiltinAdapters()) map.set(a.id, a);
  for (const a of loadCustomAdapters(relayHome)) map.set(a.id, a);
  for (const a of extraAdapters) map.set(a.id, AdapterDefinitionSchema.parse(a));
  return [...map.values()];
}

export function getAdapterById(
  id: string,
  relayHome?: string,
  extraAdapters: AdapterDefinition[] = [],
): AdapterDefinition | undefined {
  return loadAllAdapters(relayHome, extraAdapters).find((a) => a.id === id);
}

export interface ResolvedExecutable {
  found: boolean;
  command: string;
  prefixArgs: string[];
  originalPath: string | null;
}

/**
 * Inspect a Windows npm `.cmd` shim and unwrap its underlying native `.exe` or Node `.js` target.
 * Prevents Node 22+/24 `spawn EINVAL` on `.cmd` shims (CVE-2024-27980) without requiring `shell: true`!
 */
export function unwrapWindowsCmdShim(
  cmdPath: string,
): { command: string; prefixArgs: string[]; originalPath: string } | null {
  try {
    const text = readFileSync(cmdPath, "utf8");
    const baseDir = dirname(cmdPath);

    // 1. Direct native binary shim, e.g. `"%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe" %*`
    const exeMatch = text.match(/"%dp0%\\([^"]+\.exe)"/i);
    if (exeMatch) {
      const targetExe = join(baseDir, ...exeMatch[1].split(/[\\/]+/));
      if (existsSync(targetExe)) {
        return { command: targetExe, prefixArgs: [], originalPath: targetExe };
      }
    }

    // 2. Node JS shim, e.g. `"%_prog%" "%dp0%\node_modules\@openai\codex\bin\codex.js" %*`
    const jsMatch = text.match(/"%dp0%\\([^"]+\.(?:js|mjs|cjs))"/i);
    if (jsMatch) {
      const targetJs = join(baseDir, ...jsMatch[1].split(/[\\/]+/));
      if (existsSync(targetJs)) {
        return {
          command: process.execPath,
          prefixArgs: [targetJs],
          originalPath: targetJs,
        };
      }
    }
  } catch {
    // ignore unreadable shims and fall back to original path
  }
  return null;
}

/**
 * Cross-platform executable resolver.
 * On Windows, resolves `.exe` / `.cmd` / `.bat` on PATH and unwraps npm `.cmd` shims
 * into direct `.exe` or `node <entry.js>` invocations (safe from shell injection & CVE-2024-27980 EINVAL).
 */
export function resolveExecutable(
  adapter: Pick<AdapterDefinition, "command" | "winNpmPackageBin">,
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): ResolvedExecutable {
  const cmd = adapter.command;
  const isWin = platform === "win32";

  // 1. Direct absolute or relative path containing separator
  if (isAbsolute(cmd) || cmd.includes("/") || cmd.includes("\\")) {
    if (!existsSync(cmd)) {
      return { found: false, command: cmd, prefixArgs: [], originalPath: null };
    }
    if (cmd.toLowerCase().endsWith(".js") || cmd.toLowerCase().endsWith(".mjs")) {
      return {
        found: true,
        command: process.execPath,
        prefixArgs: [cmd],
        originalPath: cmd,
      };
    }
    if (isWin && cmd.toLowerCase().endsWith(".cmd")) {
      const unwrapped = unwrapWindowsCmdShim(cmd);
      if (unwrapped) return { found: true, ...unwrapped };
    }
    return { found: true, command: cmd, prefixArgs: [], originalPath: cmd };
  }

  // 2. On Windows, check global npm JS bin directly when declared (avoids .cmd shim issues!)
  if (isWin && adapter.winNpmPackageBin) {
    const appData = env.APPDATA ?? process.env.APPDATA;
    if (appData) {
      const jsPath = join(appData, "npm", "node_modules", adapter.winNpmPackageBin);
      if (existsSync(jsPath)) {
        return {
          found: true,
          command: process.execPath,
          prefixArgs: [jsPath],
          originalPath: jsPath,
        };
      }
    }
  }

  // 3. Search PATH
  const pathVal = env.PATH ?? env.Path ?? "";
  const dirs = pathVal.split(delimiter).filter(Boolean);
  const exts = isWin
    ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .filter(Boolean)
        .map((e) => e.toLowerCase())
    : [""];

  const hasExt = isWin && Boolean(extname(cmd));
  const candidateNames = hasExt ? [cmd] : exts.map((e) => cmd + e);

  for (const dir of dirs) {
    for (const name of candidateNames) {
      const full = join(dir, name);
      if (existsSync(full)) {
        if (isWin && full.toLowerCase().endsWith(".cmd")) {
          if (adapter.winNpmPackageBin) {
            const siblingJs = join(
              dirname(full),
              "node_modules",
              adapter.winNpmPackageBin,
            );
            if (existsSync(siblingJs)) {
              return {
                found: true,
                command: process.execPath,
                prefixArgs: [siblingJs],
                originalPath: siblingJs,
              };
            }
          }
          const unwrapped = unwrapWindowsCmdShim(full);
          if (unwrapped) return { found: true, ...unwrapped };
        }
        return {
          found: true,
          command: full,
          prefixArgs: [],
          originalPath: full,
        };
      }
    }
  }

  return { found: false, command: cmd, prefixArgs: [], originalPath: null };
}

export interface BuiltLaunchArgs {
  command: string;
  args: string[];
  stdinPayload?: string;
}

/**
 * Build final command, argv, and optional stdin payload for launching any adapter
 * in either interactive or headless mode, cleanly injecting optional prompt or handoff file.
 */
export function buildLaunchArgs(params: {
  adapter: AdapterDefinition;
  resolved: ResolvedExecutable;
  mode: "interactive" | "headless";
  cwd: string;
  prompt?: string;
  handoffFilePath?: string;
  extraArgs?: string[];
}): BuiltLaunchArgs {
  const { adapter, resolved, mode, cwd, prompt, handoffFilePath, extraArgs = [] } =
    params;
  const spec: LaunchSpec =
    mode === "headless" && adapter.headless
      ? adapter.headless
      : adapter.interactive;

  const args: string[] = [...resolved.prefixArgs, ...spec.baseArgs];
  if (spec.cwdFlag) {
    args.push(spec.cwdFlag, cwd);
  }
  if (extraArgs.length > 0) {
    args.push(...extraArgs);
  }

  let stdinPayload: string | undefined;
  if (prompt || handoffFilePath) {
    if (spec.delivery === "file-flag" && spec.fileFlag && handoffFilePath) {
      args.push(spec.fileFlag, handoffFilePath);
    } else if (spec.delivery === "stdin") {
      if (spec.stdinMarker) args.push(spec.stdinMarker);
      stdinPayload = prompt ?? "";
    } else if (spec.delivery === "flag" && spec.promptFlag && prompt) {
      args.push(spec.promptFlag, prompt);
    } else if (prompt) {
      args.push(prompt);
    }
  }

  return {
    command: resolved.command,
    args,
    stdinPayload,
  };
}
