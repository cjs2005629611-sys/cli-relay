import { getBuiltinAdapters } from "./adapters.js";
import { copyToClipboard, type ClipboardResult } from "./clipboard.js";
import { extractHandoffDigest } from "./handoff.js";
import { t, type RelayLocale } from "./i18n.js";
import { cleanTranscript } from "./sanitize.js";
import { promptCliSelection, type PromptReader } from "./selector.js";
import type { DetectedAdapter } from "./types.js";

export interface RunDemoOptions {
  locale: RelayLocale;
  nonInteractive?: boolean;
  askLine?: PromptReader;
  copyClipboard?: (text: string) => Promise<ClipboardResult>;
  writeOut?: (text: string) => void;
}

/**
 * 100% offline, 0-token, zero-disk-pollution interactive demo so first-time visitors
 * (`npx github:cjs2005629611-sys/cli-relay demo`) can experience a complete HTTP 429
 * detection -> secret redaction -> breakpoint digest -> CLI/clipboard handoff in 5 seconds.
 */
export async function runInteractiveDemo(opts: RunDemoOptions): Promise<{
  selectedAction: string;
  handoffPreview: string;
}> {
  const { locale, nonInteractive = false } = opts;
  const write = opts.writeOut ?? ((s: string) => process.stdout.write(s));
  const now = Date.now();

  const fakeSk = ["sk", "-demo_example_000000000000"].join("");
  const rawSimulatedLog = [
    "\x1b[36m[codex]\x1b[0m Reading AGENTS.md and src/auth/jwt-middleware.ts...",
    "\x1b[32m✔ Modified\x1b[0m src/auth/jwt-middleware.ts (+48 -12)",
    "\x1b[32m✔ Created\x1b[0m  test/auth.test.ts (10 / 12 cases passing)",
    "Authorization: Bearer demo_token_example_998877",
    `OPENAI_API_KEY=${fakeSk}`,
    "FAIL test/auth.test.ts",
    "AssertionError: expected status 401 on expired refresh token, got 200",
    "\x1b[31m✖ Error: HTTP 429 Too Many Requests — You've hit your usage limit. Try again in 4h 12m.\x1b[0m",
  ].join("\n");

  const cleaned = cleanTranscript(rawSimulatedLog, true);
  const digest = extractHandoffDigest(cleaned);

  const handoffPreview =
    locale === "zh"
      ? [
          "# CLI-Relay 完整任务交接单（演示 · 0 Token 本地生成）",
          "",
          "## 0. 断点速览",
          "- 当前分支：`feat/jwt-refresh-guard`",
          "- 项目规范文件：`AGENTS.md`、`CLAUDE.md`",
          "- 本轮变更文件（2 个）：`src/auth/jwt-middleware.ts`、`test/auth.test.ts`",
          `- 自动提取报错：${digest.errorHints.join(" | ")}`,
          "",
          "## 1. 脱敏后的终端现场（密钥已自动打码）",
          "```text",
          cleaned,
          "```",
        ].join("\n")
      : [
          "# CLI-Relay Complete Task Handoff (Demo · 0 Tokens Local)",
          "",
          "## 0. Breakpoint Digest",
          "- Branch: `feat/jwt-refresh-guard`",
          "- Project Rules: `AGENTS.md`, `CLAUDE.md`",
          "- Changed Files (2): `src/auth/jwt-middleware.ts`, `test/auth.test.ts`",
          `- Extracted Errors: ${digest.errorHints.join(" | ")}`,
          "",
          "## 1. Secret-Redacted Terminal Log",
          "```text",
          cleaned,
          "```",
        ].join("\n");

  write(
    [
      "",
      "================================================================",
      t(
        locale,
        "  ⚡ cli-relay 离线体验演示（0 Token · 不写你项目任何文件）",
        "  ⚡ cli-relay Offline Demo (0 Tokens · Zero Files Written)",
      ),
      "================================================================",
      "",
      t(
        locale,
        "步骤 1/3 · 模拟 Codex CLI 改完 2 个文件、测试跑过 10/12 时突然撞 HTTP 429：",
        "Step 1/3 · Simulated Codex CLI edits 2 files (10/12 tests passing) and hits HTTP 429:",
      ),
      `  ${rawSimulatedLog.split("\n").join("\n  ")}`,
      "",
      t(
        locale,
        "步骤 2/3 · cli-relay 本地 0 Token 自动脱敏密钥并生成断点速览：",
        "Step 2/3 · cli-relay locally redacts secrets & builds the 0-token breakpoint digest:",
      ),
      `  ✔ ${t(locale, "已自动脱敏", "Auto-redacted")}: Bearer [REDACTED_TOKEN], [REDACTED_API_KEY]`,
      `  ✔ ${t(locale, "已提取报错行", "Extracted error")}: ${digest.errorHints[digest.errorHints.length - 1] ?? "AssertionError"}`,
      `  ✔ ${t(locale, "自动带出规则", "Detected rules")}: AGENTS.md, CLAUDE.md`,
      "",
      t(
        locale,
        "步骤 3/3 · 弹出人工确认接力菜单（可试按 1/2/3、按 c 复制到剪贴板，或按 q 退出）：",
        "Step 3/3 · Human-in-the-loop picker menu (try 1/2/3, press c to copy to clipboard, or q to quit):",
      ),
    ].join("\n") + "\n",
  );

  const builtins = getBuiltinAdapters();
  const findBuiltIn = (id: string) => builtins.find((a) => a.id === id)!;
  const mockCandidates: DetectedAdapter[] = [
    {
      adapter: findBuiltIn("codex"),
      installed: true,
      resolvedCommand: "codex",
      resolvedPrefixArgs: [],
      quota: {
        cliId: "codex",
        status: "known",
        remainingPercent: 0,
        resetAt: new Date(now + 4 * 3600_000 + 12 * 60_000).toISOString(),
        source: "demo",
        checkedAt: now,
      },
    },
    {
      adapter: findBuiltIn("agy"),
      installed: true,
      resolvedCommand: "agy",
      resolvedPrefixArgs: [],
      quota: {
        cliId: "agy",
        status: "known",
        remainingPercent: 89.4,
        resetAt: new Date(now + 3 * 3600_000 + 40 * 60_000).toISOString(),
        source: "demo",
        checkedAt: now,
      },
    },
    {
      adapter: findBuiltIn("claude"),
      installed: true,
      resolvedCommand: "claude",
      resolvedPrefixArgs: [],
      quota: {
        cliId: "claude",
        status: "known",
        remainingPercent: 72,
        source: "demo",
        checkedAt: now,
      },
    },
    {
      adapter: findBuiltIn("gemini"),
      installed: true,
      resolvedCommand: "gemini",
      resolvedPrefixArgs: [],
      quota: {
        cliId: "gemini",
        status: "unknown",
        remainingPercent: null,
        source: "demo",
        checkedAt: now,
      },
    },
  ];

  if (nonInteractive || (!opts.askLine && !process.stdin.isTTY)) {
    write(
      "\n" +
        handoffPreview +
        "\n\n" +
        t(
          locale,
          "✔ 演示结束！下一步运行 `cli-relay init` 体检你本机的真实 CLI，或 `cli-relay shortcut create` 生成桌面快捷方式。\n",
          "✔ Demo complete! Next, run `cli-relay init` to scan your real installed CLIs, or `cli-relay shell-init zsh` / `cli-relay shortcut create`.\n",
        ),
    );
    return { selectedAction: "non_interactive", handoffPreview };
  }

  const copyFn = opts.copyClipboard ?? copyToClipboard;
  const choice = await promptCliSelection({
    headline: t(
      locale,
      "⚠ [演示] codex 触发 HTTP 429 额度耗尽，已 0 Token 打包完整现场！",
      "⚠ [Demo] codex hit HTTP 429 quota limit — full context packed at 0 tokens!",
    ),
    subtitle: t(
      locale,
      "（模拟模式 · 变更文件 2 个 · 不修改任何磁盘文件）",
      "(Simulation mode · 2 changed files · zero files modified on disk)",
    ),
    currentCliId: "codex",
    allowContinueCurrent: false,
    candidates: mockCandidates,
    preferredOrder: ["agy", "claude", "gemini"],
    exhaustedCliIds: new Set(["codex"]),
    onCopyHandoff: () => copyFn(handoffPreview),
    askLine: opts.askLine,
    writeOut: write,
    locale,
  });

  if (choice.kind === "switch") {
    write(
      "\n" +
        t(
          locale,
          `✔ [演示] 已无缝移交至 ${choice.cliId}！真实环境中，${choice.cliId} 会立即在同目录打开并读取完整 diff + 脱敏日志，从第 11/12 条测试继续完成。\n` +
            "下一步运行 `cli-relay init` 体检你的本机 CLI，欢迎在 GitHub 点个 Star ⭐！\n",
          `✔ [Demo] Handed off cleanly to ${choice.cliId}! In real usage, ${choice.cliId} opens in the exact same directory with your full diff & redacted log to finish test 11/12.\n` +
            "Next: run `cli-relay init` to inspect your installed CLIs (and star cli-relay on GitHub if it saves your flow!)\n",
        ),
    );
    return { selectedAction: `switch:${choice.cliId}`, handoffPreview };
  }

  write(
    "\n" +
      t(
        locale,
        "✔ [演示] 已退出。运行 `cli-relay init` 即可开始真实体验！\n",
        "✔ [Demo] Exited cleanly. Run `cli-relay init` to set up your real CLIs!\n",
      ),
  );
  return { selectedAction: "quit", handoffPreview };
}
