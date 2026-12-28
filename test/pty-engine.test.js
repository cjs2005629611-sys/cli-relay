import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  manualHandoffWorkspace,
  resumeSavedSession,
  startRelay,
} from "../dist/engine.js";
import { runCliProcess } from "../dist/pty-host.js";
import { promptCliSelection, sortCandidates } from "../dist/selector.js";
import { RelayConfigSchema } from "../dist/types.js";

const OFFLINE_ENV = { PATH: "", Path: "", APPDATA: "", CLI_RELAY_LANG: "zh" };
const mockUnknownQuota = async (a) => ({
  cliId: a.id,
  status: "unknown",
  remainingPercent: null,
  source: "mock",
  checkedAt: Date.now(),
});

function makeFakeAdapter(id, displayName, scriptPath) {
  return {
    id,
    displayName,
    command: scriptPath,
    versionArgs: ["--version"],
    interactive: { baseArgs: [], delivery: "positional" },
    headless: { baseArgs: [], delivery: "positional" },
    exhaustionPatterns: ["FAKE_LIMIT_HIT"],
    liveQuotaPatterns: [
      { regex: "LIVE_QUOTA:(\\d+)%", kind: "remaining" },
    ],
    quotaProbe: { kind: "none" },
  };
}

function initTempGitRepo(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore", windowsHide: true });
  execFileSync("git", ["config", "user.email", "t@t.com"], { cwd: dir, stdio: "ignore", windowsHide: true });
  execFileSync("git", ["config", "user.name", "T"], { cwd: dir, stdio: "ignore", windowsHide: true });
  writeFileSync(join(dir, "main.js"), "console.log('v0');\n", "utf8");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore", windowsHide: true });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore", windowsHide: true });
  return dir;
}

test("真实 ConPTY 端到端：CLI-A 改文件后撞 429 耗尽 -> 0 Token 完整打包 -> 人工选 CLI-B -> CLI-B 同目录无缝续完", async () => {
  const repo = initTempGitRepo("relay-e2e-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-e2e-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-e2e-bins-"));
  try {
    const cliA = join(binDir, "fake-a.js");
    const cliB = join(binDir, "fake-b.js");

    // Fake CLI A edits main.js, creates partial.txt, then hits HTTP 429 quota limit
    writeFileSync(
      cliA,
      `
import { writeFileSync } from "node:fs";
writeFileSync("main.js", "console.log('v1-from-A');\\n", "utf8");
writeFileSync("partial.txt", "step-1-work-done\\n", "utf8");
console.log("Working on task... LIVE_QUOTA:8%");
console.error("Error: HTTP 429 Too Many Requests - You've hit your usage limit.");
process.exit(1);
`,
      "utf8",
    );

    // Fake CLI B verifies A's files AND that it received the complete handoff prompt, then writes final.txt
    writeFileSync(
      cliB,
      `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const incoming = process.argv.slice(2).join(" ");
if (!existsSync("partial.txt")) { console.error("MISSING_PARTIAL"); process.exit(2); }
if (!readFileSync("main.js", "utf8").includes("v1-from-A")) { console.error("MISSING_DIFF"); process.exit(3); }
if (!incoming.includes("partial.txt") && !incoming.includes("handoff-1.md")) {
  console.error("MISSING_HANDOFF_CONTEXT: " + incoming);
  process.exit(4);
}
writeFileSync("final.txt", "finished-by-B\\n", "utf8");
console.log("CLI-B seamlessly completed remaining work!");
process.exit(0);
`,
      "utf8",
    );

    const adapters = [
      makeFakeAdapter("fakeA", "Fake CLI A", cliA),
      makeFakeAdapter("fakeB", "Fake CLI B", cliB),
    ];
    const alerts = [];
    const promptsShown = [];
    const answers = ["fakeB"];

    const res = await startRelay({
      cliId: "fakeA",
      mode: "interactive",
      cwd: repo,
      initialPrompt: "升级 main.js 并生成最终报告",
      deps: {
        relayHome: home,
        config: RelayConfigSchema.parse({
          lowQuotaThresholdPercent: 10,
          preferredOrder: ["fakeA", "fakeB"],
          desktopNotifications: false,
        }),
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        forcePty: true,
        silentChild: true,
        probeQuota: async (a) => ({
          cliId: a.id,
          status: "known",
          remainingPercent: a.id === "fakeA" ? 50 : 85,
          source: "mock",
          checkedAt: Date.now(),
        }),
        notify: (n) => alerts.push(n),
        writeOut: (s) => promptsShown.push(s),
        askLine: async () => answers.shift() ?? "q",
      },
    });

    assert.equal(res.status, "completed");
    assert.equal(res.hopsExecuted, 2);
    assert.equal(res.lastCliId, "fakeB");
    assert.equal(existsSync(join(repo, "final.txt")), true);
    assert.equal(readFileSync(join(repo, "final.txt"), "utf8").trim(), "finished-by-B");
    // Live 8% quota inside PTY fired non-blocking alert WITHOUT killing CLI-A!
    assert.ok(alerts.some((a) => a.title.includes("低额度提醒")));
    // User selector menu was shown cleanly on exhaustion
    assert.ok(promptsShown.join("").includes("触发额度耗尽"));
    // Zero repo pollution
    assert.equal(existsSync(join(repo, ".cli-relay")), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("启动前余量 ≤ 10% 主动提问：用户选切换则不启动原 CLI，直接启动目标 CLI", async () => {
  const repo = initTempGitRepo("relay-pre-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-pre-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-pre-bins-"));
  try {
    const cliA = join(binDir, "a.js");
    const cliB = join(binDir, "b.js");
    writeFileSync(cliA, `import { writeFileSync } from "node:fs"; writeFileSync("ran-a.txt", "1");`, "utf8");
    writeFileSync(cliB, `import { writeFileSync } from "node:fs"; writeFileSync("ran-b.txt", "1");`, "utf8");

    const res = await startRelay({
      cliId: "fakeA",
      mode: "interactive",
      cwd: repo,
      initialPrompt: "测试任务",
      deps: {
        relayHome: home,
        config: RelayConfigSchema.parse({
          lowQuotaThresholdPercent: 10,
          preferredOrder: ["fakeA", "fakeB"],
          desktopNotifications: false,
        }),
        extraAdapters: [
          makeFakeAdapter("fakeA", "Fake CLI A", cliA),
          makeFakeAdapter("fakeB", "Fake CLI B", cliB),
        ],
        env: OFFLINE_ENV,
        forcePty: true,
        silentChild: true,
        probeQuota: async (a) => ({
          cliId: a.id,
          status: "known",
          remainingPercent: a.id === "fakeA" ? 7 : 90,
          source: "mock",
          checkedAt: Date.now(),
        }),
        writeOut: () => {},
        askLine: async () => "fakeB",
      },
    });

    assert.equal(res.status, "completed");
    assert.equal(res.hopsExecuted, 1);
    assert.equal(res.lastCliId, "fakeB");
    assert.equal(existsSync(join(repo, "ran-a.txt")), false);
    assert.equal(existsSync(join(repo, "ran-b.txt")), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("普通代码报错（非 429）绝不误触发换人；用户按 q 退出后可用 resume 恢复交给其他 CLI", async () => {
  const repo = initTempGitRepo("relay-err-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-err-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-err-bins-"));
  try {
    const errCli = join(binDir, "err.js");
    const limitCli = join(binDir, "limit.js");
    const okCli = join(binDir, "ok.js");
    writeFileSync(errCli, `console.error("SyntaxError: unexpected token"); process.exit(1);`, "utf8");
    writeFileSync(
      limitCli,
      `import { writeFileSync } from "node:fs"; writeFileSync("work.txt", "half"); console.error("HTTP 429 quota exceeded"); process.exit(1);`,
      "utf8",
    );
    writeFileSync(
      okCli,
      `import { writeFileSync } from "node:fs"; writeFileSync("resumed.txt", "ok"); process.exit(0);`,
      "utf8",
    );

    const adapters = [
      makeFakeAdapter("errCli", "Err CLI", errCli),
      makeFakeAdapter("limitCli", "Limit CLI", limitCli),
      makeFakeAdapter("okCli", "OK CLI", okCli),
    ];

    // 1. Ordinary error does NOT invoke askLine
    let asked = false;
    const errRes = await startRelay({
      cliId: "errCli",
      mode: "headless",
      cwd: repo,
      initialPrompt: "任务",
      deps: {
        relayHome: home,
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        silentChild: true,
        writeOut: () => {},
        askLine: async () => {
          asked = true;
          return "okCli";
        },
      },
    });
    assert.equal(errRes.status, "error");
    assert.equal(asked, false);

    // 2. Hit 429 -> user chooses "q" to pause -> later resumeSavedSession picks okCli -> completes!
    const paused = await startRelay({
      cliId: "limitCli",
      mode: "headless",
      cwd: repo,
      initialPrompt: "待恢复任务",
      deps: {
        relayHome: home,
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        silentChild: true,
        writeOut: () => {},
        askLine: async () => "q",
      },
    });
    assert.equal(paused.status, "paused_for_resume");
    assert.ok(existsSync(paused.latestHandoffPath));

    const resumed = await resumeSavedSession({
      sessionId: paused.session.id,
      mode: "headless",
      deps: {
        relayHome: home,
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        silentChild: true,
        writeOut: () => {},
        askLine: async () => "okCli",
      },
    });
    assert.equal(resumed.status, "completed");
    assert.equal(resumed.lastCliId, "okCli");
    assert.equal(existsSync(join(repo, "resumed.txt")), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("交互式 ConPTY 中 TUI 撞限流不自动退出时，实时检测到横幅且按 Ctrl+] 优雅交接给下一个 CLI", async () => {
  const repo = initTempGitRepo("relay-hk-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-hk-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-hk-bins-"));
  try {
    const stuckCli = join(binDir, "stuck.js");
    const nextCli = join(binDir, "next.js");

    // Simulates an interactive TUI that prints a usage limit message and stays open waiting for input
    writeFileSync(
      stuckCli,
      `
import { writeFileSync } from "node:fs";
writeFileSync("in-progress.txt", "before-hotkey\\n", "utf8");
console.log("You've hit your usage limit. Waiting at prompt...");
setInterval(() => {}, 10000);
`,
      "utf8",
    );
    writeFileSync(
      nextCli,
      `
import { writeFileSync } from "node:fs";
writeFileSync("after-hotkey.txt", "picked-up\\n", "utf8");
console.log("Next CLI done!");
process.exit(0);
`,
      "utf8",
    );

    const adapters = [
      makeFakeAdapter("stuckCli", "Stuck TUI", stuckCli),
      makeFakeAdapter("nextCli", "Next CLI", nextCli),
    ];
    let bannerFired = false;
    let firstCall = true;

    const res = await startRelay({
      cliId: "stuckCli",
      mode: "interactive",
      cwd: repo,
      initialPrompt: "热键测试任务",
      deps: {
        relayHome: home,
        config: RelayConfigSchema.parse({
          hotkeySwitch: "ctrl+]",
          desktopNotifications: false,
        }),
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        forcePty: true,
        silentChild: true,
        writeOut: () => {},
        notify: (n) => {
          if (n.title.includes("额度耗尽")) bannerFired = true;
        },
        runProcess: (procOpts) => {
          if (firstCall) {
            firstCall = false;
            return runCliProcess({
              ...procOpts,
              testScriptedInput: [{ afterMs: 700, data: "\x1d" }],
            });
          }
          return runCliProcess(procOpts);
        },
        askLine: async () => "nextCli",
      },
    });

    assert.equal(res.status, "completed");
    assert.equal(res.hopsExecuted, 2);
    assert.equal(res.lastCliId, "nextCli");
    assert.equal(bannerFired, true);
    assert.equal(existsSync(join(repo, "in-progress.txt")), true);
    assert.equal(existsSync(join(repo, "after-hotkey.txt")), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("多跳 A → B → C 链式接力与 manualHandoffWorkspace 外部手动接盘", async () => {
  const repo = initTempGitRepo("relay-chain-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-chain-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-chain-bins-"));
  try {
    const aJs = join(binDir, "a.js");
    const bJs = join(binDir, "b.js");
    const cJs = join(binDir, "c.js");
    writeFileSync(aJs, `console.error("429 Too Many Requests"); process.exit(1);`, "utf8");
    writeFileSync(bJs, `console.error("RESOURCE_EXHAUSTED"); process.exit(1);`, "utf8");
    writeFileSync(
      cJs,
      `import { writeFileSync } from "node:fs"; writeFileSync("c-done.txt", "ok"); process.exit(0);`,
      "utf8",
    );

    const adapters = [
      makeFakeAdapter("hopA", "Hop A", aJs),
      makeFakeAdapter("hopB", "Hop B", bJs),
      makeFakeAdapter("hopC", "Hop C", cJs),
    ];
    const picks = ["hopB", "hopC"];
    const res = await startRelay({
      cliId: "hopA",
      mode: "headless",
      cwd: repo,
      initialPrompt: "三棒接力测试",
      deps: {
        relayHome: home,
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        silentChild: true,
        writeOut: () => {},
        askLine: async () => picks.shift() ?? "q",
      },
    });
    assert.equal(res.status, "completed");
    assert.equal(res.hopsExecuted, 3);
    assert.equal(res.lastCliId, "hopC");
    assert.equal(res.session.steps.length, 3);

    // Manual handoff outside cli-relay
    writeFileSync(join(repo, "manual-edit.txt"), "external-work\n", "utf8");
    const mRes = await manualHandoffWorkspace({
      cwd: repo,
      taskDescription: "接手手动改动",
      mode: "headless",
      deps: {
        relayHome: home,
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        silentChild: true,
        writeOut: () => {},
        askLine: async () => "hopC",
      },
    });
    assert.equal(mRes.status, "completed");
    assert.equal(mRes.lastCliId, "hopC");
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("快速冷启动与缓存复用：起始 CLI 额度健康时不探测其他 CLI，TTL 内二次启动 0 探测", async () => {
  const repo = initTempGitRepo("relay-fast-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-fast-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-fast-bins-"));
  try {
    const cliA = join(binDir, "fast-a.js");
    const cliB = join(binDir, "fast-b.js");
    writeFileSync(cliA, `console.log("ok"); process.exit(0);`, "utf8");
    writeFileSync(cliB, `console.log("ok"); process.exit(0);`, "utf8");

    const probed = [];
    const adapters = [
      makeFakeAdapter("fastA", "Fast A", cliA),
      makeFakeAdapter("fastB", "Fast B", cliB),
    ];
    const sharedDeps = {
      relayHome: home,
      config: RelayConfigSchema.parse({
        lowQuotaThresholdPercent: 10,
        quotaCacheTtlSec: 60,
        desktopNotifications: false,
      }),
      extraAdapters: adapters,
      env: OFFLINE_ENV,
      silentChild: true,
      writeOut: () => {},
      probeQuota: async (a) => {
        probed.push(a.id);
        return {
          cliId: a.id,
          status: "known",
          remainingPercent: 80,
          source: "mock",
          checkedAt: Date.now(),
        };
      },
    };

    const r1 = await startRelay({ cliId: "fastA", mode: "headless", cwd: repo, initialPrompt: "t1", deps: sharedDeps });
    assert.equal(r1.status, "completed");
    // Only fastA was probed — fastB was NOT needlessly probed!
    assert.deepEqual(probed, ["fastA"]);

    // Second launch within TTL reuses quota-cache.json -> ZERO new probes!
    const r2 = await startRelay({ cliId: "fastA", mode: "headless", cwd: repo, initialPrompt: "t2", deps: sharedDeps });
    assert.equal(r2.status, "completed");
    assert.deepEqual(probed, ["fastA"]);
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("交互式 ConPTY 自动捕获用户键入的指令（含退格/方向键过滤/密钥脱敏）并支持 Ctrl+\\ 备选热键", async () => {
  const repo = initTempGitRepo("relay-input-repo-");
  const home = mkdtempSync(join(tmpdir(), "relay-input-home-"));
  const binDir = mkdtempSync(join(tmpdir(), "relay-input-bins-"));
  try {
    const cliA = join(binDir, "interactive-a.js");
    const cliB = join(binDir, "interactive-b.js");
    writeFileSync(cliA, `console.log("ready"); setInterval(() => {}, 10000);`, "utf8");
    writeFileSync(cliB, `console.log("took over"); process.exit(0);`, "utf8");

    const adapters = [
      makeFakeAdapter("intA", "Int A", cliA),
      makeFakeAdapter("intB", "Int B", cliB),
    ];
    let first = true;
    const res = await startRelay({
      cliId: "intA",
      mode: "interactive",
      cwd: repo,
      deps: {
        relayHome: home,
        config: RelayConfigSchema.parse({
          hotkeySwitch: "ctrl+\\",
          desktopNotifications: false,
        }),
        extraAdapters: adapters,
        env: OFFLINE_ENV,
        probeQuota: mockUnknownQuota,
        forcePty: true,
        silentChild: true,
        writeOut: () => {},
        runProcess: (procOpts) => {
          if (first) {
            first = false;
            return runCliProcess({
              ...procOpts,
              testScriptedInput: [
                // Type "fix bugX" + backspace + arrow key + newline, then a secret, then Ctrl+\
                { afterMs: 250, data: "fix bugX\x7f\x1b[A\r" },
                { afterMs: 400, data: "token=sk-testsecret9999999999\r" },
                { afterMs: 650, data: "\x1c" },
              ],
            });
          }
          return runCliProcess(procOpts);
        },
        askLine: async () => "intB",
      },
    });

    assert.equal(res.status, "completed");
    assert.equal(res.hopsExecuted, 2);
    // Verify captured userInputLines handled backspace + arrow-key escape + secret redaction cleanly
    assert.ok(res.session.originalPrompt.includes("fix bug"));
    assert.ok(!res.session.originalPrompt.includes("fix bugX"));
    assert.ok(!res.session.originalPrompt.includes("sk-testsecret9999999999"));
    const handoff1 = readFileSync(res.session.steps[0].handoffPath, "utf8");
    assert.ok(handoff1.includes("## 1.5 用户本轮在交互终端中输入的指令记录\n1. fix bug\n"));
    assert.ok(!handoff1.includes("sk-testsecret9999999999"));
    assert.ok(handoff1.includes("[REDACTED_API_KEY]"));
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(binDir, { recursive: true, force: true });
  }
});

test("选择器排序与容错：已耗尽排最后、高余量优先、无效输入重试且支持 0 继续当前 CLI", async () => {
  const mk = (id, pct, status = "known") => ({
    adapter: { id, displayName: id.toUpperCase() },
    installed: true,
    resolvedCommand: id,
    resolvedPrefixArgs: [],
    quota: { cliId: id, status, remainingPercent: pct, source: "mock", checkedAt: Date.now() },
  });

  const cands = [mk("a", 50), mk("b", 90), mk("c", null, "unknown"), mk("d", 80)];
  const sorted = sortCandidates(cands, ["c", "a", "b", "d"], "a", new Set(["b"]));
  // d (80%, not exhausted) > c (unknown) > b (exhausted goes last!)
  assert.deepEqual(
    sorted.map((x) => x.adapter.id),
    ["d", "c", "b"],
  );

  const inputs = ["c", "invalid!", "99", "0"];
  const printed = [];
  let copyCalls = 0;
  const picked = await promptCliSelection({
    headline: "测试选择菜单",
    currentCliId: "a",
    allowContinueCurrent: true,
    candidates: cands,
    preferredOrder: ["a", "d", "c", "b"],
    exhaustedCliIds: new Set(["b"]),
    onCopyHandoff: async () => {
      copyCalls++;
      return { ok: true };
    },
    writeOut: (s) => printed.push(s),
    askLine: async () => inputs.shift() ?? "q",
  });
  assert.equal(copyCalls, 1);
  assert.deepEqual(picked, { kind: "continue", cliId: "a" });
  assert.ok(printed.join("").includes("[c] 复制完整交接单到剪贴板"));
  assert.ok(printed.join("").includes("已将完整交接单复制到系统剪贴板"));
  assert.ok(printed.join("").includes("输入无效"));
  assert.ok(printed.join("").includes("本轮已耗尽/限流"));
});
