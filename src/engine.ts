import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  buildLaunchArgs,
  getAdapterById,
  loadAllAdapters,
  resolveExecutable,
} from "./adapters.js";
import { copyToClipboard, type ClipboardResult } from "./clipboard.js";
import { getRelayHome, loadConfig } from "./config.js";
import {
  buildContinuationPayload,
  createSession,
  findSession,
  saveSession,
  writeHandoffBundle,
} from "./handoff.js";
import { sendNonBlockingNotice, type NotifyOptions } from "./notify.js";
import {
  checkPtyHealth,
  runCliProcess,
  type RunProcessOptions,
  type RunProcessResult,
} from "./pty-host.js";
import {
  QuotaPoller,
  detectExhaustion,
  loadQuotaCache,
  probeAdapterQuota,
  saveQuotaCache,
} from "./quota.js";
import { cleanTranscript } from "./sanitize.js";
import { promptCliSelection, type PromptReader } from "./selector.js";
import {
  captureWorkspaceBaseline,
  captureWorkspaceDelta,
  type WorkspaceBaseline,
} from "./snapshot.js";
import type {
  AdapterDefinition,
  DetectedAdapter,
  QuotaReading,
  RelayConfig,
  RelaySession,
} from "./types.js";

export interface RelayDependencies {
  relayHome?: string;
  config?: RelayConfig;
  extraAdapters?: AdapterDefinition[];
  env?: Record<string, string | undefined>;
  probeQuota?: (adapter: AdapterDefinition) => Promise<QuotaReading>;
  runProcess?: (opts: RunProcessOptions) => Promise<RunProcessResult>;
  askLine?: PromptReader;
  notify?: (opts: NotifyOptions) => void;
  copyClipboard?: (text: string) => Promise<ClipboardResult>;
  writeOut?: (text: string) => void;
  forcePty?: boolean;
  silentChild?: boolean;
  now?: () => number;
}

export async function detectAllAdapters(
  deps: RelayDependencies = {},
  opts: { bypassCache?: boolean } = {},
): Promise<DetectedAdapter[]> {
  const relayHome = getRelayHome(deps.relayHome);
  const cfg = deps.config ?? loadConfig(relayHome);
  const adapters = loadAllAdapters(relayHome, deps.extraAdapters);
  const now = (deps.now ?? Date.now)();
  const cache = opts.bypassCache ? {} : loadQuotaCache(relayHome);
  const ttlMs = cfg.quotaCacheTtlSec * 1000;
  const probeFn =
    deps.probeQuota ??
    ((a: AdapterDefinition) => probeAdapterQuota(a, { now, env: deps.env }));

  const detected = await Promise.all(
    adapters.map(async (adapter): Promise<DetectedAdapter> => {
      const resolved = resolveExecutable(adapter, deps.env);
      if (!resolved.found) {
        return {
          adapter,
          installed: false,
          resolvedCommand: null,
          resolvedPrefixArgs: [],
          quota: {
            cliId: adapter.id,
            status: "unknown",
            remainingPercent: null,
            source: "not_installed",
            checkedAt: now,
          },
        };
      }
      const cached = cache[adapter.id];
      const fresh =
        cached && now - cached.checkedAt <= ttlMs && cached.status === "known";
      const quota = fresh ? cached : await probeFn(adapter);
      return {
        adapter,
        installed: true,
        resolvedCommand: resolved.command,
        resolvedPrefixArgs: resolved.prefixArgs,
        quota,
      };
    }),
  );

  // Persist fresh cache cleanly (never clobber a previously known reading with a transient probe_error)
  const nextCache: Record<string, QuotaReading> = { ...cache };
  for (const d of detected) {
    if (!d.installed) continue;
    if (
      d.quota.status === "probe_error" &&
      nextCache[d.adapter.id]?.status === "known"
    ) {
      continue;
    }
    nextCache[d.adapter.id] = d.quota;
  }
  try {
    saveQuotaCache(nextCache, relayHome);
  } catch {
    // non-fatal
  }

  return detected;
}

export interface StartRelayOptions {
  cliId: string;
  mode: "interactive" | "headless";
  cwd?: string;
  initialPrompt?: string;
  extraArgs?: string[];
  deps?: RelayDependencies;
}

export interface RelayRunOutcome {
  status:
    | "completed"
    | "paused_for_resume"
    | "aborted"
    | "error"
    | "max_hops_reached";
  session: RelaySession | null;
  hopsExecuted: number;
  lastCliId: string;
  lastExitCode: number | null;
  latestHandoffPath?: string;
}

async function runSessionLoop(params: {
  session: RelaySession;
  baseline: WorkspaceBaseline;
  startCliId: string;
  mode: "interactive" | "headless";
  initialPrompt?: string;
  initialHandoffFilePath?: string;
  extraArgs?: string[];
  alreadyPrechecked?: boolean;
  deps: RelayDependencies;
}): Promise<RelayRunOutcome> {
  const { deps, session, baseline, mode } = params;
  const relayHome = getRelayHome(deps.relayHome);
  const cfg = deps.config ?? loadConfig(relayHome);
  const write = deps.writeOut ?? ((s: string) => process.stdout.write(s));
  const notifyFn = deps.notify ?? sendNonBlockingNotice;
  const runProc = deps.runProcess ?? runCliProcess;
  const probeFn =
    deps.probeQuota ??
    ((a: AdapterDefinition) => probeAdapterQuota(a, { env: deps.env }));

  let currentCliId = params.startCliId;
  let currentPrompt = params.initialPrompt;
  let currentHandoffPath = params.initialHandoffFilePath;
  let currentExtraArgs = params.extraArgs ?? [];
  const exhaustedCliIds = new Set<string>();
  let hopsExecuted = 0;
  let lastExitCode: number | null = null;

  // Fast pre-run check: ONLY probe the starting CLI first (instant launch when healthy!).
  // Only scan all other candidates if starting CLI is missing or <= lowQuotaThresholdPercent.
  if (!params.alreadyPrechecked) {
    const startAdapter = getAdapterById(
      currentCliId,
      relayHome,
      deps.extraAdapters,
    );
    const startResolved = startAdapter
      ? resolveExecutable(startAdapter, deps.env)
      : { found: false, command: currentCliId, prefixArgs: [], originalPath: null };

    if (!startAdapter || !startResolved.found) {
      write(`\n✖ 未检测到已安装的 CLI：${currentCliId}，正在检测本机其他可用 CLI...\n`);
      const detected = await detectAllAdapters(deps, { bypassCache: false });
      const choice = await promptCliSelection({
        headline: `未在本机找到 ${currentCliId}，请选择其他已安装 CLI：`,
        candidates: detected,
        preferredOrder: cfg.preferredOrder,
        askLine: deps.askLine,
        writeOut: write,
      });
      if (choice.kind === "quit") {
        session.status = "aborted";
        saveSession(session);
        return {
          status: "aborted",
          session,
          hopsExecuted: 0,
          lastCliId: currentCliId,
          lastExitCode: null,
        };
      }
      currentCliId = choice.cliId;
      currentExtraArgs = [];
    } else {
      const now = (deps.now ?? Date.now)();
      const cache = loadQuotaCache(relayHome);
      const cached = cache[currentCliId];
      const fresh =
        cached &&
        now - cached.checkedAt <= cfg.quotaCacheTtlSec * 1000 &&
        cached.status === "known";
      if (!fresh && startAdapter.quotaProbe.kind !== "none" && mode === "interactive") {
        write(`[cli-relay] 正在检查 ${startAdapter.id} 实时余量（0 Token）...\n`);
      }
      const startQuota = fresh ? cached : await probeFn(startAdapter);
      if (!fresh && !(startQuota.status === "probe_error" && cached?.status === "known")) {
        try {
          saveQuotaCache({ ...cache, [currentCliId]: startQuota }, relayHome);
        } catch {
          // non-fatal
        }
      }
      if (
        startQuota.status === "known" &&
        startQuota.remainingPercent !== null &&
        startQuota.remainingPercent <= cfg.lowQuotaThresholdPercent
      ) {
        write(`\n正在检查本机其他候选 CLI 实时余量...\n`);
        const detected = await detectAllAdapters(deps, { bypassCache: false });
        // Ensure the starting CLI reflects our freshly probed quota
        const patched = detected.map((d) =>
          d.adapter.id === currentCliId ? { ...d, quota: startQuota } : d,
        );
        const choice = await promptCliSelection({
          headline: `⚠ ${currentCliId} 当前剩余额度约 ${startQuota.remainingPercent}%（≤ ${cfg.lowQuotaThresholdPercent}% 阈值）`,
          subtitle: "任务尚未启动，你可以继续用它，或现在直接切换其他 CLI：",
          currentCliId,
          allowContinueCurrent: true,
          candidates: patched,
          preferredOrder: cfg.preferredOrder,
          askLine: deps.askLine,
          writeOut: write,
        });
        if (choice.kind === "quit") {
          session.status = "aborted";
          saveSession(session);
          return {
            status: "aborted",
            session,
            hopsExecuted: 0,
            lastCliId: currentCliId,
            lastExitCode: null,
          };
        }
        if (choice.kind === "switch") {
          currentCliId = choice.cliId;
          currentExtraArgs = [];
        }
      }
    }
  }

  while (hopsExecuted < cfg.maxHopsPerSession) {
    const adapter = getAdapterById(currentCliId, relayHome, deps.extraAdapters);
    if (!adapter) {
      session.status = "aborted";
      saveSession(session);
      return {
        status: "error",
        session,
        hopsExecuted,
        lastCliId: currentCliId,
        lastExitCode,
      };
    }

    const resolved = resolveExecutable(adapter, deps.env);
    if (!resolved.found) {
      write(`\n✖ CLI "${currentCliId}" 当前不可执行（未在 PATH 中找到）。\n`);
      session.status = "paused_for_resume";
      saveSession(session);
      return {
        status: "error",
        session,
        hopsExecuted,
        lastCliId: currentCliId,
        lastExitCode,
        latestHandoffPath: session.latestHandoffPath,
      };
    }

    const stepNumber = session.steps.length + 1;
    const launch = buildLaunchArgs({
      adapter,
      resolved,
      mode,
      cwd: session.cwd,
      prompt: currentPrompt,
      handoffFilePath: currentHandoffPath,
      extraArgs: currentExtraArgs,
    });

    if (mode === "interactive") {
      write(
        `\n[cli-relay] 第 ${stepNumber} 棒启动 ${adapter.displayName}（目录：${session.cwd}；随时按 ${cfg.hotkeySwitch.toUpperCase()} 可安全打包现场并切换 CLI）\n`,
      );
    }

    // Non-blocking background quota monitor (NEVER pauses or kills active CLI!)
    const poller = new QuotaPoller({
      adapter,
      thresholdPercent: cfg.lowQuotaThresholdPercent,
      intervalMs: cfg.quotaPollIntervalSec * 1000,
      probeFn,
      onLowQuota: (reading) => {
        notifyFn({
          title: `CLI-Relay 低额度提醒 (${adapter.id})`,
          message: `${adapter.id} 剩余额度约 ${reading.remainingPercent}%（≤ ${cfg.lowQuotaThresholdPercent}%）。当前任务继续运行不中断；如需提前换人可按 ${cfg.hotkeySwitch.toUpperCase()}。`,
          desktopEnabled: cfg.desktopNotifications,
        });
      },
    });
    poller.start();

    const streamLogPath = join(session.sessionDir, `step-${stepNumber}.stream.log`);
    let procRes: RunProcessResult;
    try {
      procRes = await runProc({
        adapter,
        command: launch.command,
        args: launch.args,
        cwd: session.cwd,
        mode,
        stdinPayload: launch.stdinPayload,
        hotkeySwitch: cfg.hotkeySwitch,
        streamLogPath,
        redactSecretsInStream: cfg.redactSecretsInLogs,
        forcePty: deps.forcePty,
        silent: deps.silentChild,
        onLiveQuota: (reading) => poller.reportLiveReading(reading),
        onLiveExhaustionBanner: (match) => {
          notifyFn({
            title: `CLI-Relay 检测到额度耗尽 (${adapter.id})`,
            message: `${match.matchedLine ?? match.reason}。按 ${cfg.hotkeySwitch.toUpperCase()} 立即打包完整现场并选择下一个 CLI 接力。`,
            desktopEnabled: cfg.desktopNotifications,
          });
        },
      });
    } finally {
      poller.stop();
    }

    hopsExecuted++;
    lastExitCode = procRes.exitCode;

    const cleanedLog = cleanTranscript(procRes.rawOutput, cfg.redactSecretsInLogs);
    const delta = await captureWorkspaceDelta(session.cwd, baseline, {
      maxUntrackedFileBytes: cfg.maxUntrackedFileBytes,
      redact: cfg.redactSecretsInLogs,
    });

    const postExhaustion = detectExhaustion(adapter, cleanedLog, procRes.exitCode);
    const effectiveExhaustion = postExhaustion.exhausted
      ? postExhaustion
      : procRes.liveExhaustionDetected?.exhausted && procRes.exitCode !== 0
        ? procRes.liveExhaustionDetected
        : null;

    let outcome: "completed" | "exhausted" | "user_hotkey_switch" | "user_abort" | "error";
    if (procRes.hotkeyRequested) {
      outcome = "user_hotkey_switch";
    } else if (effectiveExhaustion) {
      outcome = "exhausted";
    } else if (
      procRes.exitCode === 130 ||
      procRes.exitCode === -1073741510 ||
      procRes.exitCode === 3221225786
    ) {
      outcome = "user_abort";
    } else if (procRes.exitCode === 0) {
      outcome = "completed";
    } else {
      outcome = "error";
    }

    const bundle = writeHandoffBundle({
      session,
      stepNumber,
      cliId: adapter.id,
      mode,
      startedAt: procRes.startedAt,
      endedAt: procRes.endedAt,
      exitCode: procRes.exitCode,
      outcome,
      exhaustionReason:
        effectiveExhaustion?.matchedLine ?? effectiveExhaustion?.reason,
      rawOutput: procRes.rawOutput,
      streamedRawLogPath: procRes.streamedLogPath,
      userInputLines: procRes.userInputLines,
      delta,
      redactSecrets: cfg.redactSecretsInLogs,
    });

    if (outcome === "completed") {
      session.status = "completed";
      saveSession(session);
      return {
        status: "completed",
        session,
        hopsExecuted,
        lastCliId: adapter.id,
        lastExitCode: procRes.exitCode,
        latestHandoffPath: bundle.handoffPath,
      };
    }

    if (outcome === "user_abort") {
      session.status = "aborted";
      saveSession(session);
      return {
        status: "aborted",
        session,
        hopsExecuted,
        lastCliId: adapter.id,
        lastExitCode: procRes.exitCode,
        latestHandoffPath: bundle.handoffPath,
      };
    }

    if (outcome === "error") {
      // Ordinary non-zero exit (not exhaustion): preserve full logs & diff, do NOT falsely force switch!
      session.status = "paused_for_resume";
      saveSession(session);
      write(
        `\n[cli-relay] ${adapter.id} 异常退出（退出码 ${procRes.exitCode}，未检测到额度耗尽信号）。\n` +
          `现场档案已完整保存至：${bundle.handoffPath}\n` +
          `如需手动转交给其他 CLI，可运行：cli-relay resume ${session.id}\n`,
      );
      return {
        status: "error",
        session,
        hopsExecuted,
        lastCliId: adapter.id,
        lastExitCode: procRes.exitCode,
        latestHandoffPath: bundle.handoffPath,
      };
    }

    // Outcome is "exhausted" or "user_hotkey_switch" -> ALWAYS ask user which CLI takes over!
    if (outcome === "exhausted" || procRes.liveExhaustionDetected?.exhausted) {
      exhaustedCliIds.add(adapter.id);
    }

    if (hopsExecuted >= cfg.maxHopsPerSession) {
      session.status = "paused_for_resume";
      saveSession(session);
      write(
        `\n[cli-relay] 已达到单次会话最大交接次数上限（${cfg.maxHopsPerSession}）。\n` +
          `完整交接单已保存：${bundle.handoffPath}\n`,
      );
      return {
        status: "max_hops_reached",
        session,
        hopsExecuted,
        lastCliId: adapter.id,
        lastExitCode: procRes.exitCode,
        latestHandoffPath: bundle.handoffPath,
      };
    }

    write("\n正在检测本机其他可用 CLI 与实时余量...\n");
    const candidates = await detectAllAdapters(deps, { bypassCache: false });
    const headline =
      outcome === "exhausted"
        ? `⚠ ${adapter.id} 触发额度耗尽/限流，已 0 Token 打包完整现场！`
        : `🔄 已收到手动切换指令，${adapter.id} 完整现场已保存！`;
    const subtitle = `交接单：${bundle.handoffPath}（变更文件 ${delta.changedFiles.length} 个）`;

    const copyFn = deps.copyClipboard ?? copyToClipboard;
    const choice = await promptCliSelection({
      headline,
      subtitle,
      currentCliId: adapter.id,
      allowContinueCurrent: outcome === "user_hotkey_switch",
      candidates,
      preferredOrder: cfg.preferredOrder,
      exhaustedCliIds,
      onCopyHandoff: () => copyFn(bundle.handoffMarkdown),
      askLine: deps.askLine,
      writeOut: write,
    });

    if (choice.kind === "quit") {
      session.status = "paused_for_resume";
      saveSession(session);
      write(
        `\n[cli-relay] 已退出。完整交接单保留在：\n  ${bundle.handoffPath}\n` +
          `随时可运行以下命令继续接力：\n  cli-relay resume ${session.id}\n`,
      );
      return {
        status: "paused_for_resume",
        session,
        hopsExecuted,
        lastCliId: adapter.id,
        lastExitCode: procRes.exitCode,
        latestHandoffPath: bundle.handoffPath,
      };
    }

    const nextCliId = choice.cliId;
    const nextAdapter = getAdapterById(nextCliId, relayHome, deps.extraAdapters)!;
    const continuation = buildContinuationPayload({
      adapter: nextAdapter,
      mode,
      session,
      handoffPath: bundle.handoffPath,
      handoffMarkdown: bundle.handoffMarkdown,
      diffPath: bundle.diffPath,
      cleanLogPath: bundle.cleanLogPath,
      previousCliId: adapter.id,
      changedFiles: delta.changedFiles,
      maxInlinePromptChars: cfg.maxInlinePromptChars,
    });

    currentCliId = nextCliId;
    currentPrompt = continuation.prompt;
    currentHandoffPath = continuation.handoffFilePath;
    currentExtraArgs = [];
  }

  session.status = "paused_for_resume";
  saveSession(session);
  return {
    status: "max_hops_reached",
    session,
    hopsExecuted,
    lastCliId: currentCliId,
    lastExitCode,
    latestHandoffPath: session.latestHandoffPath,
  };
}

export async function startRelay(
  opts: StartRelayOptions,
): Promise<RelayRunOutcome> {
  const deps = opts.deps ?? {};
  const relayHome = getRelayHome(deps.relayHome);
  const cfg = deps.config ?? loadConfig(relayHome);
  const cwd = resolve(opts.cwd ?? process.cwd());
  const write = deps.writeOut ?? ((s: string) => process.stdout.write(s));
  if (opts.mode === "interactive") {
    write(`[cli-relay] 正在准备 ${opts.cliId}（工作目录：${cwd}）...\n`);
  }
  const baseline = await captureWorkspaceBaseline(cwd, cfg.maxUntrackedFileBytes);
  const session = createSession({
    cwd,
    originalPrompt: opts.initialPrompt ?? "",
    relayHome,
    redactSecrets: cfg.redactSecretsInLogs,
    now: deps.now?.(),
  });

  return runSessionLoop({
    session,
    baseline,
    startCliId: opts.cliId,
    mode: opts.mode,
    initialPrompt: opts.initialPrompt,
    extraArgs: opts.extraArgs,
    deps,
  });
}

/**
 * Manual handoff for work started outside cli-relay:
 * Scans current workspace changes (0 tokens), writes a complete handoff bundle,
 * prompts user to pick any installed CLI, and launches it cleanly in the same directory.
 */
export async function manualHandoffWorkspace(params: {
  cwd?: string;
  taskDescription: string;
  previousCliId?: string;
  mode?: "interactive" | "headless";
  deps?: RelayDependencies;
}): Promise<RelayRunOutcome> {
  const deps = params.deps ?? {};
  const relayHome = getRelayHome(deps.relayHome);
  const cfg = deps.config ?? loadConfig(relayHome);
  const write = deps.writeOut ?? ((s: string) => process.stdout.write(s));
  const cwd = resolve(params.cwd ?? process.cwd());
  const mode = params.mode ?? "interactive";

  const baseline = await captureWorkspaceBaseline(cwd, cfg.maxUntrackedFileBytes);
  const delta = await captureWorkspaceDelta(cwd, baseline, {
    maxUntrackedFileBytes: cfg.maxUntrackedFileBytes,
    redact: cfg.redactSecretsInLogs,
  });
  const session = createSession({
    cwd,
    originalPrompt: params.taskDescription,
    relayHome,
    redactSecrets: cfg.redactSecretsInLogs,
    now: deps.now?.(),
  });
  const nowIso = new Date((deps.now ?? Date.now)()).toISOString();
  const bundle = writeHandoffBundle({
    session,
    stepNumber: 1,
    cliId: params.previousCliId ?? "external",
    mode,
    startedAt: nowIso,
    endedAt: nowIso,
    exitCode: null,
    outcome: "user_hotkey_switch",
    exhaustionReason: "用户主动发起手动交接",
    rawOutput: "",
    delta,
    redactSecrets: cfg.redactSecretsInLogs,
  });

  const candidates = await detectAllAdapters(deps, { bypassCache: true });
  const copyFn = deps.copyClipboard ?? copyToClipboard;
  const choice = await promptCliSelection({
    headline: "📦 已打包当前工作区完整改动，请选择接棒 CLI：",
    subtitle: `交接单：${bundle.handoffPath}（变更文件 ${delta.changedFiles.length} 个）`,
    currentCliId: params.previousCliId,
    allowContinueCurrent: false,
    candidates,
    preferredOrder: cfg.preferredOrder,
    onCopyHandoff: () => copyFn(bundle.handoffMarkdown),
    askLine: deps.askLine,
    writeOut: write,
  });

  if (choice.kind === "quit") {
    session.status = "paused_for_resume";
    saveSession(session);
    return {
      status: "paused_for_resume",
      session,
      hopsExecuted: 0,
      lastCliId: params.previousCliId ?? "external",
      lastExitCode: null,
      latestHandoffPath: bundle.handoffPath,
    };
  }

  const nextAdapter = getAdapterById(choice.cliId, relayHome, deps.extraAdapters)!;
  const continuation = buildContinuationPayload({
    adapter: nextAdapter,
    mode,
    session,
    handoffPath: bundle.handoffPath,
    handoffMarkdown: bundle.handoffMarkdown,
    diffPath: bundle.diffPath,
    cleanLogPath: bundle.cleanLogPath,
    previousCliId: params.previousCliId ?? "external",
    changedFiles: delta.changedFiles,
    maxInlinePromptChars: cfg.maxInlinePromptChars,
  });

  return runSessionLoop({
    session,
    baseline,
    startCliId: choice.cliId,
    mode,
    initialPrompt: continuation.prompt,
    initialHandoffFilePath: continuation.handoffFilePath,
    alreadyPrechecked: true,
    deps,
  });
}

/**
 * Resume any saved/paused relay session from disk and let the user pick any target CLI.
 */
export async function resumeSavedSession(params: {
  sessionId?: string;
  mode?: "interactive" | "headless";
  deps?: RelayDependencies;
}): Promise<RelayRunOutcome> {
  const deps = params.deps ?? {};
  const relayHome = getRelayHome(deps.relayHome);
  const cfg = deps.config ?? loadConfig(relayHome);
  const write = deps.writeOut ?? ((s: string) => process.stdout.write(s));
  const mode = params.mode ?? "interactive";

  const session = findSession(params.sessionId, relayHome);
  if (!session || !session.latestHandoffPath) {
    write("\n✖ 未找到可恢复的接力会话。\n");
    return {
      status: "error",
      session: null,
      hopsExecuted: 0,
      lastCliId: "",
      lastExitCode: null,
    };
  }

  const handoffMarkdown = readFileSync(session.latestHandoffPath, "utf8");
  const lastStep = session.steps.at(-1);
  const candidates = await detectAllAdapters(deps, { bypassCache: true });

  const copyFn = deps.copyClipboard ?? copyToClipboard;
  const choice = await promptCliSelection({
    headline: `🔁 恢复接力会话 ${session.id}（目录：${session.cwd}）`,
    subtitle: `交接单：${session.latestHandoffPath}`,
    candidates,
    preferredOrder: cfg.preferredOrder,
    onCopyHandoff: () => copyFn(handoffMarkdown),
    askLine: deps.askLine,
    writeOut: write,
  });

  if (choice.kind === "quit") {
    return {
      status: "paused_for_resume",
      session,
      hopsExecuted: 0,
      lastCliId: lastStep?.cliId ?? "",
      lastExitCode: null,
      latestHandoffPath: session.latestHandoffPath,
    };
  }

  const baseline = await captureWorkspaceBaseline(
    session.cwd,
    cfg.maxUntrackedFileBytes,
  );
  const nextAdapter = getAdapterById(choice.cliId, relayHome, deps.extraAdapters)!;
  const continuation = buildContinuationPayload({
    adapter: nextAdapter,
    mode,
    session,
    handoffPath: session.latestHandoffPath,
    handoffMarkdown,
    diffPath: lastStep?.diffPath ?? session.latestHandoffPath,
    cleanLogPath: lastStep?.cleanLogPath ?? session.latestHandoffPath,
    previousCliId: lastStep?.cliId ?? "previous",
    changedFiles: [],
    maxInlinePromptChars: cfg.maxInlinePromptChars,
  });

  return runSessionLoop({
    session,
    baseline,
    startCliId: choice.cliId,
    mode,
    initialPrompt: continuation.prompt,
    initialHandoffFilePath: continuation.handoffFilePath,
    alreadyPrechecked: true,
    deps,
  });
}

export interface DoctorReport {
  nodeVersion: string;
  platform: NodeJS.Platform;
  relayHome: string;
  ptyHealth: { ok: boolean; error?: string };
  adapters: Array<{
    id: string;
    displayName: string;
    installed: boolean;
    resolvedCommand: string | null;
    quotaStatus: QuotaReading["status"];
    remainingPercent: number | null;
    quotaSource: string;
    resetAt: string | null;
    quotaError?: string;
  }>;
}

export async function runDoctor(
  deps: RelayDependencies = {},
): Promise<DoctorReport> {
  const [ptyHealth, detected] = await Promise.all([
    checkPtyHealth(),
    detectAllAdapters(deps, { bypassCache: true }),
  ]);
  return {
    nodeVersion: process.version,
    platform: process.platform,
    relayHome: getRelayHome(deps.relayHome),
    ptyHealth,
    adapters: detected.map((d) => ({
      id: d.adapter.id,
      displayName: d.adapter.displayName,
      installed: d.installed,
      resolvedCommand: d.resolvedCommand,
      quotaStatus: d.quota.status,
      remainingPercent: d.quota.remainingPercent,
      quotaSource: d.quota.source,
      resetAt: d.quota.resetAt ?? null,
      ...(d.quota.error ? { quotaError: d.quota.error } : {}),
    })),
  };
}
