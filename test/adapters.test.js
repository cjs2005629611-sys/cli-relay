import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildLaunchArgs,
  getAdapterById,
  getBuiltinAdapters,
  loadAllAdapters,
  resolveExecutable,
  unwrapWindowsCmdShim,
} from "../dist/adapters.js";
import { loadConfig, loadCustomAdapters, saveCustomAdapters } from "../dist/config.js";

test("内置 12 大主流 CLI 全部通过严格 schema 校验并支持任意方向构建启动参数", () => {
  const builtins = getBuiltinAdapters();
  const ids = builtins.map((a) => a.id).sort();
  assert.deepEqual(ids, [
    "agy",
    "aider",
    "claude",
    "cline",
    "codex",
    "copilot",
    "cursor-agent",
    "gemini",
    "goose",
    "kiro",
    "opencode",
    "qwen",
  ]);

  // Verify all 4 delivery modes across mainstream CLIs
  const resolved = { found: true, command: "/usr/bin/fake", prefixArgs: [], originalPath: "/usr/bin/fake" };

  // 1. positional (codex interactive)
  const codexInt = buildLaunchArgs({
    adapter: getAdapterById("codex"),
    resolved,
    mode: "interactive",
    cwd: "/repo",
    prompt: "继续完成任务",
  });
  assert.deepEqual(codexInt.args, ["-C", "/repo", "继续完成任务"]);

  // 2. stdin (codex headless)
  const codexHead = buildLaunchArgs({
    adapter: getAdapterById("codex"),
    resolved,
    mode: "headless",
    cwd: "/repo",
    prompt: "完整交接单内容",
  });
  assert.ok(codexHead.args.includes("exec"));
  assert.ok(codexHead.args.includes("-"));
  assert.equal(codexHead.stdinPayload, "完整交接单内容");

  // 3. flag (agy interactive uses --prompt-interactive, headless uses --print)
  const agyInt = buildLaunchArgs({
    adapter: getAdapterById("agy"),
    resolved,
    mode: "interactive",
    cwd: "/repo",
    prompt: "读交接单继续",
  });
  assert.deepEqual(agyInt.args, ["--prompt-interactive", "读交接单继续"]);

  const agyHead = buildLaunchArgs({
    adapter: getAdapterById("agy"),
    resolved,
    mode: "headless",
    cwd: "/repo",
    prompt: "读交接单继续",
  });
  assert.deepEqual(agyHead.args, ["--output-format", "text", "--print", "读交接单继续"]);

  // 4. file-flag (aider uses --message-file)
  const aiderInt = buildLaunchArgs({
    adapter: getAdapterById("aider"),
    resolved,
    mode: "interactive",
    cwd: "/repo",
    handoffFilePath: "/tmp/handoff-1.md",
  });
  assert.deepEqual(aiderInt.args, ["--message-file", "/tmp/handoff-1.md"]);

  // 5. claude headless delivers full un-truncated handoff via stdin (`claude -p`)
  const claudeHead = buildLaunchArgs({
    adapter: getAdapterById("claude"),
    resolved,
    mode: "headless",
    cwd: "/repo",
    prompt: "完整无损交接单内容",
  });
  assert.deepEqual(claudeHead.args, ["-p"]);
  assert.equal(claudeHead.stdinPayload, "完整无损交接单内容");

  // 6. v1.1 new built-ins: qwen, cursor-agent, goose, kiro
  const qwenInt = buildLaunchArgs({
    adapter: getAdapterById("qwen"),
    resolved,
    mode: "interactive",
    cwd: "/repo",
    prompt: "继续完成任务",
  });
  assert.deepEqual(qwenInt.args, ["-i", "继续完成任务"]);

  const gooseHead = buildLaunchArgs({
    adapter: getAdapterById("goose"),
    resolved,
    mode: "headless",
    cwd: "/repo",
    prompt: "续跑测试",
  });
  assert.deepEqual(gooseHead.args, ["run", "-t", "续跑测试"]);

  const kiroInt = buildLaunchArgs({
    adapter: getAdapterById("kiro"),
    resolved,
    mode: "interactive",
    cwd: "/repo",
    prompt: "续跑",
  });
  assert.deepEqual(kiroInt.args, ["chat", "续跑"]);
});

test("支持 ~/.cli-relay/adapters.json 声明式扩展新 CLI 及覆盖内置配置", () => {
  const home = mkdtempSync(join(tmpdir(), "cli-relay-home-"));
  try {
    const fakeBin = join(home, "my-future-cli.js");
    writeFileSync(fakeBin, "console.log('hi')", "utf8");

    saveCustomAdapters(
      [
        {
          id: "future-cli",
          displayName: "Future AI CLI",
          command: fakeBin,
          versionArgs: ["--version"],
          interactive: { baseArgs: ["--chat"], delivery: "positional" },
          exhaustionPatterns: ["out of fuel"],
          liveQuotaPatterns: [],
          quotaProbe: { kind: "none" },
        },
        {
          id: "claude",
          displayName: "Claude Code Custom",
          command: "claude",
          versionArgs: ["--version"],
          interactive: { baseArgs: ["--model", "sonnet"], delivery: "positional" },
          exhaustionPatterns: [],
          liveQuotaPatterns: [],
          quotaProbe: { kind: "none" },
        },
      ],
      home,
    );

    const all = loadAllAdapters(home);
    assert.equal(all.length, 13);
    const custom = getAdapterById("future-cli", home);
    assert.equal(custom.displayName, "Future AI CLI");
    const overridden = getAdapterById("claude", home);
    assert.equal(overridden.displayName, "Claude Code Custom");

    // .js executable resolves cleanly via process.execPath
    const res = resolveExecutable(custom);
    assert.equal(res.found, true);
    assert.equal(res.command, process.execPath);
    assert.deepEqual(res.prefixArgs, [fakeBin]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("Windows npm .cmd shim 自动解包原生 .exe 与 Node .js，避免 Node 24 spawn EINVAL", () => {
  const npmBin = mkdtempSync(join(tmpdir(), "cli-relay-shim-"));
  try {
    // 1. Native .exe shim (exact layout of real @anthropic-ai/claude-code)
    const exeDir = join(npmBin, "node_modules", "@anthropic-ai", "claude-code", "bin");
    mkdirSync(exeDir, { recursive: true });
    const fakeExe = join(exeDir, "claude.exe");
    writeFileSync(fakeExe, "MZ", "utf8");
    const claudeCmd = join(npmBin, "claude.cmd");
    writeFileSync(
      claudeCmd,
      `@ECHO off\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n`,
      "utf8",
    );
    const unwrappedExe = unwrapWindowsCmdShim(claudeCmd);
    assert.equal(unwrappedExe.command, fakeExe);
    assert.deepEqual(unwrappedExe.prefixArgs, []);

    // 2. Node .js shim (exact layout of real @openai/codex and generic npm CLIs)
    const jsDir = join(npmBin, "node_modules", "custom-ai", "bin");
    mkdirSync(jsDir, { recursive: true });
    const fakeJs = join(jsDir, "cli.js");
    writeFileSync(fakeJs, "console.log('ok');", "utf8");
    const customCmd = join(npmBin, "custom-ai.cmd");
    writeFileSync(
      customCmd,
      `@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\custom-ai\\bin\\cli.js" %*\r\n`,
      "utf8",
    );
    const unwrappedJs = unwrapWindowsCmdShim(customCmd);
    assert.equal(unwrappedJs.command, process.execPath);
    assert.deepEqual(unwrappedJs.prefixArgs, [fakeJs]);

    // 3. resolveExecutable uses unwrapWindowsCmdShim cleanly on win32 PATH
    const resolved = resolveExecutable(
      { command: "custom-ai" },
      { PATH: npmBin, PATHEXT: ".EXE;.CMD" },
      "win32",
    );
    assert.equal(resolved.found, true);
    assert.equal(resolved.command, process.execPath);
    assert.deepEqual(resolved.prefixArgs, [fakeJs]);
  } finally {
    rmSync(npmBin, { recursive: true, force: true });
  }
});

test("配置文件损坏或字段非法时返回清晰的中文路径提示", () => {
  const home = mkdtempSync(join(tmpdir(), "cli-relay-badcfg-"));
  try {
    writeFileSync(join(home, "config.json"), "{ invalid json", "utf8");
    assert.throws(() => loadConfig(home), /配置文件 JSON 语法有误/);

    writeFileSync(
      join(home, "config.json"),
      JSON.stringify({ lowQuotaThresholdPercent: 999 }),
      "utf8",
    );
    assert.throws(() => loadConfig(home), /配置文件校验失败/);

    writeFileSync(join(home, "adapters.json"), "{ bad", "utf8");
    assert.throws(() => loadCustomAdapters(home), /自定义适配器文件 JSON 语法有误/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
