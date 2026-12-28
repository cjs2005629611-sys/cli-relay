import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { dirname } from "node:path";
import type { IPty } from "@lydell/node-pty";
import { cleanTranscript, createStreamingSecretRedactor, redactSecrets } from "./sanitize.js";
import { detectExhaustion, extractLiveQuotaFromOutput } from "./quota.js";
import type {
  AdapterDefinition,
  ExhaustionMatch,
  QuotaReading,
} from "./types.js";

export interface RunProcessOptions {
  adapter: AdapterDefinition;
  command: string;
  args: string[];
  cwd: string;
  mode: "interactive" | "headless";
  stdinPayload?: string;
  hotkeySwitch?: "ctrl+]" | "ctrl+\\";
  /** Optional path to stream raw output directly to disk (prevents unbounded RAM on multi-hour sessions) */
  streamLogPath?: string;
  redactSecretsInStream?: boolean;
  /** Force ConPTY even in non-TTY test runs (e.g. node --test) */
  forcePty?: boolean;
  /** Suppress forwarding child output directly to parent stdout (useful in tests) */
  silent?: boolean;
  /** Optional synthetic input events for automated testing */
  testScriptedInput?: Array<{ afterMs: number; data: string }>;
  onLiveQuota?: (reading: QuotaReading) => void;
  onLiveExhaustionBanner?: (match: ExhaustionMatch) => void;
  timeoutMs?: number;
}

export interface RunProcessResult {
  exitCode: number | null;
  rawOutput: string;
  streamedLogPath?: string;
  userInputLines: string[];
  hotkeyRequested: boolean;
  liveExhaustionDetected: ExhaustionMatch | null;
  usedPty: boolean;
  startedAt: string;
  endedAt: string;
}

const MAX_IN_MEMORY_RAW_CHARS = 512_000;

function createOutputRecorder(
  streamLogPath?: string,
  redact = true,
): {
  append: (chunk: string) => void;
  getBoundedTail: () => string;
  close: () => Promise<void>;
} {
  let tail = "";
  let stream: WriteStream | null = null;
  const streamRedactor = createStreamingSecretRedactor(redact);
  if (streamLogPath) {
    mkdirSync(dirname(streamLogPath), { recursive: true });
    stream = createWriteStream(streamLogPath, { encoding: "utf8" });
  }
  return {
    append(chunk: string) {
      tail += chunk;
      if (tail.length > MAX_IN_MEMORY_RAW_CHARS) {
        tail = tail.slice(-MAX_IN_MEMORY_RAW_CHARS);
      }
      if (stream) {
        const safe = streamRedactor.push(chunk);
        if (safe.length > 0) stream.write(safe);
      }
    },
    getBoundedTail() {
      return tail;
    },
    async close() {
      if (!stream) return;
      const tailRemainder = streamRedactor.flush();
      if (tailRemainder.length > 0) stream.write(tailRemainder);
      await new Promise<void>((resolve) => {
        stream!.end(() => resolve());
      });
    },
  };
}

function createUserInputTracker(redact = true) {
  let currentLine = "";
  const lines: string[] = [];
  let escState: "normal" | "esc" | "csi" | "ss3" = "normal";

  const flush = () => {
    const trimmed = currentLine.trim();
    if (trimmed) {
      lines.push(redact ? redactSecrets(trimmed) : trimmed);
      if (lines.length > 200) lines.shift();
    }
    currentLine = "";
  };

  return {
    feed(str: string) {
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        const code = ch.charCodeAt(0);
        if (escState === "esc") {
          if (ch === "[") escState = "csi";
          else if (ch === "O") escState = "ss3";
          else escState = "normal";
          continue;
        }
        if (escState === "csi") {
          if (code >= 0x40 && code <= 0x7e) escState = "normal";
          continue;
        }
        if (escState === "ss3") {
          escState = "normal";
          continue;
        }
        if (ch === "\x1b") {
          escState = "esc";
          continue;
        }
        if (ch === "\r" || ch === "\n") {
          flush();
          continue;
        }
        if (ch === "\x7f" || ch === "\x08") {
          currentLine = currentLine.slice(0, -1);
          continue;
        }
        if (code < 0x20) continue; // ignore other control bytes
        if (currentLine.length < 4000) currentLine += ch;
      }
    },
    finish(): string[] {
      flush();
      return lines;
    },
  };
}

function hotkeyByte(hk: "ctrl+]" | "ctrl+\\"): string {
  return hk === "ctrl+\\" ? "\x1c" : "\x1d";
}

function createLiveObserver(opts: {
  adapter: AdapterDefinition;
  onLiveQuota?: (reading: QuotaReading) => void;
  onLiveExhaustionBanner?: (match: ExhaustionMatch) => void;
}) {
  let rollingTail = "";
  let bannerAlerted = false;
  let detectedMatch: ExhaustionMatch | null = null;

  return {
    push(chunk: string) {
      const cleanChunk = cleanTranscript(chunk, false);
      rollingTail += cleanChunk;
      if (rollingTail.length > 16384) {
        rollingTail = rollingTail.slice(-16384);
      }
      if (opts.onLiveQuota && opts.adapter.liveQuotaPatterns.length > 0) {
        const reading = extractLiveQuotaFromOutput(opts.adapter, cleanChunk);
        if (reading) opts.onLiveQuota(reading);
      }
      if (!bannerAlerted) {
        const match = detectExhaustion(opts.adapter, rollingTail, null);
        if (match.exhausted) {
          bannerAlerted = true;
          detectedMatch = match;
          opts.onLiveExhaustionBanner?.(match);
        }
      }
    },
    getDetected(): ExhaustionMatch | null {
      return detectedMatch;
    },
  };
}

function disposePtyCleanly(proc: IPty): void {
  try {
    const anyProc = proc as unknown as {
      _socket?: { destroy?: () => void };
      _agent?: {
        _outSocket?: { destroy?: () => void };
        _inSocket?: { destroy?: () => void };
        _closeTimeout?: NodeJS.Timeout;
        _conoutSocketWorker?: {
          dispose?: () => void;
          _worker?: { terminate?: () => Promise<number>; unref?: () => void };
        };
      };
    };
    if (anyProc._agent?._closeTimeout) {
      clearTimeout(anyProc._agent._closeTimeout);
    }
    anyProc._agent?._conoutSocketWorker?.dispose?.();
    anyProc._agent?._conoutSocketWorker?._worker?.unref?.();
    void anyProc._agent?._conoutSocketWorker?._worker?.terminate?.();
    anyProc._agent?._outSocket?.destroy?.();
    anyProc._agent?._inSocket?.destroy?.();
    anyProc._socket?.destroy?.();
  } catch {
    // ignore
  }
}

/**
 * Check whether @lydell/node-pty can successfully load and spawn a trivial ConPTY/PTY process.
 */
export async function checkPtyHealth(): Promise<{
  ok: boolean;
  error?: string;
}> {
  try {
    const pty = await import("@lydell/node-pty");
    return await new Promise((resolve) => {
      const proc = pty.spawn(process.execPath, ["-e", "process.stdout.write('PTY_OK')"], {
        cols: 80,
        rows: 24,
        cwd: process.cwd(),
      });
      let out = "";
      let settled = false;
      const finish = (res: { ok: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        disposePtyCleanly(proc);
        resolve(res);
      };
      const timer = setTimeout(() => {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        finish({ ok: false, error: "ConPTY 健康检查超时" });
      }, 5000);
      proc.onData((d) => {
        out += d;
      });
      proc.onExit(({ exitCode }) => {
        if (exitCode === 0 && out.includes("PTY_OK")) {
          finish({ ok: true });
        } else {
          finish({ ok: false, error: `ConPTY 退出码 ${exitCode}` });
        }
      });
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function runWithPty(opts: RunProcessOptions): Promise<RunProcessResult> {
  const pty = await import("@lydell/node-pty");
  const startedAt = new Date().toISOString();
  const cols = process.stdout.columns || 120;
  const rows = process.stdout.rows || 32;
  const switchChar = hotkeyByte(opts.hotkeySwitch ?? "ctrl+]");

  const recorder = createOutputRecorder(
    opts.streamLogPath,
    opts.redactSecretsInStream !== false,
  );
  const inputTracker = createUserInputTracker(
    opts.redactSecretsInStream !== false,
  );
  let hotkeyRequested = false;
  const observer = createLiveObserver({
    adapter: opts.adapter,
    onLiveQuota: opts.onLiveQuota,
    onLiveExhaustionBanner: opts.onLiveExhaustionBanner,
  });

  const child: IPty = pty.spawn(opts.command, opts.args, {
    name: "xterm-256color",
    cols,
    rows,
    cwd: opts.cwd,
    env: { ...(process.env as Record<string, string>), CLI_RELAY_ACTIVE: "1" },
  });

  const cleanupTimers: NodeJS.Timeout[] = [];
  let killEscalation: NodeJS.Timeout | null = null;

  const triggerGracefulHotkeyExit = () => {
    if (hotkeyRequested) return;
    hotkeyRequested = true;
    try {
      child.write("\x03");
    } catch {
      // ignore
    }
    killEscalation = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }, 600);
  };

  let stdinHandler: ((chunk: Buffer) => void) | null = null;
  let resizeHandler: (() => void) | null = null;
  let timeoutHandle: NodeJS.Timeout | null = null;
  const sigtermHandler = () => {
    try {
      child.kill();
    } catch {
      // ignore
    }
  };
  process.on("SIGTERM", sigtermHandler);
  const wasRaw =
    process.stdin.isTTY && typeof process.stdin.isRaw === "boolean"
      ? process.stdin.isRaw
      : false;

  if (opts.mode === "interactive" && process.stdin.isTTY && !opts.silent) {
    try {
      process.stdin.setRawMode(true);
    } catch {
      // ignore
    }
    process.stdin.resume();
    stdinHandler = (buf: Buffer) => {
      const str = buf.toString("utf8");
      if (str.includes(switchChar)) {
        triggerGracefulHotkeyExit();
        return;
      }
      inputTracker.feed(str);
      try {
        child.write(str);
      } catch {
        // ignore
      }
    };
    process.stdin.on("data", stdinHandler);
  }

  if (process.stdout.isTTY) {
    resizeHandler = () => {
      try {
        child.resize(
          process.stdout.columns || 120,
          process.stdout.rows || 32,
        );
      } catch {
        // ignore
      }
    };
    process.stdout.on("resize", resizeHandler);
  }

  if (opts.stdinPayload) {
    const t = setTimeout(() => {
      try {
        child.write(opts.stdinPayload! + "\r");
      } catch {
        // ignore
      }
    }, 200);
    cleanupTimers.push(t);
  }

  for (const step of opts.testScriptedInput ?? []) {
    const t = setTimeout(() => {
      if (step.data.includes(switchChar)) {
        triggerGracefulHotkeyExit();
      } else {
        inputTracker.feed(step.data);
        try {
          child.write(step.data);
        } catch {
          // ignore
        }
      }
    }, step.afterMs);
    cleanupTimers.push(t);
  }

  if (opts.timeoutMs && opts.timeoutMs > 0) {
    timeoutHandle = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }, opts.timeoutMs);
  }

  return await new Promise<RunProcessResult>((resolve) => {
    child.onData((data) => {
      recorder.append(data);
      observer.push(data);
      if (!opts.silent) {
        process.stdout.write(data);
      }
    });

    child.onExit(({ exitCode }) => {
      for (const t of cleanupTimers) clearTimeout(t);
      if (killEscalation) clearTimeout(killEscalation);
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (stdinHandler) {
        process.stdin.off("data", stdinHandler);
        if (process.stdin.isTTY) {
          try {
            process.stdin.setRawMode(wasRaw);
          } catch {
            // ignore
          }
        }
        process.stdin.pause();
      }
      if (resizeHandler) {
        process.stdout.off("resize", resizeHandler);
      }
      process.off("SIGTERM", sigtermHandler);
      disposePtyCleanly(child);
      void recorder.close().then(() => {
        resolve({
          exitCode,
          rawOutput: recorder.getBoundedTail(),
          streamedLogPath: opts.streamLogPath,
          userInputLines: inputTracker.finish(),
          hotkeyRequested,
          liveExhaustionDetected: observer.getDetected(),
          usedPty: true,
          startedAt,
          endedAt: new Date().toISOString(),
        });
      });
    });
  });
}

async function runWithPipes(opts: RunProcessOptions): Promise<RunProcessResult> {
  const startedAt = new Date().toISOString();
  const recorder = createOutputRecorder(
    opts.streamLogPath,
    opts.redactSecretsInStream !== false,
  );
  const observer = createLiveObserver({
    adapter: opts.adapter,
    onLiveQuota: opts.onLiveQuota,
    onLiveExhaustionBanner: opts.onLiveExhaustionBanner,
  });

  return await new Promise<RunProcessResult>((resolve, reject) => {
    const isWinBatch =
      process.platform === "win32" && /\.(?:cmd|bat)$/i.test(opts.command);
    const spawnCmd = isWinBatch
      ? process.env.ComSpec || "cmd.exe"
      : opts.command;
    const spawnArgs = isWinBatch
      ? ["/d", "/c", opts.command, ...opts.args]
      : opts.args;
    const child = spawn(spawnCmd, spawnArgs, {
      cwd: opts.cwd,
      env: { ...process.env, CLI_RELAY_ACTIVE: "1" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: false,
    });

    const sigtermHandler = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    };
    process.on("SIGTERM", sigtermHandler);

    let timeoutHandle: NodeJS.Timeout | null = null;
    if (opts.timeoutMs && opts.timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        child.kill();
      }, opts.timeoutMs);
    }

    child.stdout.on("data", (buf: Buffer) => {
      const str = buf.toString("utf8");
      recorder.append(str);
      observer.push(str);
      if (!opts.silent) process.stdout.write(str);
    });
    child.stderr.on("data", (buf: Buffer) => {
      const str = buf.toString("utf8");
      recorder.append(str);
      observer.push(str);
      if (!opts.silent) process.stderr.write(str);
    });
    child.on("error", (err) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      process.off("SIGTERM", sigtermHandler);
      void recorder.close().finally(() => reject(err));
    });
    child.on("close", (code) => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      process.off("SIGTERM", sigtermHandler);
      void recorder.close().then(() => {
        resolve({
          exitCode: code,
          rawOutput: recorder.getBoundedTail(),
          streamedLogPath: opts.streamLogPath,
          userInputLines: [],
          hotkeyRequested: false,
          liveExhaustionDetected: observer.getDetected(),
          usedPty: false,
          startedAt,
          endedAt: new Date().toISOString(),
        });
      });
    });

    if (opts.stdinPayload !== undefined) {
      child.stdin.end(opts.stdinPayload, "utf8");
    } else {
      child.stdin.end();
    }
  });
}

/**
 * Launch a target CLI transparently:
 * - Interactive sessions (or forcePty=true) use real ConPTY/PTY via @lydell/node-pty.
 * - Headless stdin sessions use clean piped child_process for deterministic EOF.
 */
export async function runCliProcess(
  opts: RunProcessOptions,
): Promise<RunProcessResult> {
  const usePty =
    opts.forcePty === true ||
    (opts.mode === "interactive" && Boolean(process.stdin.isTTY && process.stdout.isTTY));
  if (usePty) {
    return runWithPty(opts);
  }
  return runWithPipes(opts);
}
