import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { redactSecrets } from "./sanitize.js";

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".cli-relay",
  // OS / home-directory heavy folders (never project source code)
  "AppData",
  "Application Data",
  "Local Settings",
  "Library",
  "Pictures",
  "Videos",
  "Music",
  "Downloads",
  "OneDrive",
  "NTUSER.DAT",
  ".cache",
  ".npm",
  ".pnpm-store",
  ".cargo",
  ".rustup",
  ".vscode",
  ".cursor",
  ".codex",
  ".claude",
  ".gemini",
]);

export interface FileDigestEntry {
  size: number;
  mtimeMs: number;
}

export interface WorkspaceBaseline {
  cwd: string;
  capturedAt: string;
  isGit: boolean;
  gitHead: string | null;
  gitBranch: string | null;
  gitStatusBefore: string;
  /** True when cwd is a broad non-Git user root (e.g. home dir / drive root) where recursive scanning is skipped for instant launch */
  skippedDeepScan?: boolean;
  fileMap: Record<string, FileDigestEntry>;
}

const PROJECT_INSTRUCTION_FILES = [
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
  "QWEN.md",
  ".cursorrules",
  ".github/copilot-instructions.md",
] as const;

export function detectProjectInstructionFiles(cwd: string): string[] {
  return PROJECT_INSTRUCTION_FILES.filter((rel) => existsSync(join(cwd, rel)));
}

export interface WorkspaceDelta {
  isGit: boolean;
  gitHead: string | null;
  gitBranch?: string | null;
  instructionFiles?: string[];
  statusShort: string;
  diffStat: string;
  changedFiles: string[];
  /** Complete unified patch + untracked/modified text file blocks (zero truncation of code edits) */
  fullPatchText: string;
}

async function runGit(
  cwd: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    // `-c core.quotepath=false` ensures CJK / Unicode filenames are returned as real UTF-8, never octal escapes!
    const res = await execFileAsync("git", ["-c", "core.quotepath=false", ...args], {
      cwd,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, stdout: res.stdout, stderr: res.stderr };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

function isProbablyBinary(buf: Buffer): boolean {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function isBroadNonProjectRoot(cwd: string): boolean {
  const norm = resolve(cwd).toLowerCase();
  const home = resolve(homedir()).toLowerCase();
  if (norm === home) return true;
  if (dirname(norm) === norm) return true; // filesystem root: C:\ or /
  for (const sub of ["desktop", "downloads", "documents"]) {
    if (norm === join(home, sub).toLowerCase()) return true;
  }
  return false;
}

/**
 * Fast metadata-only non-Git scanner (statSync only, zero full-disk hashing at startup,
 * bounded to 2,500 files and 800 ms deadline so launching a CLI shortcut is always instant!).
 */
function scanNonGitFiles(
  rootDir: string,
  maxFiles = 2500,
  maxDurationMs = 800,
): Record<string, FileDigestEntry> {
  const out: Record<string, FileDigestEntry> = {};
  let count = 0;
  const deadline = Date.now() + maxDurationMs;

  const walk = (dir: string, depth: number) => {
    if (count >= maxFiles || depth > 8 || Date.now() > deadline) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (count >= maxFiles || Date.now() > deadline) break;
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) walk(join(dir, ent.name), depth + 1);
      } else if (ent.isFile()) {
        const full = join(dir, ent.name);
        const rel = relative(rootDir, full).replaceAll("\\", "/");
        try {
          const st = statSync(full);
          out[rel] = { size: st.size, mtimeMs: Math.trunc(st.mtimeMs) };
          count++;
        } catch {
          // ignore unreadable files
        }
      }
    }
  };
  walk(rootDir, 0);
  return out;
}

/**
 * Read-only workspace baseline capture. Never modifies any file inside cwd.
 * Skips deep non-Git scanning on OS home/root directories so desktop shortcuts open instantaneously.
 */
export async function captureWorkspaceBaseline(
  cwd: string,
  _maxFileBytes = 524_288,
): Promise<WorkspaceBaseline> {
  const check = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  const isGit = check.ok && check.stdout.trim() === "true";
  if (isGit) {
    const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
    const branchRes = await runGit(cwd, ["symbolic-ref", "--short", "HEAD"]);
    const statusRes = await runGit(cwd, ["status", "--short"]);
    const headSha = headRes.ok ? headRes.stdout.trim() : null;
    const gitBranch = branchRes.ok
      ? branchRes.stdout.trim()
      : headSha
        ? `HEAD (detached at ${headSha.slice(0, 7)})`
        : null;
    return {
      cwd,
      capturedAt: new Date().toISOString(),
      isGit: true,
      gitHead: headSha,
      gitBranch,
      gitStatusBefore: statusRes.stdout.trim(),
      fileMap: {},
    };
  }

  if (isBroadNonProjectRoot(cwd)) {
    return {
      cwd,
      capturedAt: new Date().toISOString(),
      isGit: false,
      gitHead: null,
      gitBranch: null,
      gitStatusBefore: "",
      skippedDeepScan: true,
      fileMap: {},
    };
  }

  return {
    cwd,
    capturedAt: new Date().toISOString(),
    isGit: false,
    gitHead: null,
    gitBranch: null,
    gitStatusBefore: "",
    fileMap: scanNonGitFiles(cwd),
  };
}

function formatEmbeddedTextFile(
  cwd: string,
  relPath: string,
  label: string,
  maxBytes: number,
  redact: boolean,
): string {
  const full = join(cwd, relPath);
  if (!existsSync(full)) return "";
  try {
    const st = statSync(full);
    if (!st.isFile()) return "";
    if (st.size > maxBytes) {
      return `### ${label}: ${relPath}\n[文件大小 ${st.size} 字节，超出内联上限 ${maxBytes} 字节，请直接读取磁盘文件 ${full}]\n`;
    }
    const buf = readFileSync(full);
    if (isProbablyBinary(buf)) {
      return `### ${label}: ${relPath}\n[二进制文件，${st.size} 字节]\n`;
    }
    const text = buf.toString("utf8");
    const safe = redact ? redactSecrets(text) : text;
    return `### ${label}: ${relPath}\n\`\`\`\n${safe}\n\`\`\`\n`;
  } catch {
    return `### ${label}: ${relPath}\n[无法读取该文件]\n`;
  }
}

/**
 * Read-only complete workspace delta capture (0 tokens, zero writes in cwd).
 * Works cleanly for Git repos (including brand-new repos with unborn HEAD) AND plain non-Git folders.
 */
export async function captureWorkspaceDelta(
  cwd: string,
  baseline: WorkspaceBaseline,
  opts: {
    maxUntrackedFileBytes?: number;
    redact?: boolean;
    /** When true (manual `cli-relay handoff` in a non-Git folder), snapshots the most recently modified text files instead of diffing baseline against itself. */
    includeExistingFilesIfNonGit?: boolean;
  } = {},
): Promise<WorkspaceDelta> {
  const maxBytes = opts.maxUntrackedFileBytes ?? 524_288;
  const redact = opts.redact !== false;

  if (baseline.isGit) {
    const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
    const currentHead = headRes.ok ? headRes.stdout.trim() : null;
    const branchRes = await runGit(cwd, ["symbolic-ref", "--short", "HEAD"]);
    const currentBranch = branchRes.ok
      ? branchRes.stdout.trim()
      : currentHead
        ? `HEAD (detached at ${currentHead.slice(0, 7)})`
        : null;
    // `-uall` lists individual untracked files cleanly instead of trailing `dir/` entries
    const statusRes = await runGit(cwd, ["status", "--short", "-uall"]);
    const statusShort = statusRes.stdout.trimEnd();

    let diffStat = "";
    let diffBody = "";

    if (currentHead) {
      const statRes = await runGit(cwd, ["diff", "--stat", "HEAD"]);
      const patchRes = await runGit(cwd, ["diff", "HEAD"]);
      diffStat = statRes.stdout.trimEnd();
      diffBody = patchRes.stdout;
      // Also include commits made during the session if HEAD advanced!
      if (baseline.gitHead && baseline.gitHead !== currentHead) {
        const commitLog = await runGit(cwd, [
          "log",
          "--oneline",
          `${baseline.gitHead}..${currentHead}`,
        ]);
        const commitDiff = await runGit(cwd, [
          "diff",
          baseline.gitHead,
          currentHead,
        ]);
        diffStat =
          `[本轮新增提交]\n${commitLog.stdout.trimEnd()}\n\n${diffStat}`.trim();
        diffBody =
          `# Committed changes (${baseline.gitHead.slice(0, 8)}..${currentHead.slice(0, 8)})\n` +
          commitDiff.stdout +
          (diffBody ? `\n# Uncommitted working tree changes\n${diffBody}` : "");
      }
    } else {
      // Unborn HEAD (fresh `git init` with 0 commits): collect staged + unstaged separately
      const stagedStat = await runGit(cwd, ["diff", "--cached", "--stat"]);
      const stagedPatch = await runGit(cwd, ["diff", "--cached"]);
      const unstagedStat = await runGit(cwd, ["diff", "--stat"]);
      const unstagedPatch = await runGit(cwd, ["diff"]);
      diffStat = [stagedStat.stdout.trimEnd(), unstagedStat.stdout.trimEnd()]
        .filter(Boolean)
        .join("\n");
      diffBody = [stagedPatch.stdout, unstagedPatch.stdout]
        .filter(Boolean)
        .join("\n");
    }

    const untrackedRes = await runGit(cwd, [
      "ls-files",
      "--others",
      "--exclude-standard",
    ]);
    const untrackedFiles = untrackedRes.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const changedSet = new Set<string>();
    for (const line of statusShort.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let pathPart = line.slice(3).trim();
      // Handle Git rename / copy entries (`old.ts -> new.ts`) cleanly
      if (pathPart.includes(" -> ")) {
        pathPart = pathPart.split(" -> ").pop()!.trim();
      }
      pathPart = pathPart.replace(/^"(.*)"$/, "$1");
      if (pathPart) changedSet.add(pathPart);
    }
    for (const u of untrackedFiles) changedSet.add(u);

    const sections: string[] = [];
    if (diffBody.trim()) {
      sections.push(
        "# Git Unified Diff\n\n" + (redact ? redactSecrets(diffBody) : diffBody),
      );
    }
    if (untrackedFiles.length > 0) {
      const blocks = untrackedFiles.map((f) =>
        formatEmbeddedTextFile(cwd, f, "新增未跟踪文件", maxBytes, redact),
      );
      sections.push("# Untracked New Files\n\n" + blocks.join("\n"));
    }

    return {
      isGit: true,
      gitHead: currentHead,
      gitBranch: currentBranch,
      instructionFiles: detectProjectInstructionFiles(cwd),
      statusShort,
      diffStat,
      changedFiles: [...changedSet].sort(),
      fullPatchText: sections.join("\n\n").trim(),
    };
  }

  // Non-Git directory: skip deep scan on broad home/root dirs; otherwise compare fast stat metadata
  if (baseline.skippedDeepScan) {
    return {
      isGit: false,
      gitHead: null,
      gitBranch: null,
      instructionFiles: detectProjectInstructionFiles(cwd),
      statusShort: "(在用户主目录或系统根目录启动，已跳过全盘递归扫描；建议在具体项目目录中使用以获得完整代码 diff)",
      diffStat: "非 Git 根目录（未执行全盘文件 diff）",
      changedFiles: [],
      fullPatchText: "",
    };
  }

  const after = scanNonGitFiles(cwd);

  if (opts.includeExistingFilesIfNonGit) {
    // Manual handoff in a non-Git project: include up to 40 most-recently-modified files
    // within a bounded 512 KB total budget so the next CLI immediately receives real workspace context.
    const ranked = Object.entries(after)
      .sort((a, b) => b[1].mtimeMs - a[1].mtimeMs)
      .slice(0, 40);
    const selected = ranked.map(([rel]) => rel).sort();
    const statusLines = selected.map((f) => `F  ${f}`);
    const blocks: string[] = [];
    let embeddedBytes = 0;
    const TOTAL_BUDGET = 524_288;
    for (const rel of selected) {
      const meta = after[rel];
      if (embeddedBytes + meta.size > TOTAL_BUDGET) {
        blocks.push(`### 工作区文件: ${rel}\n[超出总内联预算，请直接读取磁盘文件 ${join(cwd, rel)}]\n`);
        continue;
      }
      const block = formatEmbeddedTextFile(cwd, rel, "工作区文件", maxBytes, redact);
      if (block) {
        blocks.push(block);
        embeddedBytes += Buffer.byteLength(block, "utf8");
      }
    }
    return {
      isGit: false,
      gitHead: null,
      gitBranch: null,
      instructionFiles: detectProjectInstructionFiles(cwd),
      statusShort: statusLines.join("\n"),
      diffStat: `非 Git 工作区快照：已采集 ${selected.length} 个项目文件（共扫描 ${Object.keys(after).length} 个）`,
      changedFiles: selected,
      fullPatchText: blocks.join("\n").trim(),
    };
  }

  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const [rel, meta] of Object.entries(after)) {
    const prev = baseline.fileMap[rel];
    if (!prev) added.push(rel);
    else if (prev.size !== meta.size || prev.mtimeMs !== meta.mtimeMs) modified.push(rel);
  }
  for (const rel of Object.keys(baseline.fileMap)) {
    if (!after[rel]) deleted.push(rel);
  }
  added.sort();
  modified.sort();
  deleted.sort();

  const statusLines = [
    ...added.map((f) => `A  ${f}`),
    ...modified.map((f) => `M  ${f}`),
    ...deleted.map((f) => `D  ${f}`),
  ];
  const blocks = [
    ...added.map((f) =>
      formatEmbeddedTextFile(cwd, f, "新增文件", maxBytes, redact),
    ),
    ...modified.map((f) =>
      formatEmbeddedTextFile(cwd, f, "已修改文件", maxBytes, redact),
    ),
    ...deleted.map((f) => `### 已删除文件: ${f}\n`),
  ];

  return {
    isGit: false,
    gitHead: null,
    gitBranch: null,
    instructionFiles: detectProjectInstructionFiles(cwd),
    statusShort: statusLines.join("\n"),
    diffStat: `非 Git 目录文件变更：新增 ${added.length}、修改 ${modified.length}、删除 ${deleted.length}`,
    changedFiles: [...added, ...modified, ...deleted],
    fullPatchText: blocks.join("\n").trim(),
  };
}
