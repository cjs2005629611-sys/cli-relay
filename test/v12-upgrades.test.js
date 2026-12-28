import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAdapterById } from "../dist/adapters.js";
import { parseCliArgs } from "../dist/cli.js";
import { runInteractiveDemo } from "../dist/demo.js";
import { manualHandoffWorkspace, resumeSavedSession } from "../dist/engine.js";
import { buildContinuationPayload, createSession, writeHandoffBundle } from "../dist/handoff.js";
import { formatResetCountdown, resolveLocale } from "../dist/i18n.js";
import { createStreamingSecretRedactor, redactSecrets } from "../dist/sanitize.js";
import { captureWorkspaceBaseline, captureWorkspaceDelta } from "../dist/snapshot.js";

function git(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "ignore", windowsHide: true });
}

test("v1.2 安全回归：跨 PTY 分块切碎的 API Key、新版密钥与多行 PEM 私钥绝不泄漏到磁盘", () => {
  // Construct synthetic tokens dynamically so GitHub Push Protection never flags test fixtures
  const tokXai = ["xai", "-", "AbCdEf1234567890GhIjKl"].join("");
  const tokGroq = ["gsk", "_", "1234567890abcdefghij123456"].join("");
  const tokHf = ["hf", "_", "AbCdEfGhIjKlMnOpQrStUvWx"].join("");
  const tokNpm = ["npm", "_", "1234567890ABCDEFGHIJ1234"].join("");
  const tokGl = ["glpat", "-", "abcDEF1234567890_-xy"].join("");
  const tokSplitSk = ["sk", "-proj-", "splitAcrossMultipleChunks987654"].join("");
  const pemBegin = ["-----BEGIN ", "RSA PRIVATE KEY-----"].join("");
  const pemEnd = ["-----END ", "RSA PRIVATE KEY-----"].join("");

  // 1. New provider secret classes (xai, Groq gsk_, HuggingFace hf_, npm_, GitLab glpat-)
  const rawNewSecrets = [
    `XAI=${tokXai}`,
    `GROQ=${tokGroq}`,
    `HF=${tokHf}`,
    `NPM=${tokNpm}`,
    `GL=${tokGl}`,
  ].join("\n");
  const redacted = redactSecrets(rawNewSecrets);
  for (const leak of [tokXai, tokGroq, tokHf, tokNpm, tokGl]) {
    assert.ok(!redacted.includes(leak), `secret leaked: ${leak}`);
  }

  // 2. Chunk-boundary streaming redactor: feed 4-byte tiny slices splitting API keys & multi-line PEM!
  const streamInput = [
    "Normal log line 1",
    "Authorization: Bearer super_split_token_9988776655",
    `key=${tokSplitSk}`,
    pemBegin,
    "MIIEpAIBAAKCAQEAtokenBodyLine1SecretDataHere",
    "MIIEpAIBAAKCAQEAtokenBodyLine2SecretDataHere",
    pemEnd,
    "Final clean line",
  ].join("\n");

  const redactor = createStreamingSecretRedactor(true);
  let output = "";
  for (let i = 0; i < streamInput.length; i += 4) {
    output += redactor.push(streamInput.slice(i, i + 4));
  }
  output += redactor.flush();

  assert.ok(output.includes("Normal log line 1"));
  assert.ok(output.includes("Final clean line"));
  assert.ok(output.includes("Bearer [REDACTED_TOKEN]"));
  assert.ok(output.includes("[REDACTED_API_KEY]"));
  assert.ok(output.includes("[REDACTED_PRIVATE_KEY]"));
  assert.ok(!output.includes("super_split_token_9988776655"));
  assert.ok(!output.includes("splitAcrossMultipleChunks987654"));
  assert.ok(!output.includes("tokenBodyLine1SecretDataHere"));
});

test("v1.2 功能回归：非 Git 手动 handoff 真实采集文件、Git 重命名路径解析、resume 保留变更文件与 --to 直切", async () => {
  const plainDir = mkdtempSync(join(tmpdir(), "relay-v12-plain-"));
  const gitDir = mkdtempSync(join(tmpdir(), "relay-v12-git-"));
  const home = mkdtempSync(join(tmpdir(), "relay-v12-home-"));
  try {
    // 1. Non-Git manual handoff captures real files instead of []!
    writeFileSync(join(plainDir, "main.py"), "print('hello world')\n", "utf8");
    writeFileSync(join(plainDir, "AGENTS.md"), "# Follow PEP8\n", "utf8");

    const plainBase = await captureWorkspaceBaseline(plainDir);
    const plainManualDelta = await captureWorkspaceDelta(plainDir, plainBase, {
      includeExistingFilesIfNonGit: true,
    });
    assert.deepEqual(plainManualDelta.changedFiles, ["AGENTS.md", "main.py"]);
    assert.ok(plainManualDelta.fullPatchText.includes("print('hello world')"));
    assert.deepEqual(plainManualDelta.instructionFiles, ["AGENTS.md"]);

    // 2. Git rename (`R  old.ts -> renamed.ts`) extracts clean target filename `renamed.ts`
    git(gitDir, ["init"]);
    git(gitDir, ["config", "user.email", "t@example.com"]);
    git(gitDir, ["config", "user.name", "T"]);
    writeFileSync(join(gitDir, "old.ts"), "export const v = 1;\n", "utf8");
    git(gitDir, ["add", "."]);
    git(gitDir, ["commit", "-m", "init"]);
    const gitBase = await captureWorkspaceBaseline(gitDir);
    git(gitDir, ["mv", "old.ts", "renamed.ts"]);
    const gitDelta = await captureWorkspaceDelta(gitDir, gitBase);
    assert.ok(gitDelta.changedFiles.includes("renamed.ts"));
    assert.ok(!gitDelta.changedFiles.some((f) => f.includes("->")));

    // 3. manualHandoffWorkspace with explicit targetCliId (`--to`) skips interactive menu
    let launchedCmd = "";
    let promptCalls = 0;
    const fakeAdapter = {
      id: "mock-target",
      displayName: "Mock Target CLI",
      command: process.execPath,
      versionArgs: ["--version"],
      interactive: { baseArgs: [], delivery: "positional" },
      exhaustionPatterns: [],
      liveQuotaPatterns: [],
      quotaProbe: { kind: "none" },
    };
    const directRes = await manualHandoffWorkspace({
      cwd: plainDir,
      taskDescription: "Continue Python refactor",
      targetCliId: "mock-target",
      mode: "headless",
      deps: {
        relayHome: home,
        extraAdapters: [fakeAdapter],
        locale: "en",
        askLine: async () => {
          promptCalls++;
          return "q";
        },
        runProcess: async (opts) => {
          launchedCmd = opts.args.join(" ");
          return {
            exitCode: 0,
            rawOutput: "DONE",
            userInputLines: [],
            hotkeyRequested: false,
            liveExhaustionDetected: null,
            usedPty: false,
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
          };
        },
        writeOut: () => {},
      },
    });
    assert.equal(promptCalls, 0);
    assert.equal(directRes.status, "completed");
    assert.ok(launchedCmd.includes("CLI-Relay Complete Task Handoff"));
    assert.ok(launchedCmd.includes("main.py"));

    // 4. resumeSavedSession passes real changedFiles (not hardcoded []) to bootstrap prompt!
    const sess = createSession({ cwd: gitDir, originalPrompt: "Finish rename", relayHome: home });
    const bigDiff = "D".repeat(5000);
    writeHandoffBundle({
      session: sess,
      stepNumber: 1,
      cliId: "codex",
      mode: "interactive",
      startedAt: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      exitCode: 1,
      outcome: "exhausted",
      exhaustionReason: "HTTP 429",
      rawOutput: "HTTP 429",
      delta: {
        isGit: true,
        gitHead: gitBase.gitHead,
        gitBranch: "main",
        statusShort: "R  old.ts -> renamed.ts",
        diffStat: "",
        changedFiles: ["renamed.ts", "src/extra.ts"],
        fullPatchText: bigDiff,
      },
      redactSecrets: true,
      locale: "en",
    });

    let resumedPrompt = "";
    const resumeRes = await resumeSavedSession({
      sessionId: sess.id,
      targetCliId: "mock-target",
      mode: "interactive",
      deps: {
        relayHome: home,
        extraAdapters: [fakeAdapter],
        locale: "en",
        runProcess: async (opts) => {
          resumedPrompt = opts.args[opts.args.length - 1] ?? "";
          return {
            exitCode: 0,
            rawOutput: "RESUMED_OK",
            userInputLines: [],
            hotkeyRequested: false,
            liveExhaustionDetected: null,
            usedPty: false,
            startedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
          };
        },
        writeOut: () => {},
      },
    });
    assert.equal(resumeRes.status, "completed");
    assert.ok(resumedPrompt.includes("renamed.ts"));
    assert.ok(resumedPrompt.includes("src/extra.ts"));
    assert.ok(!resumedPrompt.includes("Modified workspace files: none"));
  } finally {
    rmSync(plainDir, { recursive: true, force: true });
    rmSync(gitDir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("v1.2 i18n、相对重置倒计时、parseCliArgs 透传与交互式 demo", async () => {
  // Locale resolution priority
  assert.equal(resolveLocale({ explicit: "en", configLanguage: "zh", env: { LANG: "zh_CN.UTF-8" } }), "en");
  assert.equal(resolveLocale({ configLanguage: "auto", env: { CLI_RELAY_LANG: "zh", LANG: "en_US.UTF-8" } }), "zh");
  assert.equal(resolveLocale({ configLanguage: "auto", env: { LANG: "en_US.UTF-8" } }), "en");
  assert.equal(resolveLocale({ configLanguage: "auto", env: { LANG: "zh_CN.UTF-8" } }), "zh");

  // Relative reset countdown
  const now = Date.parse("2026-12-28T10:00:00Z");
  const in2h15m = new Date(now + (2 * 60 + 15) * 60_000).toISOString();
  assert.equal(formatResetCountdown(in2h15m, "en", now), " · resets in 2h 15m");
  assert.equal(formatResetCountdown(in2h15m, "zh", now), " · 2小时15分后重置");

  // parseCliArgs preserves flags after positional or `--`
  const runParsed = parseCliArgs(
    ["--cli", "codex", "fix", "--cwd", "flag", "bug"],
    { valueFlags: ["--cli", "--cwd"], stopAtPositional: true },
  );
  assert.equal(runParsed.values["--cli"], "codex");
  assert.equal(runParsed.values["--cwd"], undefined);
  assert.deepEqual(runParsed.positionals, ["fix", "--cwd", "flag", "bug"]);

  const dashParsed = parseCliArgs(["--headless", "--", "--cli", "literal"], {
    valueFlags: ["--cli"],
    boolFlags: ["--headless"],
  });
  assert.equal(dashParsed.booleans.has("--headless"), true);
  assert.equal(dashParsed.values["--cli"], undefined);
  assert.deepEqual(dashParsed.positionals, ["--cli", "literal"]);

  // Interactive demo: press c (copy) then 1 (switch to agy)
  let copiedText = "";
  const answers = ["c", "1"];
  const demoOut = [];
  const demoRes = await runInteractiveDemo({
    locale: "en",
    askLine: async () => answers.shift() ?? "q",
    copyClipboard: async (txt) => {
      copiedText = txt;
      return { ok: true };
    },
    writeOut: (s) => demoOut.push(s),
  });
  assert.equal(demoRes.selectedAction, "switch:agy");
  assert.ok(copiedText.includes("CLI-Relay Complete Task Handoff"));
  assert.ok(!copiedText.includes("demo_example_000000000000"));
  assert.ok(demoOut.join("").includes("Handed off cleanly to agy"));

  // English bootstrap payload check
  const tmpHome = mkdtempSync(join(tmpdir(), "relay-v12-en-"));
  try {
    const sess = createSession({ cwd: tmpHome, originalPrompt: "Fix auth", relayHome: tmpHome });
    const p = buildContinuationPayload({
      adapter: getAdapterById("agy"),
      mode: "interactive",
      session: sess,
      handoffPath: join(tmpHome, "handoff-1.md"),
      handoffMarkdown: "X".repeat(5000),
      diffPath: join(tmpHome, "diff-1.patch"),
      cleanLogPath: join(tmpHome, "step-1.clean.log"),
      previousCliId: "codex",
      changedFiles: ["src/auth.ts"],
      maxInlinePromptChars: 3200,
      locale: "en",
    });
    assert.ok(p.prompt.includes("[CLI-Relay Handoff]"));
    assert.ok(p.prompt.includes("src/auth.ts"));
    assert.ok(!p.prompt.includes("\n"));
  } finally {
    rmSync(tmpHome, { recursive: true, force: true });
  }
});
