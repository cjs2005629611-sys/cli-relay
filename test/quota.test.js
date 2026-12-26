import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAdapterById } from "../dist/adapters.js";
import {
  QuotaPoller,
  detectExhaustion,
  extractLiveQuotaFromOutput,
  parseAgyUsageOutput,
  parseCodexRolloutContent,
  probeAdapterQuota,
  readCodexRolloutQuota,
} from "../dist/quota.js";

test("parseAgyUsageOutput 精确解析真实 agy usage --json 与制表符文本回退", () => {
  const realSample = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.974,
                reset_time: "2026-12-28T12:17:20Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.085,
                reset_time: "2026-12-26T05:00:00Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.9,
              },
            ],
          },
        ],
      },
    },
  });

  const r = parseAgyUsageOutput(realSample, "agy", { now: 1000 });
  assert.equal(r.status, "known");
  assert.equal(r.remainingPercent, 8.5);
  assert.equal(r.resetAt, "2026-12-26T05:00:00Z");
  assert.equal(r.buckets.length, 3);

  // Text fallback
  const tsv =
    "Gemini Models\tWeekly Limit Remaining\t98%\t2026-12-28T12:17:20Z\n" +
    "Gemini Models\tFive Hour Limit Remaining\t9%\t2026-12-26T05:00:00Z\n";
  const r2 = parseAgyUsageOutput(tsv, "agy", { now: 1000 });
  assert.equal(r2.status, "known");
  assert.equal(r2.remainingPercent, 9);
  assert.equal(r2.source, "agy-usage-text");
});

test("Codex rollout JSONL 遥测解析：取最紧未过期窗口，忽略已过期窗口，支持多字段格式，绝不伪造", () => {
  const now = Date.now();
  const in3h = new Date(now + 3 * 3600_000).toISOString();
  const in4d = new Date(now + 96 * 3600_000).toISOString();
  const past1d = new Date(now - 24 * 3600_000).toISOString();
  const jsonl = [
    JSON.stringify({ type: "session_meta", id: "s1" }),
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        rate_limits: {
          primary: {
            used_percent: 92,
            window_minutes: 300,
            resets_at: in3h,
          },
          secondary: {
            used_percent: 30,
            window_minutes: 10080,
            resets_at: in4d,
          },
        },
      },
    }),
  ].join("\n");

  const parsed = parseCodexRolloutContent(jsonl, "codex", now);
  assert.equal(parsed.status, "known");
  assert.equal(parsed.remainingPercent, 8);
  assert.equal(parsed.resetAt, in3h);

  // Alternate rollout shape: msg.info.rate_limits with percent_used & remaining_percent
  const altJsonl = JSON.stringify({
    msg: {
      info: {
        rate_limits: {
          primary: { percent_used: 88, resets_at: in3h },
          secondary: { remaining_percent: 6.5, resets_at: in4d },
        },
      },
    },
  });
  const parsedAlt = parseCodexRolloutContent(altJsonl, "codex", now);
  assert.equal(parsedAlt.status, "known");
  assert.equal(parsedAlt.remainingPercent, 6.5);

  // Expired window ignored -> returns null (unknown)
  const expiredJsonl = JSON.stringify({
    payload: {
      rate_limits: {
        primary: {
          used_percent: 100,
          resets_at: past1d,
        },
      },
    },
  });
  assert.equal(parseCodexRolloutContent(expiredJsonl, "codex", now), null);

  // Reading from real directory works and ignores empty dirs cleanly
  const dir = mkdtempSync(join(tmpdir(), "codex-rollout-test-"));
  try {
    const dayDir = join(dir, "2026", "12", "26");
    mkdirSync(dayDir, { recursive: true });
    writeFileSync(join(dayDir, "rollout-1.jsonl"), jsonl, "utf8");
    const q = readCodexRolloutQuota("codex", { sessionsDir: dir, now });
    assert.equal(q.status, "known");
    assert.equal(q.remainingPercent, 8);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("自定义 command-json 与 command-regex 探针及实时 PTY 输出被动提取", async () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-cmd-test-"));
  try {
    const jsonScript = join(dir, "probe-json.js");
    writeFileSync(
      jsonScript,
      `console.log(JSON.stringify({ quota: { used: 0.91, resetsAt: "2026-12-26T06:00:00Z" } }))`,
      "utf8",
    );
    const jsonAdapter = {
      ...getAdapterById("claude"),
      quotaProbe: {
        kind: "command-json",
        command: process.execPath,
        args: [jsonScript],
        usedPath: "quota.used",
        fractionScale: true,
        resetAtPath: "quota.resetsAt",
        timeoutMs: 5000,
      },
    };
    const rJson = await probeAdapterQuota(jsonAdapter);
    assert.equal(rJson.status, "known");
    assert.equal(rJson.remainingPercent, 9);
    assert.equal(rJson.resetAt, "2026-12-26T06:00:00Z");

    const regexScript = join(dir, "probe-regex.js");
    writeFileSync(regexScript, `console.log("Remaining quota: 7.5%")`, "utf8");
    const regexAdapter = {
      ...getAdapterById("gemini"),
      quotaProbe: {
        kind: "command-regex",
        command: process.execPath,
        args: [regexScript],
        remainingRegex: "Remaining quota:\\s*(\\d+(?:\\.\\d+)?)%",
        timeoutMs: 5000,
      },
    };
    const rRegex = await probeAdapterQuota(regexAdapter);
    assert.equal(rRegex.status, "known");
    assert.equal(rRegex.remainingPercent, 7.5);

    const live = extractLiveQuotaFromOutput(
      getAdapterById("codex"),
      "Status: 5h limit: 6% left | weekly limit: 45% left",
    );
    assert.equal(live.remainingPercent, 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("detectExhaustion 精准识别 429/耗尽且不把普通代码错误、diff 代码行或 Ctrl+C 误判为耗尽", () => {
  const codex = getAdapterById("codex");
  const agy = getAdapterById("agy");

  assert.equal(
    detectExhaustion(codex, "Error: HTTP 429 Too Many Requests. Try again at 04:30.", 1).exhausted,
    true,
  );
  assert.equal(
    detectExhaustion(codex, "You've hit your usage limit. Try again at 3:00 PM.", 1).exhausted,
    true,
  );
  assert.equal(
    detectExhaustion(agy, "RPC Error: RESOURCE_EXHAUSTED quota exhausted", 1).exhausted,
    true,
  );
  assert.equal(
    detectExhaustion(codex, "提示：额度已用尽，请稍后重试", 1).exhausted,
    true,
  );

  // Must NOT false-trigger on ordinary syntax/test error
  assert.equal(
    detectExhaustion(codex, "SyntaxError: Unexpected token '}' at src/index.ts:42", 1).exhausted,
    false,
  );
  // Must NOT false-trigger on Ctrl+C (exit 130)
  assert.equal(
    detectExhaustion(codex, "HTTP 429 mentioned earlier", 130).exhausted,
    false,
  );
  // Must NOT false-trigger on a code diff line adding a comment about rate limit
  assert.equal(
    detectExhaustion(codex, "+ const rate_limit = 429;\n+ // handle quota exceeded", 1).exhausted,
    false,
  );
  // Must NOT false-trigger on ordinary coding prose mentioning "rate limit" or "try again at"
  assert.equal(
    detectExhaustion(
      codex,
      "Added rate limit middleware to express router. Connection refused, try again at localhost:3000.",
      1,
    ).exhausted,
    false,
  );
  // When exitCode === 0, ignore exhaustion text buried > 20 lines earlier in normal conversation
  const buriedInSuccess = [
    "Previously we discussed handling HTTP 429 Too Many Requests in middleware.",
    ...Array.from({ length: 25 }, (_, i) => `All checks passed line ${i + 1}`),
  ].join("\n");
  assert.equal(detectExhaustion(codex, buriedInSuccess, 0).exhausted, false);
  // When exitCode === 0 AND real usage-limit banner is in final lines, still detect it!
  assert.equal(
    detectExhaustion(codex, "Done?\nYou've hit your usage limit. Try again at 04:30.", 0).exhausted,
    true,
  );
});

test("QuotaPoller 后台非阻塞轮询：低余量只告警一次且绝不重叠", async () => {
  let calls = 0;
  const alerts = [];
  const poller = new QuotaPoller({
    adapter: getAdapterById("agy"),
    thresholdPercent: 10,
    intervalMs: 60000,
    probeFn: async () => {
      calls++;
      return {
        cliId: "agy",
        status: "known",
        remainingPercent: calls === 1 ? 25 : 8,
        source: "mock",
        checkedAt: Date.now(),
      };
    },
    onLowQuota: (r) => alerts.push(r),
  });

  await poller.tickOnce(); // 25% -> no alert
  assert.equal(alerts.length, 0);
  await poller.tickOnce(); // 8% -> alerts once!
  assert.equal(alerts.length, 1);
  await poller.tickOnce(); // 8% again -> does not spam!
  assert.equal(alerts.length, 1);
  poller.stop();
});
