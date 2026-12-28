import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createSession, writeHandoffBundle } from "../dist/handoff.js";

const cliPath = resolve("dist/cli.js");

function runCli(args, env = {}) {
  return execFileSync(process.execPath, [cliPath, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    windowsHide: true,
  });
}

test("CLI 子命令全链路：--help、--version、init、config、sessions list/show/clean、shortcut、watch --once、doctor --json", () => {
  const home = mkdtempSync(join(tmpdir(), "cli-relay-cli-home-"));
  const fakeDesktop = mkdtempSync(join(tmpdir(), "cli-relay-cli-desk-"));
  try {
    // Isolate PATH/APPDATA and pin zh locale so assertions are deterministic on both EN Linux CI and ZH Windows
    const offlineEnv = { CLI_RELAY_HOME: home, CLI_RELAY_LANG: "zh", PATH: "", Path: "", APPDATA: "" };
    const winEnv = { CLI_RELAY_HOME: home, CLI_RELAY_LANG: "zh" };

    const help = runCli(["--help"], offlineEnv);
    assert.ok(help.includes("cli-relay wrap"));
    assert.ok(help.includes("cli-relay init"));
    assert.ok(help.includes("cli-relay shortcut"));

    const ver = runCli(["--version"], offlineEnv).trim();
    assert.match(ver, /^\d+\.\d+\.\d+/);

    const initOut = runCli(["init"], offlineEnv);
    assert.ok(initOut.includes("config.json"));
    assert.ok(initOut.includes("ConPTY 状态：✔ 正常"));
    assert.equal(existsSync(join(home, "config.json")), true);
    assert.equal(existsSync(join(home, "adapters.json")), true);

    const showOut = JSON.parse(runCli(["config", "show"], offlineEnv));
    assert.equal(showOut.config.lowQuotaThresholdPercent, 10);

    // v1.1: config set (scalar & array) + validation error
    const setOut = runCli(["config", "set", "lowQuotaThresholdPercent", "15"], offlineEnv);
    assert.ok(setOut.includes("15"));
    runCli(["config", "set", "preferredOrder", "agy,codex,qwen"], offlineEnv);
    const updatedCfg = JSON.parse(runCli(["config", "show"], offlineEnv));
    assert.equal(updatedCfg.config.lowQuotaThresholdPercent, 15);
    assert.deepEqual(updatedCfg.config.preferredOrder, ["agy", "codex", "qwen"]);
    assert.throws(() => runCli(["config", "set", "lowQuotaThresholdPercent", "999"], offlineEnv));

    // v1.1: adapters list displays all 12 built-ins
    const adaptersOut = runCli(["adapters"], offlineEnv);
    assert.ok(adaptersOut.includes("共 12 个"));
    assert.ok(adaptersOut.includes("qwen"));
    assert.ok(adaptersOut.includes("cursor-agent"));

    const sessEmpty = runCli(["sessions", "list"], offlineEnv);
    assert.ok(sessEmpty.includes("暂无历史接力会话"));

    // Create a session and verify `sessions list`, `sessions show`, `sessions export`, `stats`, `sessions clean`
    const sess = createSession({ cwd: fakeDesktop, originalPrompt: "CLI 检视测试", relayHome: home });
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
      rawOutput: "FAIL test/auth.test.js\nAssertionError: expected 200\nHTTP 429",
      delta: { isGit: false, gitHead: null, gitBranch: null, statusShort: "", diffStat: "", changedFiles: ["a.ts"], fullPatchText: "" },
      redactSecrets: true,
    });
    const showSess = runCli(["sessions", "show", sess.id.slice(0, 8)], offlineEnv);
    assert.ok(showSess.includes(sess.id));
    assert.ok(showSess.includes("#1 codex"));

    const exported = runCli(["sessions", "export", sess.id.slice(0, 8)], offlineEnv);
    assert.ok(exported.includes("## 0. 断点速览"));
    assert.ok(exported.includes("AssertionError: expected 200"));

    const statsJson = JSON.parse(runCli(["stats", "--json"], offlineEnv));
    assert.equal(statsJson.totalSessions, 1);
    assert.equal(statsJson.exhaustionHandoffs, 1);
    assert.equal(statsJson.cliUsage.codex.exhaustions, 1);
    const statsText = runCli(["stats"], offlineEnv);
    assert.ok(statsText.includes("429/耗尽接力 1 次"));

    const cleanOut = runCli(["sessions", "clean"], offlineEnv);
    assert.ok(cleanOut.includes("已清理 1 条"));

    // Watch --once (offline)
    const watchOut = runCli(["watch", "--once"], offlineEnv);
    assert.ok(watchOut.includes("未检测到已安装 CLI"));

    // Real Windows shortcut creation & cleanup in temp directory
    const scCreate = runCli(
      ["shortcut", "create", "codex", "agy", "--dir", fakeDesktop, "--cwd", fakeDesktop],
      winEnv,
    );
    assert.ok(scCreate.includes("(Relay)"));
    const scRemove = runCli(["shortcut", "remove", "--dir", fakeDesktop], winEnv);
    assert.ok(scRemove.includes("已安全删除 2 个"));

    const doc = JSON.parse(runCli(["doctor", "--json"], offlineEnv));
    assert.equal(doc.ptyHealth.ok, true);
    assert.equal(doc.adapters.length, 12);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(fakeDesktop, { recursive: true, force: true });
  }
});

test("v1.2 CLI：英文自动语言、demo --non-interactive、shell-init 全 Shell 输出与 -- 参数透传", () => {
  const home = mkdtempSync(join(tmpdir(), "cli-relay-v12-home-"));
  try {
    const enEnv = { CLI_RELAY_HOME: home, CLI_RELAY_LANG: "en", PATH: "", Path: "", APPDATA: "" };

    const helpEn = runCli(["--help"], enEnv);
    assert.ok(helpEn.includes("Universal Quota-Aware AI CLI Relay"));
    assert.ok(helpEn.includes("cli-relay demo"));
    assert.ok(helpEn.includes("cli-relay shell-init"));

    // Explicit --lang override beats env
    const helpZh = runCli(["--lang", "zh", "--help"], enEnv);
    assert.ok(helpZh.includes("通用主流 AI CLI 透明接力器"));

    // Offline 0-token demo: verify handoff preview section redacts simulated secrets cleanly
    const demoEn = runCli(["demo", "--non-interactive"], enEnv);
    assert.ok(demoEn.includes("Offline Demo"));
    const handoffIdx = demoEn.indexOf("# CLI-Relay Complete Task Handoff");
    assert.ok(handoffIdx > 0);
    const handoffPart = demoEn.slice(handoffIdx);
    assert.ok(handoffPart.includes("[REDACTED_API_KEY]"));
    assert.ok(handoffPart.includes("Bearer [REDACTED_TOKEN]"));
    assert.ok(!handoffPart.includes("demo_example_000000000000"));
    assert.ok(!handoffPart.includes("demo_token_example_998877"));

    // shell-init across powershell, zsh, bash, fish (safe prefixed + --shadow with recursion guard)
    const psSafe = runCli(["shell-init", "powershell"], enEnv);
    assert.ok(psSafe.includes("function r-codex"));
    assert.ok(psSafe.includes("cli-relay wrap codex -- @args"));

    const psShadow = runCli(["shell-init", "powershell", "--shadow"], enEnv);
    assert.ok(psShadow.includes("function codex {"));
    assert.ok(psShadow.includes("CLI_RELAY_ACTIVE"));

    const zshShadow = runCli(["shell-init", "zsh", "--shadow"], enEnv);
    assert.ok(zshShadow.includes("claude()"));
    assert.ok(zshShadow.includes("command claude"));

    const fishSafe = runCli(["shell-init", "fish"], enEnv);
    assert.ok(fishSafe.includes("function r-agy;"));

    // config set language persists cleanly
    const setLang = runCli(["config", "set", "language", "en"], enEnv);
    assert.ok(setLang.includes('Updated language = "en"'));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
