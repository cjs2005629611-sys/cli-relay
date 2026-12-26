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
    // Isolate PATH/APPDATA so CLI tests run fast & offline without hitting external APIs
    const offlineEnv = { CLI_RELAY_HOME: home, PATH: "", Path: "", APPDATA: "" };
    const winEnv = { CLI_RELAY_HOME: home };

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

    const sessEmpty = runCli(["sessions", "list"], offlineEnv);
    assert.ok(sessEmpty.includes("暂无历史接力会话"));

    // Create a session and verify `sessions list`, `sessions show`, `sessions clean`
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
      rawOutput: "HTTP 429",
      delta: { isGit: false, gitHead: null, statusShort: "", diffStat: "", changedFiles: [], fullPatchText: "" },
      redactSecrets: true,
    });
    const showSess = runCli(["sessions", "show", sess.id.slice(0, 8)], offlineEnv);
    assert.ok(showSess.includes(sess.id));
    assert.ok(showSess.includes("#1 codex"));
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
    assert.equal(doc.adapters.length, 7);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(fakeDesktop, { recursive: true, force: true });
  }
});
