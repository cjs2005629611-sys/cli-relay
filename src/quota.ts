import { spawn } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  COMMON_EXHAUSTION_PATTERNS,
  resolveExecutable,
} from "./adapters.js";
import { getQuotaCachePath } from "./config.js";
import { cleanTranscript } from "./sanitize.js";
import type {
  AdapterDefinition,
  ExhaustionMatch,
  QuotaBucket,
  QuotaReading,
} from "./types.js";

function runReadOnlyCommand(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const isWinBatch =
      process.platform === "win32" && /\.(?:cmd|bat)$/i.test(command);
    const spawnCmd = isWinBatch ? process.env.ComSpec || "cmd.exe" : command;
    const spawnArgs = isWinBatch ? ["/d", "/c", command, ...args] : args;
    const child = spawn(spawnCmd, spawnArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve({ stdout, stderr, exitCode: child.exitCode });
    };
    const timer = setTimeout(() => {
      child.kill();
      done(Error("quota_probe_timeout"));
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < 512_000) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 65_536) stderr += d.toString("utf8");
    });
    child.on("error", (err) => done(err));
    child.on("close", () => done());
  });
}

/**
 * Parse real Google Antigravity CLI `agy usage --json` (or fallback tab-separated text).
 * Zero tokens consumed. Returns tightest active bucket and exact reset_time.
 */
export function parseAgyUsageOutput(
  raw: string,
  cliId: string,
  opts: { group?: string; now?: number } = {},
): QuotaReading {
  const now = opts.now ?? Date.now();
  const trimmed = raw.trim();

  // 1. Primary structured JSON path (`agy usage --json`)
  const jsonStart = trimmed.indexOf("{");
  const jsonEnd = trimmed.lastIndexOf("}");
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as {
        status?: string;
        command?: {
          data?: {
            groups?: Array<{
              name?: string;
              buckets?: Array<{
                id?: string;
                name?: string;
                window?: string;
                remaining_fraction?: number;
                reset_time?: string;
              }>;
            }>;
          };
        };
      };
      const groups = parsed.command?.data?.groups;
      if (Array.isArray(groups) && groups.length > 0) {
        const filteredGroups = opts.group
          ? groups.filter((g) =>
              (g.name ?? "").toLowerCase().includes(opts.group!.toLowerCase()),
            )
          : groups;
        const targetGroups = filteredGroups.length > 0 ? filteredGroups : groups;
        const buckets: QuotaBucket[] = [];
        for (const g of targetGroups) {
          for (const b of g.buckets ?? []) {
            if (
              typeof b.remaining_fraction === "number" &&
              Number.isFinite(b.remaining_fraction)
            ) {
              const pct = Number(
                Math.max(0, Math.min(100, b.remaining_fraction * 100)).toFixed(1),
              );
              buckets.push({
                label: `${g.name ?? "default"} / ${b.name ?? b.window ?? b.id ?? "window"}`,
                remainingPercent: pct,
                resetAt: b.reset_time ?? null,
              });
            }
          }
        }
        if (buckets.length > 0) {
          const tightest = [...buckets].sort(
            (a, b) => a.remainingPercent - b.remainingPercent,
          )[0];
          return {
            cliId,
            status: "known",
            remainingPercent: tightest.remainingPercent,
            windowLabel: tightest.label,
            resetAt: tightest.resetAt ?? null,
            buckets,
            source: "agy-usage-json",
            checkedAt: now,
          };
        }
      }
    } catch {
      // fall through to tab-separated text parser
    }
  }

  // 2. Fallback tab-separated text (`Gemini Models\tFive Hour Limit Remaining\t93%\t2026-...`)
  const buckets: QuotaBucket[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const parts = line.split("\t").map((s) => s.trim());
    if (parts.length < 3) continue;
    if (
      opts.group &&
      !parts[0].toLowerCase().includes(opts.group.toLowerCase())
    ) {
      continue;
    }
    const pctMatch = parts[2].match(/^(\d+(?:\.\d+)?)%$/);
    if (!pctMatch) continue;
    buckets.push({
      label: `${parts[0]} / ${parts[1]}`,
      remainingPercent: Number(pctMatch[1]),
      resetAt: parts[3] || null,
    });
  }
  if (buckets.length > 0) {
    const tightest = [...buckets].sort(
      (a, b) => a.remainingPercent - b.remainingPercent,
    )[0];
    return {
      cliId,
      status: "known",
      remainingPercent: tightest.remainingPercent,
      windowLabel: tightest.label,
      resetAt: tightest.resetAt ?? null,
      buckets,
      source: "agy-usage-text",
      checkedAt: now,
    };
  }

  return {
    cliId,
    status: "unknown",
    remainingPercent: null,
    source: "agy-usage",
    checkedAt: now,
    error: "无法解析 agy usage 输出",
  };
}

function collectRecentJsonlFiles(
  rootDir: string,
  maxFiles = 15,
): Array<{ path: string; mtimeMs: number }> {
  const found: Array<{ path: string; mtimeMs: number }> = [];
  if (!existsSync(rootDir)) return found;

  const walk = (dir: string, depth: number) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && ent.name.endsWith(".jsonl")) {
        try {
          const st = statSync(full);
          found.push({ path: full, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  };
  walk(rootDir, 0);
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

interface CodexRateLimitWindow {
  used_percent?: number;
  percent_used?: number;
  remaining_percent?: number;
  window_minutes?: number;
  resets_at?: number | string;
}

function normalizeResetIso(raw: number | string | undefined): string | null {
  if (typeof raw === "string" && Number.isFinite(Date.parse(raw))) {
    return new Date(Date.parse(raw)).toISOString();
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

/**
 * Parse Codex CLI local rollout JSONL telemetry (`rate_limits` block).
 * Reads ONLY non-credential rollout telemetry files; NEVER touches auth.json.
 * Returns `unknown` if missing, null, expired, or older than maxAgeMinutes.
 */
export function parseCodexRolloutContent(
  content: string,
  cliId: string,
  now = Date.now(),
): QuotaReading | null {
  const lines = content.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes("rate_limits")) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      const payload =
        (obj.payload as Record<string, unknown> | undefined) ??
        (obj.msg as Record<string, unknown> | undefined) ??
        obj;
      const info = (payload.info as Record<string, unknown> | undefined) ?? payload;
      const rl = (info.rate_limits ?? payload.rate_limits ?? obj.rate_limits) as
        | {
            primary?: CodexRateLimitWindow | null;
            secondary?: CodexRateLimitWindow | null;
          }
        | null
        | undefined;
      if (!rl || typeof rl !== "object") continue;

      const buckets: QuotaBucket[] = [];
      for (const [slot, win] of [
        ["primary", rl.primary],
        ["secondary", rl.secondary],
      ] as const) {
        if (!win) continue;
        let remainingVal: number | null = null;
        if (typeof win.remaining_percent === "number" && Number.isFinite(win.remaining_percent)) {
          remainingVal = win.remaining_percent;
        } else if (typeof win.used_percent === "number" && Number.isFinite(win.used_percent)) {
          remainingVal = 100 - win.used_percent;
        } else if (typeof win.percent_used === "number" && Number.isFinite(win.percent_used)) {
          remainingVal = 100 - win.percent_used;
        }
        if (remainingVal === null) continue;
        const resetAt = normalizeResetIso(win.resets_at);
        // Ignore already-reset windows (they have refreshed!)
        if (resetAt && Date.parse(resetAt) <= now) continue;
        const remaining = Number(
          Math.max(0, Math.min(100, remainingVal)).toFixed(1),
        );
        const label = win.window_minutes
          ? `${Math.round(win.window_minutes / 60)}h (${slot})`
          : slot;
        buckets.push({ label, remainingPercent: remaining, resetAt });
      }
      if (buckets.length > 0) {
        const tightest = [...buckets].sort(
          (a, b) => a.remainingPercent - b.remainingPercent,
        )[0];
        return {
          cliId,
          status: "known",
          remainingPercent: tightest.remainingPercent,
          windowLabel: tightest.label,
          resetAt: tightest.resetAt ?? null,
          buckets,
          source: "codex-rollout-telemetry",
          checkedAt: now,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function readCodexRolloutQuota(
  cliId: string,
  opts: { sessionsDir?: string; maxAgeMinutes?: number; now?: number } = {},
): QuotaReading {
  const now = opts.now ?? Date.now();
  const maxAgeMs = (opts.maxAgeMinutes ?? 360) * 60_000;
  const sessionsDir =
    opts.sessionsDir ?? join(homedir(), ".codex", "sessions");
  const files = collectRecentJsonlFiles(sessionsDir, 15);
  for (const f of files) {
    if (now - f.mtimeMs > maxAgeMs) break;
    try {
      const content = readFileSync(f.path, "utf8");
      const reading = parseCodexRolloutContent(content, cliId, now);
      if (reading) return reading;
    } catch {
      continue;
    }
  }
  return {
    cliId,
    status: "unknown",
    remainingPercent: null,
    source: "codex-rollout-telemetry",
    checkedAt: now,
  };
}

function getByDottedPath(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const seg of dotted.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    if (Array.isArray(cur) && /^\d+$/.test(seg)) {
      cur = cur[Number(seg)];
    } else {
      cur = (cur as Record<string, unknown>)[seg];
    }
  }
  return cur;
}

/**
 * Probe live remaining quota for any adapter using its declared quotaProbe.
 * Never fabricates a percentage; returns status="unknown" or "probe_error" on missing data.
 */
export async function probeAdapterQuota(
  adapter: AdapterDefinition,
  opts: { now?: number; env?: Record<string, string | undefined> } = {},
): Promise<QuotaReading> {
  const now = opts.now ?? Date.now();
  const probe = adapter.quotaProbe;

  if (probe.kind === "none") {
    return {
      cliId: adapter.id,
      status: "unknown",
      remainingPercent: null,
      source: "none",
      checkedAt: now,
    };
  }

  if (probe.kind === "codex-rollout") {
    return readCodexRolloutQuota(adapter.id, {
      sessionsDir: probe.sessionsDir,
      maxAgeMinutes: probe.maxAgeMinutes,
      now,
    });
  }

  if (probe.kind === "agy-json") {
    const resolved = resolveExecutable(adapter, opts.env);
    if (!resolved.found) {
      return {
        cliId: adapter.id,
        status: "unknown",
        remainingPercent: null,
        source: "agy-usage-json",
        checkedAt: now,
        error: "CLI 未安装",
      };
    }
    try {
      const res = await runReadOnlyCommand(
        resolved.command,
        [...resolved.prefixArgs, "usage", "--json"],
        probe.timeoutMs,
      );
      if (res.exitCode !== 0 && !res.stdout.trim()) {
        return {
          cliId: adapter.id,
          status: "probe_error",
          remainingPercent: null,
          source: "agy-usage-json",
          checkedAt: now,
          error: cleanTranscript(res.stderr || "agy usage 非零退出").slice(0, 160),
        };
      }
      return parseAgyUsageOutput(res.stdout, adapter.id, {
        group: probe.group,
        now,
      });
    } catch (err) {
      return {
        cliId: adapter.id,
        status: "probe_error",
        remainingPercent: null,
        source: "agy-usage-json",
        checkedAt: now,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (probe.kind === "command-json") {
    const resolved = resolveExecutable({ command: probe.command }, opts.env);
    const cmd = resolved.found ? resolved.command : probe.command;
    try {
      const res = await runReadOnlyCommand(
        cmd,
        [...resolved.prefixArgs, ...probe.args],
        probe.timeoutMs,
      );
      const parsed = JSON.parse(res.stdout.trim());
      let remaining: number | null = null;
      if (probe.remainingPath) {
        const val = getByDottedPath(parsed, probe.remainingPath);
        if (typeof val === "number" && Number.isFinite(val)) {
          remaining = probe.fractionScale ? val * 100 : val;
        }
      } else if (probe.usedPath) {
        const val = getByDottedPath(parsed, probe.usedPath);
        if (typeof val === "number" && Number.isFinite(val)) {
          const usedPct = probe.fractionScale ? val * 100 : val;
          remaining = 100 - usedPct;
        }
      }
      if (remaining === null) {
        return {
          cliId: adapter.id,
          status: "unknown",
          remainingPercent: null,
          source: "command-json",
          checkedAt: now,
        };
      }
      const resetRaw = probe.resetAtPath
        ? getByDottedPath(parsed, probe.resetAtPath)
        : null;
      return {
        cliId: adapter.id,
        status: "known",
        remainingPercent: Number(
          Math.max(0, Math.min(100, remaining)).toFixed(1),
        ),
        resetAt: typeof resetRaw === "string" ? resetRaw : null,
        source: "command-json",
        checkedAt: now,
      };
    } catch (err) {
      return {
        cliId: adapter.id,
        status: "probe_error",
        remainingPercent: null,
        source: "command-json",
        checkedAt: now,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // command-regex
  const resolved = resolveExecutable({ command: probe.command }, opts.env);
  const cmd = resolved.found ? resolved.command : probe.command;
  try {
    const res = await runReadOnlyCommand(
      cmd,
      [...resolved.prefixArgs, ...probe.args],
      probe.timeoutMs,
    );
    const text = cleanTranscript(res.stdout + "\n" + res.stderr, false);
    let remaining: number | null = null;
    if (probe.remainingRegex) {
      const m = text.match(new RegExp(probe.remainingRegex, "i"));
      if (m && m[1] !== undefined && Number.isFinite(Number(m[1]))) {
        remaining = Number(m[1]);
      }
    } else if (probe.usedRegex) {
      const m = text.match(new RegExp(probe.usedRegex, "i"));
      if (m && m[1] !== undefined && Number.isFinite(Number(m[1]))) {
        remaining = 100 - Number(m[1]);
      }
    }
    if (remaining === null) {
      return {
        cliId: adapter.id,
        status: "unknown",
        remainingPercent: null,
        source: "command-regex",
        checkedAt: now,
      };
    }
    return {
      cliId: adapter.id,
      status: "known",
      remainingPercent: Number(Math.max(0, Math.min(100, remaining)).toFixed(1)),
      source: "command-regex",
      checkedAt: now,
    };
  } catch (err) {
    return {
      cliId: adapter.id,
      status: "probe_error",
      remainingPercent: null,
      source: "command-regex",
      checkedAt: now,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Passively extract live remaining percentage from terminal output of a running CLI.
 */
export function extractLiveQuotaFromOutput(
  adapter: AdapterDefinition,
  cleanChunk: string,
  now = Date.now(),
): QuotaReading | null {
  let lowest: number | null = null;
  for (const rule of adapter.liveQuotaPatterns) {
    const re = new RegExp(rule.regex, "gi");
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleanChunk)) !== null) {
      const n = Number(m[1]);
      if (!Number.isFinite(n) || n < 0 || n > 100) continue;
      const remaining = rule.kind === "remaining" ? n : 100 - n;
      if (lowest === null || remaining < lowest) lowest = remaining;
    }
  }
  if (lowest === null) return null;
  return {
    cliId: adapter.id,
    status: "known",
    remainingPercent: Number(lowest.toFixed(1)),
    source: "live-pty-output",
    checkedAt: now,
  };
}

/**
 * Classify whether output/exit indicates real quota exhaustion or HTTP 429 rate-limiting.
 * Never misclassifies Ctrl+C (exit 130) or ordinary build/test errors.
 */
export function detectExhaustion(
  adapter: AdapterDefinition,
  cleanText: string,
  exitCode: number | null = null,
): ExhaustionMatch {
  // User manual Ctrl+C (POSIX 130 or Windows STATUS_CONTROL_C_EXIT)
  if (exitCode === 130 || exitCode === -1073741510 || exitCode === 3221225786) {
    return { exhausted: false, reason: "user_interrupt" };
  }

  // Inspect tail window: when exitCode === 0, only check the very last 20 non-empty lines
  // so casual mention of a rate limit hours ago in coding prose never triggers on a clean exit!
  const tail = cleanText.length > 16384 ? cleanText.slice(-16384) : cleanText;
  const allNonEmpty = tail
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const inspected =
    exitCode === 0 ? allNonEmpty.slice(-20).reverse() : allNonEmpty.reverse();
  const patterns = [
    ...adapter.exhaustionPatterns,
    ...COMMON_EXHAUSTION_PATTERNS,
  ].map((p) => new RegExp(p, "i"));

  for (const line of inspected) {
    // Ignore obvious code/test diff lines starting with + or -
    if (
      /^[+-]\s*(?:const|let|var|function|import|export|if|return|\/\/|\*|assert|expect|test\()/.test(
        line,
      )
    ) {
      continue;
    }
    for (const re of patterns) {
      if (re.test(line)) {
        const resetMatch =
          line.match(/reset(?:s)?\s+(?:at|in)\s+([^.,;)\n]+)/i) ??
          line.match(/try\s+again\s+(?:at|in)\s+([^.,;)\n]+)/i);
        return {
          exhausted: true,
          reason: `检测到额度耗尽/限流信号: ${re.source}`,
          matchedLine: line.slice(0, 240),
          resetHint: resetMatch ? resetMatch[1].trim() : null,
        };
      }
    }
  }

  return { exhausted: false, reason: "no_exhaustion_signal" };
}

export function loadQuotaCache(
  relayHome?: string,
): Record<string, QuotaReading> {
  const path = getQuotaCachePath(relayHome);
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, QuotaReading>;
  } catch {
    return {};
  }
}

export function saveQuotaCache(
  cache: Record<string, QuotaReading>,
  relayHome?: string,
): void {
  const path = getQuotaCachePath(relayHome);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cache, null, 2) + "\n", "utf8");
}

export interface QuotaPollerOptions {
  adapter: AdapterDefinition;
  thresholdPercent: number;
  intervalMs: number;
  onReading?: (reading: QuotaReading) => void;
  onLowQuota: (reading: QuotaReading) => void;
  probeFn?: (adapter: AdapterDefinition) => Promise<QuotaReading>;
}

/**
 * Non-blocking background quota poller.
 * - Never overlaps concurrent probes.
 * - Fires `onLowQuota` once when remaining drops <= thresholdPercent (never interrupts active CLI!).
 */
export class QuotaPoller {
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;
  private stopped = false;
  private lowAlertSent = false;
  private latest: QuotaReading | null = null;

  constructor(private opts: QuotaPollerOptions) {}

  getLatest(): QuotaReading | null {
    return this.latest;
  }

  reportLiveReading(reading: QuotaReading) {
    this.latest = reading;
    this.opts.onReading?.(reading);
    if (
      !this.lowAlertSent &&
      reading.status === "known" &&
      reading.remainingPercent !== null &&
      reading.remainingPercent <= this.opts.thresholdPercent
    ) {
      this.lowAlertSent = true;
      this.opts.onLowQuota(reading);
    }
  }

  async tickOnce(): Promise<QuotaReading | null> {
    if (this.stopped || this.inFlight) return this.latest;
    this.inFlight = true;
    try {
      const fn = this.opts.probeFn ?? probeAdapterQuota;
      const reading = await fn(this.opts.adapter);
      if (!this.stopped) {
        this.reportLiveReading(reading);
      }
      return reading;
    } catch {
      return this.latest;
    } finally {
      this.inFlight = false;
    }
  }

  start() {
    if (this.timer || this.stopped) return;
    if (this.opts.adapter.quotaProbe.kind === "none" && !this.opts.probeFn) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tickOnce();
    }, this.opts.intervalMs);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
