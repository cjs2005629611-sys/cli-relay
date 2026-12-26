import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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
]);

export interface FileDigestEntry {
  size: number;
  mtimeMs: number;
  sha256: string;
}

export interface WorkspaceBaseline {
  cwd: string;
  capturedAt: string;
  isGit: boolean;
  gitHead: string | null;
  gitStatusBefore: string;
  fileMap: Record<string, FileDigestEntry>;
}

export interface WorkspaceDelta {
  isGit: boolean;
  gitHead: string | null;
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

function scanNonGitFiles(
  rootDir: string,
  maxFileBytes: number,
  maxFiles = 4000,
): Record<string, FileDigestEntry> {
  const out: Record<string, FileDigestEntry> = {};
  let count = 0;

  const walk = (dir: string) => {
    if (count >= maxFiles) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (count >= maxFiles) break;
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) walk(join(dir, ent.name));
      } else if (ent.isFile()) {
        const full = join(dir, ent.name);
        const rel = relative(rootDir, full).replaceAll("\\", "/");
        try {
          const st = statSync(full);
          let sha256 = `size:${st.size}:mtime:${Math.trunc(st.mtimeMs)}`;
          if (st.size <= maxFileBytes) {
            const buf = readFileSync(full);
            sha256 = createHash("sha256").update(buf).digest("hex");
          }
          out[rel] = { size: st.size, mtimeMs: st.mtimeMs, sha256 };
          count++;
        } catch {
          // ignore unreadable files
        }
      }
    }
  };
  walk(rootDir);
  return out;
}

/**
 * Read-only workspace baseline capture. Never modifies any file inside cwd.
 */
export async function captureWorkspaceBaseline(
  cwd: string,
  maxFileBytes = 524_288,
): Promise<WorkspaceBaseline> {
  const check = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  const isGit = check.ok && check.stdout.trim() === "true";
  if (isGit) {
    const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
    const statusRes = await runGit(cwd, ["status", "--short"]);
    return {
      cwd,
      capturedAt: new Date().toISOString(),
      isGit: true,
      gitHead: headRes.ok ? headRes.stdout.trim() : null,
      gitStatusBefore: statusRes.stdout.trim(),
      fileMap: {},
    };
  }

  return {
    cwd,
    capturedAt: new Date().toISOString(),
    isGit: false,
    gitHead: null,
    gitStatusBefore: "",
    fileMap: scanNonGitFiles(cwd, maxFileBytes),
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
  opts: { maxUntrackedFileBytes?: number; redact?: boolean } = {},
): Promise<WorkspaceDelta> {
  const maxBytes = opts.maxUntrackedFileBytes ?? 524_288;
  const redact = opts.redact !== false;

  if (baseline.isGit) {
    const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
    const currentHead = headRes.ok ? headRes.stdout.trim() : null;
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
      const pathPart = line.slice(3).trim().replace(/^"(.*)"$/, "$1");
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
      statusShort,
      diffStat,
      changedFiles: [...changedSet].sort(),
      fullPatchText: sections.join("\n\n").trim(),
    };
  }

  // Non-Git directory: compare current file map against baseline
  const after = scanNonGitFiles(cwd, maxBytes);
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  for (const [rel, meta] of Object.entries(after)) {
    const prev = baseline.fileMap[rel];
    if (!prev) added.push(rel);
    else if (prev.sha256 !== meta.sha256) modified.push(rel);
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
    statusShort: statusLines.join("\n"),
    diffStat: `非 Git 目录文件变更：新增 ${added.length}、修改 ${modified.length}、删除 ${deleted.length}`,
    changedFiles: [...added, ...modified, ...deleted],
    fullPatchText: blocks.join("\n").trim(),
  };
}
