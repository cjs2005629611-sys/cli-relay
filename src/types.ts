import { z } from "zod";

export const CliIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/, "CLI ID 仅允许字母数字和 ._-");

export const DeliveryModeSchema = z.enum([
  "positional",
  "flag",
  "stdin",
  "file-flag",
]);
export type DeliveryMode = z.infer<typeof DeliveryModeSchema>;

export const QuotaProbeConfigSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("agy-json"),
      group: z.string().trim().min(1).max(80).optional(),
      timeoutMs: z.number().int().min(1000).max(30000).default(10000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("codex-rollout"),
      sessionsDir: z.string().trim().min(1).optional(),
      maxAgeMinutes: z.number().int().min(1).max(10080).default(360),
    })
    .strict(),
  z
    .object({
      kind: z.literal("command-json"),
      command: z.string().trim().min(1),
      args: z.array(z.string()).default([]),
      remainingPath: z.string().trim().min(1).optional(),
      usedPath: z.string().trim().min(1).optional(),
      fractionScale: z.boolean().default(false),
      resetAtPath: z.string().trim().min(1).optional(),
      timeoutMs: z.number().int().min(1000).max(30000).default(10000),
    })
    .strict()
    .refine(
      (x) => Boolean(x.remainingPath || x.usedPath),
      "command-json 探针需指定 remainingPath 或 usedPath",
    ),
  z
    .object({
      kind: z.literal("command-regex"),
      command: z.string().trim().min(1),
      args: z.array(z.string()).default([]),
      remainingRegex: z.string().min(1).optional(),
      usedRegex: z.string().min(1).optional(),
      timeoutMs: z.number().int().min(1000).max(30000).default(10000),
    })
    .strict()
    .refine(
      (x) => Boolean(x.remainingRegex || x.usedRegex),
      "command-regex 探针需指定 remainingRegex 或 usedRegex",
    ),
  z
    .object({
      kind: z.literal("none"),
    })
    .strict(),
]);
export type QuotaProbeConfig = z.infer<typeof QuotaProbeConfigSchema>;

export const LaunchSpecSchema = z
  .object({
    baseArgs: z.array(z.string()).default([]),
    delivery: DeliveryModeSchema.default("positional"),
    promptFlag: z.string().trim().min(1).optional(),
    fileFlag: z.string().trim().min(1).optional(),
    stdinMarker: z.string().trim().min(1).optional(),
    cwdFlag: z.string().trim().min(1).optional(),
  })
  .strict();
export type LaunchSpec = z.infer<typeof LaunchSpecSchema>;

export const AdapterDefinitionSchema = z
  .object({
    id: CliIdSchema,
    displayName: z.string().trim().min(1).max(60),
    command: z.string().trim().min(1).max(260),
    winNpmPackageBin: z.string().trim().min(1).max(260).optional(),
    versionArgs: z.array(z.string()).default(["--version"]),
    interactive: LaunchSpecSchema,
    headless: LaunchSpecSchema.optional(),
    exhaustionPatterns: z.array(z.string().min(1)).default([]),
    liveQuotaPatterns: z
      .array(
        z
          .object({
            regex: z.string().min(1),
            kind: z.enum(["remaining", "used"]),
          })
          .strict(),
      )
      .default([]),
    quotaProbe: QuotaProbeConfigSchema.default({ kind: "none" }),
    notes: z.string().max(400).optional(),
  })
  .strict();
export type AdapterDefinition = z.infer<typeof AdapterDefinitionSchema>;

export const CustomAdaptersFileSchema = z
  .object({
    adapters: z.array(AdapterDefinitionSchema).max(64).default([]),
  })
  .strict();
export type CustomAdaptersFile = z.infer<typeof CustomAdaptersFileSchema>;

export const RelayConfigSchema = z
  .object({
    language: z.enum(["auto", "zh", "en"]).default("auto"),
    lowQuotaThresholdPercent: z.number().min(1).max(95).default(10),
    quotaPollIntervalSec: z.number().int().min(10).max(3600).default(45),
    quotaCacheTtlSec: z.number().int().min(5).max(1800).default(30),
    preferredOrder: z
      .array(CliIdSchema)
      .default([
        "codex",
        "agy",
        "claude",
        "gemini",
        "qwen",
        "cursor-agent",
        "opencode",
        "aider",
        "copilot",
        "cline",
        "goose",
        "kiro",
      ]),
    hotkeySwitch: z.enum(["ctrl+]", "ctrl+\\"]).default("ctrl+]"),
    desktopNotifications: z.boolean().default(true),
    maxHopsPerSession: z.number().int().min(1).max(20).default(8),
    redactSecretsInLogs: z.boolean().default(true),
    /** Max chars passed directly as CLI positional/flag arg on Windows before referencing handoff file */
    maxInlinePromptChars: z.number().int().min(500).max(20000).default(3200),
    /** Max size per untracked file embedded in diff.patch (larger files are listed by path, never crashed) */
    maxUntrackedFileBytes: z.number().int().min(4096).max(5_000_000).default(524_288),
  })
  .strict();
export type RelayConfig = z.infer<typeof RelayConfigSchema>;

export interface QuotaBucket {
  label: string;
  remainingPercent: number;
  resetAt?: string | null;
}

export interface QuotaReading {
  cliId: string;
  status: "known" | "unknown" | "probe_error";
  remainingPercent: number | null;
  windowLabel?: string | null;
  resetAt?: string | null;
  buckets?: QuotaBucket[];
  source: string;
  checkedAt: number;
  error?: string;
}

export interface DetectedAdapter {
  adapter: AdapterDefinition;
  installed: boolean;
  resolvedCommand: string | null;
  resolvedPrefixArgs: string[];
  quota: QuotaReading;
}

export interface ExhaustionMatch {
  exhausted: boolean;
  reason: string;
  matchedLine?: string;
  resetHint?: string | null;
}

export interface StepRecord {
  step: number;
  cliId: string;
  mode: "interactive" | "headless";
  startedAt: string;
  endedAt: string;
  exitCode: number | null;
  outcome:
    | "completed"
    | "exhausted"
    | "user_hotkey_switch"
    | "user_abort"
    | "error";
  exhaustionReason?: string;
  rawLogPath: string;
  cleanLogPath: string;
  diffPath: string;
  handoffPath?: string;
  changedFilesCount: number;
  changedFiles?: string[];
}

export interface RelaySession {
  id: string;
  cwd: string;
  projectSlug: string;
  sessionDir: string;
  originalPrompt: string;
  createdAt: string;
  updatedAt: string;
  status: "active" | "completed" | "paused_for_resume" | "aborted";
  steps: StepRecord[];
  latestHandoffPath?: string;
}
