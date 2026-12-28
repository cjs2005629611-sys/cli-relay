import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { getSessionsRoot } from "./config.js";
import type { RelayLocale } from "./i18n.js";
import { cleanTranscript, projectSlug, redactSecrets as maskSecrets } from "./sanitize.js";
import type { WorkspaceDelta } from "./snapshot.js";
import type { AdapterDefinition, RelaySession, StepRecord } from "./types.js";

function makeSessionId(now = Date.now()): string {
  const iso = new Date(now)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  return `${iso}-${randomBytes(3).toString("hex")}`;
}

export function createSession(params: {
  cwd: string;
  originalPrompt: string;
  relayHome?: string;
  redactSecrets?: boolean;
  now?: number;
}): RelaySession {
  const now = params.now ?? Date.now();
  const slug = projectSlug(params.cwd);
  const id = makeSessionId(now);
  const sessionDir = join(getSessionsRoot(params.relayHome), slug, id);
  mkdirSync(sessionDir, { recursive: true });
  const safePrompt =
    params.redactSecrets === false
      ? params.originalPrompt
      : maskSecrets(params.originalPrompt);

  const session: RelaySession = {
    id,
    cwd: params.cwd,
    projectSlug: slug,
    sessionDir,
    originalPrompt: safePrompt,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    status: "active",
    steps: [],
  };

  writeFileSync(join(sessionDir, "prompt.md"), safePrompt + "\n", "utf8");
  saveSession(session);
  return session;
}

export function saveSession(session: RelaySession): void {
  session.updatedAt = new Date().toISOString();
  mkdirSync(session.sessionDir, { recursive: true });
  writeFileSync(
    join(session.sessionDir, "session.json"),
    JSON.stringify(session, null, 2) + "\n",
    "utf8",
  );
}

export function listSessions(relayHome?: string): RelaySession[] {
  const root = getSessionsRoot(relayHome);
  if (!existsSync(root)) return [];
  const results: RelaySession[] = [];
  for (const slugEnt of readdirSync(root, { withFileTypes: true })) {
    if (!slugEnt.isDirectory()) continue;
    const slugDir = join(root, slugEnt.name);
    for (const sessEnt of readdirSync(slugDir, { withFileTypes: true })) {
      if (!sessEnt.isDirectory()) continue;
      const metaPath = join(slugDir, sessEnt.name, "session.json");
      if (!existsSync(metaPath)) continue;
      try {
        results.push(JSON.parse(readFileSync(metaPath, "utf8")) as RelaySession);
      } catch {
        // skip corrupted record
      }
    }
  }
  results.sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  );
  return results;
}

export function findSession(
  idOrPrefix?: string,
  relayHome?: string,
): RelaySession | null {
  const all = listSessions(relayHome);
  if (all.length === 0) return null;
  if (!idOrPrefix) return all[0];
  return (
    all.find((s) => s.id === idOrPrefix) ??
    all.find((s) => s.id.startsWith(idOrPrefix)) ??
    null
  );
}

export function cleanSessions(relayHome?: string): number {
  const root = getSessionsRoot(relayHome);
  if (!existsSync(root)) return 0;
  const count = listSessions(relayHome).length;
  rmSync(root, { recursive: true, force: true });
  return count;
}

export interface HandoffDigest {
  errorHints: string[];
  tailLines: string[];
}

const ERROR_LINE_RE =
  /(?:\b(?:FAIL|AssertionError|TypeError|SyntaxError|ReferenceError|RangeError|ERR!|Traceback|FAILED|error\s+TS\d+)\b|^\s*✖\s+|^\s*Error:\s+)/i;

/**
 * Deterministic 0-token breakpoint digest extracted from cleaned logs so the next CLI
 * (or Cursor / Windsurf / Web AI) immediately grasps the stopping point without wading through spinner noise.
 */
export function extractHandoffDigest(cleanedLog: string): HandoffDigest {
  const nonEmpty = cleanedLog
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  const errorHints: string[] = [];
  const seen = new Set<string>();
  for (let i = nonEmpty.length - 1; i >= 0 && errorHints.length < 10; i--) {
    const line = nonEmpty[i].trim();
    if (line.length > 260) continue;
    if (ERROR_LINE_RE.test(line) && !seen.has(line)) {
      seen.add(line);
      errorHints.push(line);
    }
  }
  errorHints.reverse();

  return {
    errorHints,
    tailLines: nonEmpty.slice(-25),
  };
}

export interface RelayStats {
  totalSessions: number;
  completedSessions: number;
  pausedSessions: number;
  totalSteps: number;
  exhaustionHandoffs: number;
  hotkeyHandoffs: number;
  totalChangedFilesRecorded: number;
  cliUsage: Record<string, { runs: number; exhaustions: number; completions: number }>;
}

export function computeRelayStats(relayHome?: string): RelayStats {
  const sessions = listSessions(relayHome);
  const cliUsage: RelayStats["cliUsage"] = {};
  let completedSessions = 0;
  let pausedSessions = 0;
  let totalSteps = 0;
  let exhaustionHandoffs = 0;
  let hotkeyHandoffs = 0;
  let totalChangedFilesRecorded = 0;

  for (const s of sessions) {
    if (s.status === "completed") completedSessions++;
    if (s.status === "paused_for_resume") pausedSessions++;
    for (const st of s.steps) {
      totalSteps++;
      totalChangedFilesRecorded += st.changedFilesCount;
      const bucket = (cliUsage[st.cliId] ??= {
        runs: 0,
        exhaustions: 0,
        completions: 0,
      });
      bucket.runs++;
      if (st.outcome === "exhausted") {
        exhaustionHandoffs++;
        bucket.exhaustions++;
      } else if (st.outcome === "user_hotkey_switch") {
        hotkeyHandoffs++;
      } else if (st.outcome === "completed") {
        bucket.completions++;
      }
    }
  }

  return {
    totalSessions: sessions.length,
    completedSessions,
    pausedSessions,
    totalSteps,
    exhaustionHandoffs,
    hotkeyHandoffs,
    totalChangedFilesRecorded,
    cliUsage,
  };
}

export interface WrittenHandoffBundle {
  stepRecord: StepRecord;
  handoffPath: string;
  handoffMarkdown: string;
  diffPath: string;
  cleanLogPath: string;
}

/**
 * Persist complete, un-truncated step logs, full workspace diff, and universal handoff bundle.
 * Completeness is prioritized over aggressive truncation: full logs and full diffs are ALWAYS
 * saved cleanly on disk and embedded (with disk paths included for ultra-large files).
 */
export function writeHandoffBundle(params: {
  session: RelaySession;
  stepNumber: number;
  cliId: string;
  mode: "interactive" | "headless";
  startedAt: string;
  endedAt: string;
  exitCode: number | null;
  outcome: StepRecord["outcome"];
  exhaustionReason?: string;
  rawOutput: string;
  streamedRawLogPath?: string;
  userInputLines?: string[];
  delta: WorkspaceDelta;
  redactSecrets: boolean;
  locale?: RelayLocale;
}): WrittenHandoffBundle {
  const {
    session,
    stepNumber,
    cliId,
    mode,
    startedAt,
    endedAt,
    exitCode,
    outcome,
    exhaustionReason,
    rawOutput,
    streamedRawLogPath,
    userInputLines = [],
    delta,
    redactSecrets,
    locale = "zh",
  } = params;

  const dir = session.sessionDir;
  mkdirSync(dir, { recursive: true });

  const rawLogPath = join(dir, `step-${stepNumber}.raw.log`);
  const cleanLogPath = join(dir, `step-${stepNumber}.clean.log`);
  const diffPath = join(dir, `diff-${stepNumber}.patch`);
  const handoffPath = join(dir, `handoff-${stepNumber}.md`);

  // Read complete on-disk streamed log when available so multi-hour sessions never lose early lines
  const fullRawSource =
    streamedRawLogPath && existsSync(streamedRawLogPath)
      ? readFileSync(streamedRawLogPath, "utf8")
      : rawOutput;

  const cleanedLog = cleanTranscript(fullRawSource, redactSecrets);
  // Save redacted clean text into rawLogPath when redactSecrets is on so secrets never remain on disk
  writeFileSync(rawLogPath, redactSecrets ? cleanedLog : fullRawSource, "utf8");
  writeFileSync(cleanLogPath, cleanedLog, "utf8");
  writeFileSync(
    diffPath,
    delta.fullPatchText || "# (当前工作区尚无文件改动)\n",
    "utf8",
  );
  // Remove temporary stream file once canonical raw/clean logs are durably persisted
  if (
    streamedRawLogPath &&
    streamedRawLogPath !== rawLogPath &&
    existsSync(streamedRawLogPath)
  ) {
    try {
      rmSync(streamedRawLogPath, { force: true });
    } catch {
      // non-fatal cleanup
    }
  }

  const safeUserInputs = userInputLines.map((line) =>
    redactSecrets ? maskSecrets(line) : line,
  );
  const safeExhaustionReason =
    exhaustionReason && redactSecrets
      ? maskSecrets(exhaustionReason)
      : exhaustionReason;

  // Auto-populate session.originalPrompt from captured interactive user inputs when started via desktop shortcut
  if (!session.originalPrompt && safeUserInputs.length > 0) {
    session.originalPrompt = safeUserInputs.join("\n");
    writeFileSync(join(dir, "prompt.md"), session.originalPrompt + "\n", "utf8");
  }
  const safeOriginalPrompt = session.originalPrompt
    ? redactSecrets
      ? maskSecrets(session.originalPrompt)
      : session.originalPrompt
    : "";

  // Build complete, structured universal handoff markdown
  const isEn = locale === "en";
  const historyLines = isEn
    ? [
        ...session.steps.map(
          (s) =>
            `- Step ${s.step}: \`${s.cliId}\` (${s.mode}), outcome: \`${s.outcome}\`${s.exhaustionReason ? ` (${s.exhaustionReason})` : ""}, changed files: ${s.changedFilesCount}, full log: \`${s.cleanLogPath}\``,
        ),
        `- Step ${stepNumber} (interrupted): \`${cliId}\` (${mode}), outcome: \`${outcome}\`${safeExhaustionReason ? ` (${safeExhaustionReason})` : ""}, changed files: ${delta.changedFiles.length}, full log: \`${cleanLogPath}\``,
      ]
    : [
        ...session.steps.map(
          (s) =>
            `- 第 ${s.step} 棒：\`${s.cliId}\`（${s.mode}），结果：\`${s.outcome}\`${s.exhaustionReason ? `（${s.exhaustionReason}）` : ""}，变更文件数：${s.changedFilesCount}，完整日志：\`${s.cleanLogPath}\``,
        ),
        `- 第 ${stepNumber} 棒（刚中断）：\`${cliId}\`（${mode}），结果：\`${outcome}\`${safeExhaustionReason ? `（${safeExhaustionReason}）` : ""}，变更文件数：${delta.changedFiles.length}，完整日志：\`${cleanLogPath}\``,
      ];

  // Embed full diff and full cleaned log directly unless truly gigantic (> 512 KB each),
  // in which case embed a generous view AND point directly to the exact complete file on disk!
  const MAX_EMBED_CHARS = 512_000;
  const embeddedDiff =
    delta.fullPatchText.length <= MAX_EMBED_CHARS
      ? delta.fullPatchText ||
        (isEn ? "(no workspace file changes yet)" : "（当前工作区暂无文件改动）")
      : delta.fullPatchText.slice(0, MAX_EMBED_CHARS) +
        (isEn
          ? `\n\n[Full diff exceeds 512KB; complete lossless patch saved at: ${diffPath}]`
          : `\n\n[完整 diff 超过 512KB，全部内容已无损保存在：${diffPath}]`);
  const embeddedLog =
    cleanedLog.length <= MAX_EMBED_CHARS
      ? cleanedLog || (isEn ? "(no terminal output recorded)" : "（无终端输出记录）")
      : cleanedLog.slice(0, 64_000) +
        (isEn
          ? `\n\n...[Middle portion preserved on disk at: ${cleanLogPath}]...\n\n`
          : `\n\n...[中段完整记录请直接阅读文件：${cleanLogPath}]...\n\n`) +
        cleanedLog.slice(-(MAX_EMBED_CHARS - 64_000));

  const userInputSection =
    safeUserInputs.length > 0
      ? [
          "",
          isEn
            ? "## 1.5 User Interactive Prompts Captured This Turn"
            : "## 1.5 用户本轮在交互终端中输入的指令记录",
          ...safeUserInputs.map((line, idx) => `${idx + 1}. ${line}`),
        ]
      : [];

  const digest = extractHandoffDigest(cleanedLog);
  const branchLabel = delta.isGit
    ? `${delta.gitBranch ?? "unborn"} (HEAD: ${delta.gitHead ? delta.gitHead.slice(0, 10) : "unborn"})`
    : isEn
      ? "Non-Git directory"
      : "非 Git 目录";

  const handoffMarkdown = isEn
    ? [
        `# CLI-Relay Complete Task Handoff (Step ${stepNumber} -> Next CLI)`,
        "",
        "## Handoff Instructions",
        `- You are taking over a task interrupted in \`${cliId}\` inside working directory \`${session.cwd}\`.`,
        "- All code and file edits from the previous CLI are already preserved on disk in this directory.",
        "- **Inspect existing changes first. Do NOT redo completed work — resume cleanly from the breakpoint and verify.**",
        "- Full lossless archive paths on disk:",
        `  - This handoff doc: \`${handoffPath}\``,
        `  - Full workspace patch: \`${diffPath}\``,
        `  - Complete previous terminal log: \`${cleanLogPath}\``,
        "",
        "## 0. Breakpoint Digest (0-Token Local Extraction)",
        `- Branch / State: \`${branchLabel}\``,
        `- Interrupt Outcome: \`${outcome}\`${safeExhaustionReason ? ` (${safeExhaustionReason})` : ""}`,
        ...(delta.instructionFiles && delta.instructionFiles.length > 0
          ? [`- Project Rule Files (follow these): ${delta.instructionFiles.map((f) => `\`${f}\``).join(", ")}`]
          : []),
        `- Changed Files (${delta.changedFiles.length}): ${delta.changedFiles.length > 0 ? delta.changedFiles.slice(0, 20).join(", ") + (delta.changedFiles.length > 20 ? ` (+${delta.changedFiles.length - 20} more)` : "") : "none"}`,
        ...(digest.errorHints.length > 0
          ? [
              "- Recent Error / Test Failure Hints:",
              ...digest.errorHints.map((e) => `  - \`${e}\``),
            ]
          : []),
        ...(digest.tailLines.length > 0
          ? [
              "",
              "### Last 25 Lines Before Interruption",
              "```text",
              digest.tailLines.join("\n"),
              "```",
            ]
          : []),
        "",
        "## 1. Original Task Goal",
        safeOriginalPrompt || "(Started interactively without an initial CLI prompt — see captured prompts and full terminal log below)",
        ...userInputSection,
        "",
        "## 2. Relay History & Interrupt Reason",
        ...historyLines,
        "",
        "## 3. Current Workspace Snapshot (Read-Only)",
        `- Repository Type: ${delta.isGit ? `Git (branch: ${delta.gitBranch ?? "unborn"} · HEAD: ${delta.gitHead ?? "unborn"})` : "Non-Git directory"}`,
        `- Changed Files (${delta.changedFiles.length}):`,
        delta.changedFiles.length > 0
          ? delta.changedFiles.map((f) => `  - ${f}`).join("\n")
          : "  - (none)",
        "",
        "### File Status Summary",
        "```text",
        delta.statusShort || "(clean)",
        "```",
        ...(delta.diffStat
          ? ["", "### Diff Stat", "```text", delta.diffStat, "```"]
          : []),
        "",
        "## 4. Complete Workspace Diff",
        "```diff",
        embeddedDiff,
        "```",
        "",
        "## 5. Complete Previous Terminal Transcript",
        "```text",
        embeddedLog,
        "```",
        "",
      ].join("\n")
    : [
        `# CLI-Relay 完整任务交接单（第 ${stepNumber} 棒 → 下一棒）`,
        "",
        "## 接棒指示",
        `- 你正在接力上一棒（\`${cliId}\`）在工作目录 \`${session.cwd}\` 中断的任务。`,
        "- 上一棒已落盘的代码与文件改动均完整保留在当前工作目录中。",
        "- **请先核对已有改动，不要推倒重做已经正确完成的部分，直接从断点继续完成剩余任务并做好验证。**",
        `- 完整档案路径（如需查阅原始文件）：`,
        `  - 本交接单：\`${handoffPath}\``,
        `  - 完整工作区变更补丁：\`${diffPath}\``,
        `  - 上一棒完整终端日志：\`${cleanLogPath}\``,
        "",
        "## 0. 断点速览（0 Token 本地自动提取）",
        `- 当前分支 / 状态：\`${branchLabel}\``,
        `- 中断结果：\`${outcome}\`${safeExhaustionReason ? `（${safeExhaustionReason}）` : ""}`,
        ...(delta.instructionFiles && delta.instructionFiles.length > 0
          ? [`- 项目规则文件（接棒请遵循）：${delta.instructionFiles.map((f) => `\`${f}\``).join("、")}`]
          : []),
        `- 本轮变更文件（${delta.changedFiles.length} 个）：${delta.changedFiles.length > 0 ? delta.changedFiles.slice(0, 20).join("、") + (delta.changedFiles.length > 20 ? ` 等共 ${delta.changedFiles.length} 个` : "") : "无"}`,
        ...(digest.errorHints.length > 0
          ? [
              "- 捕获到的近期报错/失败提示：",
              ...digest.errorHints.map((e) => `  - \`${e}\``),
            ]
          : []),
        ...(digest.tailLines.length > 0
          ? [
              "",
              "### 中断前最后 25 行现场",
              "```text",
              digest.tailLines.join("\n"),
              "```",
            ]
          : []),
        "",
        "## 1. 原始任务目标",
        safeOriginalPrompt || "（用户通过交互界面直接启动，未在启动时附带首条提示词，请结合下方完整终端日志与改动继续）",
        ...userInputSection,
        "",
        "## 2. 接力历史与中断原因",
        ...historyLines,
        "",
        "## 3. 工作区当前状态（只读采集）",
        `- 仓库类型：${delta.isGit ? `Git（分支: ${delta.gitBranch ?? "unborn"} · HEAD: ${delta.gitHead ?? "unborn"}）` : "非 Git 目录"}`,
        `- 变更文件列表（共 ${delta.changedFiles.length} 个）：`,
        delta.changedFiles.length > 0
          ? delta.changedFiles.map((f) => `  - ${f}`).join("\n")
          : "  - （无）",
        "",
        "### 文件状态摘要",
        "```text",
        delta.statusShort || "(clean)",
        "```",
        ...(delta.diffStat
          ? ["", "### Diff 统计", "```text", delta.diffStat, "```"]
          : []),
        "",
        "## 4. 完整工作区代码改动（diff）",
        "```diff",
        embeddedDiff,
        "```",
        "",
        "## 5. 上一棒完整终端执行与对话记录",
        "```text",
        embeddedLog,
        "```",
        "",
      ].join("\n");

  writeFileSync(handoffPath, handoffMarkdown, "utf8");

  const stepRecord: StepRecord = {
    step: stepNumber,
    cliId,
    mode,
    startedAt,
    endedAt,
    exitCode,
    outcome,
    exhaustionReason: safeExhaustionReason,
    rawLogPath,
    cleanLogPath,
    diffPath,
    handoffPath,
    changedFilesCount: delta.changedFiles.length,
    changedFiles: delta.changedFiles.slice(0, 100),
  };

  session.steps.push(stepRecord);
  session.latestHandoffPath = handoffPath;
  saveSession(session);

  return {
    stepRecord,
    handoffPath,
    handoffMarkdown,
    diffPath,
    cleanLogPath,
  };
}

/**
 * Build the continuation prompt delivered to the target CLI.
 * - For `stdin` or `file-flag` delivery: delivers 100% complete `handoff-N.md`.
 * - For `positional` or `flag` delivery: inlines full handoff when within OS-safe length,
 *   or passes a concise bootstrap prompt referencing the exact complete on-disk `handoff-N.md`
 *   (avoiding Windows' 8191-char command-line limit with ZERO information loss!).
 */
export function buildContinuationPayload(params: {
  adapter: AdapterDefinition;
  mode: "interactive" | "headless";
  session: RelaySession;
  handoffPath: string;
  handoffMarkdown: string;
  diffPath: string;
  cleanLogPath: string;
  previousCliId: string;
  changedFiles: string[];
  maxInlinePromptChars: number;
  locale?: RelayLocale;
}): { prompt: string; handoffFilePath: string } {
  const {
    adapter,
    mode,
    session,
    handoffPath,
    handoffMarkdown,
    diffPath,
    cleanLogPath,
    previousCliId,
    changedFiles,
    maxInlinePromptChars,
    locale = "zh",
  } = params;
  const spec =
    mode === "headless" && adapter.headless
      ? adapter.headless
      : adapter.interactive;

  if (spec.delivery === "stdin" || spec.delivery === "file-flag") {
    return { prompt: handoffMarkdown, handoffFilePath: handoffPath };
  }

  if (handoffMarkdown.length <= maxInlinePromptChars) {
    return { prompt: handoffMarkdown, handoffFilePath: handoffPath };
  }

  // Safe bootstrap prompt for argv-limited CLIs: instructs target CLI to read the full un-truncated handoff file!
  const isEn = locale === "en";
  const fileList =
    changedFiles.length > 0
      ? changedFiles.slice(0, 30).join(", ") +
        (changedFiles.length > 30
          ? isEn
            ? ` (+${changedFiles.length - 30} more)`
            : ` 等共 ${changedFiles.length} 个文件`
          : "")
      : isEn
        ? "none"
        : "无";
  const shortGoal = session.originalPrompt
    ? session.originalPrompt.replace(/\r?\n+/g, " ").trim().slice(0, 500)
    : isEn
      ? "(see full transcript inside handoff file)"
      : "（见交接单中的完整对话日志）";
  // Single-line bootstrap avoids Windows CreateProcess/cmd newline argv truncation
  const bootstrap = isEn
    ? [
        `[CLI-Relay Handoff] You are continuing a task interrupted in ${previousCliId}.`,
        `Goal summary: ${shortGoal}.`,
        `Modified workspace files: ${fileList}.`,
        `Full lossless handoff bundle: ${handoffPath} (full patch: ${diffPath}; full log: ${cleanLogPath}).`,
        `Read ${handoffPath} completely first, inspect existing edits in this workspace without redoing completed work, then finish remaining tasks and verify.`,
      ].join(" ")
    : [
        `[CLI-Relay 接力] 你正在接手上一棒（${previousCliId}）中断的任务。`,
        `原始目标摘要：${shortGoal}。`,
        `当前目录已改动文件：${fileList}。`,
        `完整交接单已无损保存在：${handoffPath}（完整补丁：${diffPath}；完整日志：${cleanLogPath}）。`,
        `请立刻先完整读取上述交接单文件（${handoffPath}），核对当前目录已有改动，不要重复做已完成的部分，直接从断点继续完成剩余任务并验证。`,
      ].join(" ");

  return { prompt: bootstrap, handoffFilePath: handoffPath };
}
