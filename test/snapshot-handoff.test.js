import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAdapterById } from "../dist/adapters.js";
import {
  buildContinuationPayload,
  cleanSessions,
  computeRelayStats,
  createSession,
  extractHandoffDigest,
  findSession,
  listSessions,
  writeHandoffBundle,
} from "../dist/handoff.js";
import {
  captureWorkspaceBaseline,
  captureWorkspaceDelta,
} from "../dist/snapshot.js";

function git(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "ignore", windowsHide: true });
}

test("Git 仓库完整快照：捕获修改、暂存、未跟踪文本、跳过二进制、零仓库污染、脱敏密钥", async () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-git-repo-"));
  const home = mkdtempSync(join(tmpdir(), "relay-home-"));
  try {
    git(repo, ["init"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(join(repo, "app.ts"), "export const x = 1;\n", "utf8");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "init"]);

    const baseline = await captureWorkspaceBaseline(repo);
    assert.equal(baseline.isGit, true);
    assert.ok(baseline.gitHead);

    // Simulate CLI #1 modifying tracked file, adding untracked text & binary file
    writeFileSync(
      join(repo, "app.ts"),
      "export const x = 2;\n// key=sk-secretvalue1234567890\n",
      "utf8",
    );
    writeFileSync(join(repo, "new-module.ts"), "export const y = 99;\n", "utf8");
    writeFileSync(join(repo, "img.bin"), Buffer.from([0x89, 0x50, 0x4e, 0x00, 0x01]));

    const delta = await captureWorkspaceDelta(repo, baseline);
    assert.deepEqual(delta.changedFiles, ["app.ts", "img.bin", "new-module.ts"]);
    assert.ok(delta.fullPatchText.includes("export const x = 2;"));
    assert.ok(delta.fullPatchText.includes("export const y = 99;"));
    assert.ok(delta.fullPatchText.includes("[二进制文件"));
    assert.ok(!delta.fullPatchText.includes("sk-secretvalue1234567890"));

    // Write complete handoff bundle under isolated home (ZERO files added to repo!)
    const session = createSession({
      cwd: repo,
      originalPrompt: "重构 app.ts 并新增 new-module.ts",
      relayHome: home,
    });
    const bundle = writeHandoffBundle({
      session,
      stepNumber: 1,
      cliId: "codex",
      mode: "interactive",
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      exitCode: 1,
      outcome: "exhausted",
      exhaustionReason: "HTTP 429 usage limit",
      rawOutput: "\x1b[32mStep 1 done\x1b[0m\nBearer supersecret999999\nHTTP 429",
      delta,
      redactSecrets: true,
    });

    assert.equal(existsSync(join(repo, ".cli-relay")), false);
    assert.equal(existsSync(bundle.handoffPath), true);
    assert.equal(existsSync(bundle.diffPath), true);
    assert.equal(existsSync(bundle.cleanLogPath), true);
    assert.ok(bundle.handoffMarkdown.includes("重构 app.ts 并新增 new-module.ts"));
    assert.ok(bundle.handoffMarkdown.includes("export const y = 99;"));
    assert.ok(!bundle.handoffMarkdown.includes("supersecret999999"));

    // Verify long handoff uses safe file-reference bootstrap for argv-limited CLIs while stdin gets full markdown
    const bigPayload = "A".repeat(5000);
    const argvDelivery = buildContinuationPayload({
      adapter: getAdapterById("agy"),
      mode: "interactive",
      session,
      handoffPath: bundle.handoffPath,
      handoffMarkdown: bigPayload,
      diffPath: bundle.diffPath,
      cleanLogPath: bundle.cleanLogPath,
      previousCliId: "codex",
      changedFiles: delta.changedFiles,
      maxInlinePromptChars: 3200,
    });
    assert.ok(argvDelivery.prompt.length < 3200);
    assert.ok(!argvDelivery.prompt.includes("\n"));
    assert.ok(argvDelivery.prompt.includes(bundle.handoffPath));

    const stdinDelivery = buildContinuationPayload({
      adapter: getAdapterById("codex"),
      mode: "headless",
      session,
      handoffPath: bundle.handoffPath,
      handoffMarkdown: bigPayload,
      diffPath: bundle.diffPath,
      cleanLogPath: bundle.cleanLogPath,
      previousCliId: "agy",
      changedFiles: delta.changedFiles,
      maxInlinePromptChars: 3200,
    });
    assert.equal(stdinDelivery.prompt, bigPayload);

    // Session list, find, clean
    assert.equal(listSessions(home).length, 1);
    assert.equal(findSession(session.id.slice(0, 8), home).id, session.id);
    assert.equal(cleanSessions(home), 1);
    assert.equal(listSessions(home).length, 0);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("全新空 Git 仓库（unborn HEAD 无提交）与普通非 Git 目录均可完整捕获变更", async () => {
  const emptyGit = mkdtempSync(join(tmpdir(), "relay-unborn-"));
  const plainDir = mkdtempSync(join(tmpdir(), "relay-plain-"));
  try {
    git(emptyGit, ["init"]);
    const baseGit = await captureWorkspaceBaseline(emptyGit);
    assert.equal(baseGit.isGit, true);
    assert.equal(baseGit.gitHead, null);
    writeFileSync(join(emptyGit, "staged.txt"), "hello staged\n", "utf8");
    git(emptyGit, ["add", "staged.txt"]);
    writeFileSync(join(emptyGit, "untracked.txt"), "hello untracked\n", "utf8");
    const dGit = await captureWorkspaceDelta(emptyGit, baseGit);
    assert.ok(dGit.changedFiles.includes("staged.txt"));
    assert.ok(dGit.changedFiles.includes("untracked.txt"));
    assert.ok(dGit.fullPatchText.includes("hello staged"));
    assert.ok(dGit.fullPatchText.includes("hello untracked"));

    // Plain non-Git folder
    writeFileSync(join(plainDir, "keep.txt"), "v1\n", "utf8");
    writeFileSync(join(plainDir, "remove.txt"), "bye\n", "utf8");
    const basePlain = await captureWorkspaceBaseline(plainDir);
    assert.equal(basePlain.isGit, false);

    writeFileSync(join(plainDir, "keep.txt"), "v2-longer\n", "utf8");
    writeFileSync(join(plainDir, "added.txt"), "fresh\n", "utf8");
    rmSync(join(plainDir, "remove.txt"));
    const dPlain = await captureWorkspaceDelta(plainDir, basePlain);
    assert.deepEqual(dPlain.changedFiles, ["added.txt", "keep.txt", "remove.txt"]);
    assert.ok(dPlain.fullPatchText.includes("fresh"));
    assert.ok(dPlain.fullPatchText.includes("v2-longer"));
    assert.equal(readdirSync(plainDir).includes(".cli-relay"), false);

    // Home directory skips deep non-Git recursive scanning (instant desktop shortcut startup!)
    const { homedir } = await import("node:os");
    const t0 = Date.now();
    const homeBase = await captureWorkspaceBaseline(homedir());
    const elapsed = Date.now() - t0;
    assert.equal(homeBase.skippedDeepScan, true);
    assert.ok(elapsed < 1000, `home baseline took ${elapsed}ms (expected < 1000ms)`);
  } finally {
    rmSync(emptyGit, { recursive: true, force: true });
    rmSync(plainDir, { recursive: true, force: true });
  }
});

test("中文路径/子目录 Git 变更、本轮新增提交、超长流式日志无损落盘与交互输入自动归档", async () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-cjk-repo-"));
  const home = mkdtempSync(join(tmpdir(), "relay-cjk-home-"));
  try {
    git(repo, ["init"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(join(repo, "说明.md"), "初始版本\n", "utf8");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "init"]);

    const baseline = await captureWorkspaceBaseline(repo);

    // 1. Make an intermediate commit during the session
    writeFileSync(join(repo, "说明.md"), "第一阶段提交\n", "utf8");
    git(repo, ["add", "说明.md"]);
    git(repo, ["commit", "-m", "stage1"]);

    // 2. Also leave an unstaged edit + an untracked file inside a new Chinese subdirectory
    writeFileSync(join(repo, "说明.md"), "第一阶段提交\n第二阶段未提交改动\n", "utf8");
    mkdirSync(join(repo, "中文目录"), { recursive: true });
    writeFileSync(join(repo, "中文目录", "核心模块.ts"), "export const ok = true;\n", "utf8");

    const delta = await captureWorkspaceDelta(repo, baseline);
    // Must contain real UTF-8 CJK paths (zero octal escapes, zero duplicate `中文目录/` entry!)
    assert.ok(delta.changedFiles.includes("说明.md"));
    assert.ok(delta.changedFiles.includes("中文目录/核心模块.ts"));
    assert.ok(!delta.changedFiles.includes("中文目录/"));
    assert.ok(delta.fullPatchText.includes("Committed changes"));
    assert.ok(delta.fullPatchText.includes("第二阶段未提交改动"));
    assert.ok(delta.fullPatchText.includes("export const ok = true;"));

    // 3. Large >600KB streamed raw log preserves BOTH early and late markers AND cleans up temp stream file
    const session = createSession({
      cwd: repo,
      originalPrompt: "",
      relayHome: home,
    });
    const streamPath = join(session.sessionDir, "step-1.stream.log");
    const bigLog =
      "EARLY_MARKER_LINE_0001\n" +
      "X".repeat(600_000) +
      "\nLATE_MARKER_LINE_9999\n";
    writeFileSync(streamPath, bigLog, "utf8");

    const bundle = writeHandoffBundle({
      session,
      stepNumber: 1,
      cliId: "codex",
      mode: "interactive",
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      exitCode: 1,
      outcome: "exhausted",
      exhaustionReason: "HTTP 429",
      rawOutput: "LATE_MARKER_LINE_9999",
      streamedRawLogPath: streamPath,
      userInputLines: ["帮我实现中文模块", "Bearer secret-token-should-redact"],
      delta,
      redactSecrets: true,
    });

    // Temporary stream file was cleaned up so no duplicate raw log stays on disk
    assert.equal(existsSync(streamPath), false);
    const fullClean = readFileSync(bundle.cleanLogPath, "utf8");
    assert.ok(fullClean.includes("EARLY_MARKER_LINE_0001"));
    assert.ok(fullClean.includes("LATE_MARKER_LINE_9999"));
    assert.ok(bundle.handoffMarkdown.includes("EARLY_MARKER_LINE_0001"));
    assert.ok(bundle.handoffMarkdown.includes("LATE_MARKER_LINE_9999"));
    // Auto-populated originalPrompt from interactive userInputLines with secret redaction
    assert.ok(session.originalPrompt.includes("帮我实现中文模块"));
    assert.ok(bundle.handoffMarkdown.includes("## 1.5 用户本轮在交互终端中输入的指令记录"));
    assert.ok(!bundle.handoffMarkdown.includes("secret-token-should-redact"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("v1.1 断点速览（Git 分支 + 自动提取报错行 + 尾窗现场）与本地统计 computeRelayStats", async () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-digest-repo-"));
  const home = mkdtempSync(join(tmpdir(), "relay-digest-home-"));
  try {
    git(repo, ["init", "-b", "feat/auth-v2"]);
    git(repo, ["config", "user.email", "test@example.com"]);
    git(repo, ["config", "user.name", "Test"]);
    writeFileSync(join(repo, "index.ts"), "export const a = 1;\n", "utf8");
    writeFileSync(join(repo, "CLAUDE.md"), "# Project Rules\n", "utf8");
    writeFileSync(join(repo, "AGENTS.md"), "# Agent Rules\n", "utf8");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-m", "init"]);

    const baseline = await captureWorkspaceBaseline(repo);
    assert.equal(baseline.gitBranch, "feat/auth-v2");

    writeFileSync(join(repo, "index.ts"), "export const a = 2;\n", "utf8");
    const delta = await captureWorkspaceDelta(repo, baseline);
    assert.equal(delta.gitBranch, "feat/auth-v2");
    assert.deepEqual(delta.instructionFiles, ["AGENTS.md", "CLAUDE.md"]);

    const sampleLog = [
      "Building TypeScript...",
      "src/auth.ts(42,5): error TS2345: Argument of type 'string' is not assignable",
      "FAIL test/auth.test.js",
      "AssertionError: expected 200 to equal 401",
      "Error: HTTP 429 Too Many Requests",
    ].join("\n");

    const digest = extractHandoffDigest(sampleLog);
    assert.ok(digest.errorHints.some((l) => l.includes("error TS2345")));
    assert.ok(digest.errorHints.some((l) => l.includes("AssertionError")));
    assert.equal(digest.tailLines.length, 5);

    const session = createSession({ cwd: repo, originalPrompt: "修复 auth 校验", relayHome: home });
    const bundle = writeHandoffBundle({
      session,
      stepNumber: 1,
      cliId: "codex",
      mode: "interactive",
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      exitCode: 1,
      outcome: "exhausted",
      exhaustionReason: "HTTP 429",
      rawOutput: sampleLog,
      delta,
      redactSecrets: true,
    });
    assert.ok(bundle.handoffMarkdown.includes("## 0. 断点速览（0 Token 本地自动提取）"));
    assert.ok(bundle.handoffMarkdown.includes("feat/auth-v2"));
    assert.ok(bundle.handoffMarkdown.includes("error TS2345"));
    assert.ok(bundle.handoffMarkdown.includes("### 中断前最后 25 行现场"));

    const stats = computeRelayStats(home);
    assert.equal(stats.totalSessions, 1);
    assert.equal(stats.totalSteps, 1);
    assert.equal(stats.exhaustionHandoffs, 1);
    assert.equal(stats.totalChangedFilesRecorded, 1);
    assert.equal(stats.cliUsage.codex.exhaustions, 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
