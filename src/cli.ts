#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getAdapterById, loadAllAdapters, resolveExecutable } from "./adapters.js";
import { copyToClipboard } from "./clipboard.js";
import {
  getConfigPath,
  getCustomAdaptersPath,
  getRelayHome,
  loadConfig,
  saveConfig,
  saveCustomAdapters,
} from "./config.js";
import { runInteractiveDemo } from "./demo.js";
import {
  detectAllAdapters,
  manualHandoffWorkspace,
  resumeSavedSession,
  runDoctor,
  startRelay,
} from "./engine.js";
import {
  cleanSessions,
  computeRelayStats,
  createSession,
  findSession,
  listSessions,
  saveSession,
  writeHandoffBundle,
} from "./handoff.js";
import { resolveLocale, t, type RelayLocale } from "./i18n.js";
import { sendNonBlockingNotice } from "./notify.js";
import { formatQuotaBadge } from "./selector.js";
import { generateShellInitScript, normalizeShellName } from "./shell-init.js";
import {
  createRelayShortcut,
  getDefaultDesktopDir,
  removeRelayShortcuts,
} from "./shortcuts.js";
import { captureWorkspaceBaseline, captureWorkspaceDelta } from "./snapshot.js";
import { RelayConfigSchema } from "./types.js";

function readPackageVersion(): string {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "1.2.0";
  } catch {
    return "1.2.0";
  }
}

function usage(locale: RelayLocale): string {
  const ver = readPackageVersion();
  if (locale === "en") {
    return [
      `cli-relay v${ver} · Universal Quota-Aware AI CLI Relay (0-Token Complete Handoff)`,
      "",
      "Commands:",
      "  cli-relay init                                  Initialize ~/.cli-relay and scan installed CLIs",
      "  cli-relay demo [--non-interactive]              Run a 5s offline 0-token HTTP 429 handoff demo",
      "  cli-relay wrap <cli> [--] [args...]             Launch CLI in transparent PTY (Ctrl+] switches anytime)",
      "  cli-relay run [--cli <id>] [--headless] <task>  Run task and hand off interactively on HTTP 429 / 0%",
      "  cli-relay handoff [--to <cli>] [--copy] [task]  Pack workspace changes at 0 tokens -> pick CLI or copy",
      "  cli-relay resume [sessionId] [--to <cli>]       Resume a saved handoff session in any target CLI",
      "  cli-relay doctor [--json]                       Check PTY health, installed CLIs & live quota (0 tokens)",
      "  cli-relay status                                Quick overview of installed CLIs & remaining quota",
      "  cli-relay adapters [list]                       List all 12 built-in + custom JSON CLI adapters",
      "  cli-relay shell-init <powershell|bash|zsh|fish> [--shadow]",
      "                                                  Print safe terminal wrapper functions (read-only)",
      "  cli-relay watch [--interval-sec 60]             Background quota guard (desktop alert at <=10%)",
      "  cli-relay shortcut create [cli...] [--dir <d>]  Create independent `<CLI> (Relay)` desktop shortcuts",
      "  cli-relay shortcut remove [--dir <d>]           Remove all `(Relay)` shortcuts cleanly",
      "  cli-relay config init | show | set <key> <val>  View or update ~/.cli-relay/config.json",
      "  cli-relay sessions list | show | export [--copy] | clean",
      "                                                  Inspect, copy, or clean ~/.cli-relay/sessions/",
      "  cli-relay stats [--json]                        Show local 0-token relay statistics",
      "",
      "Global flag: --lang en|zh  (or set CLI_RELAY_LANG / `cli-relay config set language en|zh|auto`)",
      "12 built-in CLIs: codex, agy, claude, gemini, qwen, cursor-agent, opencode, aider, copilot, cline, goose, kiro",
    ].join("\n");
  }

  return [
    `cli-relay v${ver} · 通用主流 AI CLI 透明接力器（0 Token 完整现场交接）`,
    "",
    "常用命令：",
    "  cli-relay init                                 一键初始化配置并体检本机已安装 CLI",
    "  cli-relay demo [--non-interactive]             5 秒离线 0 Token 演示撞 429 打包与接力全流程",
    "  cli-relay wrap <cli> [--] [透传参数...]         透明 ConPTY 交互外壳启动指定 CLI（快捷方式默认入口）",
    "  cli-relay run [--cli <id>] <任务描述>           直接运行任务并在撞额度时交互选下一个 CLI 接棒",
    "  cli-relay handoff [--to <cli>] [--copy] [说明]  手动 0 Token 打包当前目录改动，指定 CLI / 菜单切换 / 复制剪贴板",
    "  cli-relay resume [sessionId] [--to <cli>]      恢复已保存的交接现场并选择目标 CLI 续跑",
    "  cli-relay doctor [--json]                      检查 ConPTY 健康度、已安装 CLI 与实时额度（0 Token）",
    "  cli-relay status                               快速查看本机所有主流 CLI 状态与余量",
    "  cli-relay adapters [list]                      列出全部内置与自定义 CLI 适配器及投递协议",
    "  cli-relay shell-init <powershell|bash|zsh|fish> [--shadow]",
    "                                                 输出只读终端快捷命令片段（不改你的配置文件）",
    "  cli-relay watch [--interval-sec 60]            后台定时监测各 CLI 余量，低于阈值发桌面提醒",
    "  cli-relay shortcut create [cli...] [--dir <目录>] [--cwd <工作目录>] [--force]",
    "                                                 新建独立的 `<CLI> (Relay)` 快捷方式（绝不动原版）",
    "  cli-relay shortcut remove [--dir <目录>]        一键清理所有 `(Relay)` 快捷方式",
    "  cli-relay config init | show | set <key> <val> 初始化、查看或一键修改 ~/.cli-relay/config.json",
    "  cli-relay sessions list | show [id] | export [id] [--copy] | clean",
    "                                                 查看、检视、导出/复制或清理 ~/.cli-relay/sessions/",
    "  cli-relay stats [--json]                       查看本地 0 Token 接力统计（节省次数/各 CLI 分布）",
    "",
    "全局语言选项：--lang zh|en（自动跟随系统语言，或用 `cli-relay config set language en|zh|auto`）",
    "内置 12 大主流 CLI：codex, agy, claude, gemini, qwen, cursor-agent, opencode, aider, copilot, cline, goose, kiro",
    "自定义扩展：编辑 ~/.cli-relay/adapters.json 即可接入市场上任意其他 CLI。",
  ].join("\n");
}

function parseConfigScalar(key: string, rawVal: string): unknown {
  if (key === "preferredOrder") {
    return rawVal
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (rawVal === "true") return true;
  if (rawVal === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(rawVal)) return Number(rawVal);
  return rawVal;
}

function resolveDefaultShortcutCwd(): string {
  const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  if (resolve(process.cwd()).toLowerCase() === pkgRoot.toLowerCase()) {
    return homedir();
  }
  return process.cwd();
}

/**
 * Clean option parser that respects `--` end-of-options and optional stop-at-first-positional,
 * ensuring flags inside forwarded CLI arguments or user prompts are NEVER accidentally stripped.
 */
export function parseCliArgs(
  args: string[],
  opts: {
    valueFlags?: string[];
    boolFlags?: string[];
    stopAtPositional?: boolean;
  } = {},
): {
  values: Record<string, string>;
  booleans: Set<string>;
  positionals: string[];
} {
  const valueFlags = new Set(opts.valueFlags ?? []);
  const boolFlags = new Set(opts.boolFlags ?? []);
  const values: Record<string, string> = {};
  const booleans = new Set<string>();
  const positionals: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (valueFlags.has(a) && i + 1 < args.length) {
      values[a] = args[i + 1];
      i++;
      continue;
    }
    if (boolFlags.has(a)) {
      booleans.add(a);
      continue;
    }
    if (opts.stopAtPositional) {
      positionals.push(...args.slice(i));
      break;
    }
    positionals.push(a);
  }

  return { values, booleans, positionals };
}

function extractGlobalLangFlag(rawArgv: string[]): {
  lang?: string;
  argv: string[];
} {
  let lang: string | undefined;
  const out: string[] = [];
  for (let i = 0; i < rawArgv.length; i++) {
    const a = rawArgv[i];
    if (a === "--") {
      out.push(...rawArgv.slice(i));
      break;
    }
    if (a === "--lang" && i + 1 < rawArgv.length) {
      lang = rawArgv[i + 1];
      i++;
      continue;
    }
    if (a.startsWith("--lang=")) {
      lang = a.slice("--lang=".length);
      continue;
    }
    out.push(a);
  }
  return { lang, argv: out };
}

function resolveEffectiveLocale(explicitLang?: string): RelayLocale {
  let configLang: "auto" | "zh" | "en" = "auto";
  try {
    configLang = loadConfig().language;
  } catch {
    // ignore broken config when showing help / errors
  }
  return resolveLocale({ explicit: explicitLang, configLanguage: configLang });
}

async function main() {
  const { lang: explicitLang, argv } = extractGlobalLangFlag(process.argv.slice(2));
  const locale = resolveEffectiveLocale(explicitLang);
  const cmd = argv[0];

  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(usage(locale));
    return;
  }

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    console.log(readPackageVersion());
    return;
  }

  if (cmd === "demo") {
    const parsed = parseCliArgs(argv.slice(1), {
      boolFlags: ["--non-interactive", "-y"],
    });
    await runInteractiveDemo({
      locale,
      nonInteractive:
        parsed.booleans.has("--non-interactive") || parsed.booleans.has("-y"),
    });
    return;
  }

  if (cmd === "shell-init") {
    const parsed = parseCliArgs(argv.slice(1), {
      boolFlags: ["--shadow"],
    });
    const shell = normalizeShellName(parsed.positionals[0]);
    if (!shell) {
      console.error(
        t(
          locale,
          "用法：cli-relay shell-init <powershell|bash|zsh|fish> [--shadow]",
          "Usage: cli-relay shell-init <powershell|bash|zsh|fish> [--shadow]",
        ),
      );
      process.exitCode = 2;
      return;
    }
    const adapters = loadAllAdapters();
    process.stdout.write(
      generateShellInitScript({
        shell,
        adapters,
        shadow: parsed.booleans.has("--shadow"),
      }),
    );
    return;
  }

  if (cmd === "init") {
    const cfgPath = saveConfig(loadConfig());
    const customPath = getCustomAdaptersPath();
    if (!existsSync(customPath)) saveCustomAdapters([]);
    console.log(
      t(
        locale,
        `✔ 已初始化配置目录：${getRelayHome()}`,
        `✔ Initialized config directory: ${getRelayHome()}`,
      ),
    );
    console.log(t(locale, `  配置文件：${cfgPath}`, `  Config file: ${cfgPath}`));
    console.log(
      t(locale, `  自定义 CLI：${customPath}`, `  Custom CLIs: ${customPath}`),
    );
    const report = await runDoctor();
    const installed = report.adapters.filter((a) => a.installed).map((a) => a.id);
    console.log(
      t(
        locale,
        `  ConPTY 状态：${report.ptyHealth.ok ? "✔ 正常" : "✖ 异常 (" + (report.ptyHealth.error ?? "") + ")"}`,
        `  PTY Health: ${report.ptyHealth.ok ? "✔ OK" : "✖ Error (" + (report.ptyHealth.error ?? "") + ")"}`,
      ),
    );
    console.log(
      t(
        locale,
        `  已检测到本机 CLI：${installed.length > 0 ? installed.join(", ") : "无"}`,
        `  Installed CLIs detected: ${installed.length > 0 ? installed.join(", ") : "none"}`,
      ),
    );
    console.log(
      t(
        locale,
        "\n下一步：运行 `cli-relay demo` 5 秒体验接力，或 `cli-relay shortcut create` / `cli-relay shell-init powershell`。",
        "\nNext: run `cli-relay demo` for a 5s offline walkthrough, or `cli-relay shortcut create` / `cli-relay shell-init zsh`.",
      ),
    );
    return;
  }

  if (cmd === "doctor" || cmd === "status") {
    const parsed = parseCliArgs(argv.slice(1), { boolFlags: ["--json"] });
    const report = await runDoctor();
    if (parsed.booleans.has("--json")) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(
      t(
        locale,
        `\nCLI-Relay 诊断报告 (Node ${report.nodeVersion} · ${report.platform})`,
        `\nCLI-Relay Doctor Report (Node ${report.nodeVersion} · ${report.platform})`,
      ),
    );
    console.log(
      t(locale, `数据目录：${report.relayHome}`, `Data Home: ${report.relayHome}`),
    );
    console.log(
      t(
        locale,
        `ConPTY 终端外壳：${report.ptyHealth.ok ? "✔ 正常" : "✖ 异常 (" + (report.ptyHealth.error ?? "") + ")"}`,
        `PTY Shell Health: ${report.ptyHealth.ok ? "✔ OK" : "✖ Error (" + (report.ptyHealth.error ?? "") + ")"}`,
      ),
    );
    console.log(
      t(
        locale,
        "\n已注册主流与自定义 CLI：\n  ID            状态       实时额度                       来源\n  ---------------------------------------------------------------------------",
        "\nRegistered Built-in & Custom CLIs:\n  ID            Status     Live Quota                     Source\n  ---------------------------------------------------------------------------",
      ),
    );
    for (const a of report.adapters) {
      const st = a.installed
        ? t(locale, "✔ 已安装", "✔ ready ")
        : t(locale, "· 未安装", "· absent");
      const quotaText = a.installed
        ? formatQuotaBadge(
            {
              cliId: a.id,
              status: a.quotaStatus,
              remainingPercent: a.remainingPercent,
              resetAt: a.resetAt,
              source: a.quotaSource,
              checkedAt: Date.now(),
            },
            false,
            locale,
          )
        : "-";
      console.log(
        `  ${a.id.padEnd(13)} ${st.padEnd(9)} ${quotaText.padEnd(30)} ${a.quotaSource}`,
      );
    }
    console.log("");
    return;
  }

  if (cmd === "wrap") {
    // Allow `--pause-on-exit` & `--cwd-b64` either before or immediately after <cli> (shortcut format),
    // but stop parsing cli-relay options as soon as `--` or any unknown forwarded CLI flag appears!
    const rawWrap = argv.slice(1);
    let pauseOnExit = false;
    let cwdB64: string | undefined;
    let cliId: string | undefined;
    const extraArgs: string[] = [];

    for (let i = 0; i < rawWrap.length; i++) {
      const a = rawWrap[i];
      if (a === "--") {
        extraArgs.push(...rawWrap.slice(i + 1));
        break;
      }
      if (a === "--pause-on-exit" && extraArgs.length === 0) {
        pauseOnExit = true;
        continue;
      }
      if (a === "--cwd-b64" && i + 1 < rawWrap.length && extraArgs.length === 0) {
        cwdB64 = rawWrap[i + 1];
        i++;
        continue;
      }
      if (!cliId && !a.startsWith("-")) {
        cliId = a;
        continue;
      }
      extraArgs.push(...rawWrap.slice(i));
      break;
    }

    if (!cliId) {
      console.error(
        t(
          locale,
          "用法：cli-relay wrap <cli> [--pause-on-exit] [--] [透传参数...]",
          "Usage: cli-relay wrap <cli> [--pause-on-exit] [--] [passthrough args...]",
        ),
      );
      process.exitCode = 2;
      return;
    }
    const wrapCwd = cwdB64
      ? Buffer.from(cwdB64, "base64").toString("utf8")
      : process.cwd();
    const res = await startRelay({
      cliId,
      mode: "interactive",
      cwd: wrapCwd,
      extraArgs,
      deps: { locale },
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    if (pauseOnExit && process.stdin.isTTY && res.status !== "completed") {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        await rl.question(
          t(locale, "\n按回车键关闭窗口...", "\nPress Enter to close window..."),
        );
      } finally {
        rl.close();
      }
    }
    return;
  }

  if (cmd === "run") {
    const parsed = parseCliArgs(argv.slice(1), {
      valueFlags: ["--cli", "--cwd"],
      boolFlags: ["--headless"],
      stopAtPositional: true,
    });
    const requestedCli = parsed.values["--cli"];
    const cwd = parsed.values["--cwd"] ?? process.cwd();
    const headless = parsed.booleans.has("--headless");
    const prompt = parsed.positionals.join(" ").trim();
    if (!prompt) {
      console.error(
        t(
          locale,
          "用法：cli-relay run [--cli <id>] [--headless] [--] <任务描述>",
          "Usage: cli-relay run [--cli <id>] [--headless] [--] <task prompt>",
        ),
      );
      process.exitCode = 2;
      return;
    }

    const cfg = loadConfig();
    let cliId = requestedCli;
    if (!cliId) {
      const detected = await detectAllAdapters();
      const installed = detected.filter((d) => d.installed);
      const picked =
        cfg.preferredOrder.find((id) =>
          installed.some((d) => d.adapter.id === id),
        ) ?? installed[0]?.adapter.id;
      if (!picked) {
        console.error(
          t(
            locale,
            "未在本机检测到任何已支持的 CLI。请先运行 cli-relay doctor。",
            "No supported CLI detected on PATH. Run `cli-relay doctor` first.",
          ),
        );
        process.exitCode = 1;
        return;
      }
      cliId = picked;
    }

    const res = await startRelay({
      cliId,
      mode: headless ? "headless" : "interactive",
      cwd,
      initialPrompt: prompt,
      deps: { locale },
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "handoff") {
    const parsed = parseCliArgs(argv.slice(1), {
      valueFlags: ["--from", "--to", "--cwd"],
      boolFlags: ["--headless", "--copy"],
      stopAtPositional: true,
    });
    const fromCli = parsed.values["--from"];
    const toCli = parsed.values["--to"];
    const cwd = resolve(parsed.values["--cwd"] ?? process.cwd());
    const headless = parsed.booleans.has("--headless");
    const copyOnly = parsed.booleans.has("--copy");
    const taskDescription =
      parsed.positionals.join(" ").trim() ||
      t(
        locale,
        "请核对当前工作区已有改动并继续完成未竟任务。",
        "Inspect existing edits in this workspace and continue completing the remaining work.",
      );

    if (copyOnly) {
      const cfg = loadConfig();
      const baseline = await captureWorkspaceBaseline(cwd, cfg.maxUntrackedFileBytes);
      const delta = await captureWorkspaceDelta(cwd, baseline, {
        maxUntrackedFileBytes: cfg.maxUntrackedFileBytes,
        redact: cfg.redactSecretsInLogs,
        includeExistingFilesIfNonGit: true,
      });
      const session = createSession({
        cwd,
        originalPrompt: taskDescription,
        redactSecrets: cfg.redactSecretsInLogs,
      });
      const nowIso = new Date().toISOString();
      const bundle = writeHandoffBundle({
        session,
        stepNumber: 1,
        cliId: fromCli ?? "external",
        mode: headless ? "headless" : "interactive",
        startedAt: nowIso,
        endedAt: nowIso,
        exitCode: null,
        outcome: "user_hotkey_switch",
        exhaustionReason: t(
          locale,
          "手动打包并导出到剪贴板",
          "Manual pack & export to clipboard",
        ),
        rawOutput: "",
        delta,
        redactSecrets: cfg.redactSecretsInLogs,
        locale,
      });
      session.status = "paused_for_resume";
      saveSession(session);
      const copied = await copyToClipboard(bundle.handoffMarkdown);
      console.log(
        t(
          locale,
          `✔ 完整交接单已生成（采集文件 ${delta.changedFiles.length} 个）：\n  ${bundle.handoffPath}`,
          `✔ Complete handoff generated (${delta.changedFiles.length} files captured):\n  ${bundle.handoffPath}`,
        ),
      );
      if (copied.ok) {
        console.log(
          t(
            locale,
            "✔ 已复制到系统剪贴板！现在可直接 Ctrl+V 粘贴到 Cursor / Windsurf / Claude / ChatGPT 网页版继续干活。",
            "✔ Copied to clipboard! Paste directly into Cursor / Windsurf / Claude / ChatGPT Web.",
          ),
        );
      } else {
        console.log(
          t(
            locale,
            `⚠ 复制到剪贴板失败（${copied.error ?? "无可用剪贴板"}），可直接打开上述文件。`,
            `⚠ Clipboard copy failed (${copied.error ?? "unavailable"}); open the file path above directly.`,
          ),
        );
      }
      return;
    }

    const res = await manualHandoffWorkspace({
      cwd,
      taskDescription,
      previousCliId: fromCli,
      targetCliId: toCli,
      mode: headless ? "headless" : "interactive",
      deps: { locale },
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "resume") {
    const parsed = parseCliArgs(argv.slice(1), {
      valueFlags: ["--to"],
      boolFlags: ["--headless"],
    });
    const res = await resumeSavedSession({
      sessionId: parsed.positionals[0],
      targetCliId: parsed.values["--to"],
      mode: parsed.booleans.has("--headless") ? "headless" : "interactive",
      deps: { locale },
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "watch") {
    const parsed = parseCliArgs(argv.slice(1), {
      valueFlags: ["--interval-sec"],
      boolFlags: ["--once"],
    });
    const cfg = loadConfig();
    const intervalSec = Math.max(
      15,
      Number(parsed.values["--interval-sec"] ?? String(cfg.quotaPollIntervalSec)),
    );
    const once = parsed.booleans.has("--once");
    const alerted = new Set<string>();
    const pollOnce = async () => {
      const list = await detectAllAdapters({}, { bypassCache: true });
      const ts = new Date().toISOString().slice(11, 19);
      const parts: string[] = [];
      for (const item of list) {
        if (!item.installed) continue;
        parts.push(`${item.adapter.id}=${formatQuotaBadge(item.quota, false, locale)}`);
        if (
          item.quota.status === "known" &&
          item.quota.remainingPercent !== null &&
          item.quota.remainingPercent <= cfg.lowQuotaThresholdPercent
        ) {
          if (!alerted.has(item.adapter.id)) {
            alerted.add(item.adapter.id);
            sendNonBlockingNotice({
              title: t(
                locale,
                `CLI-Relay 后台额度提醒 (${item.adapter.id})`,
                `CLI-Relay Quota Guard (${item.adapter.id})`,
              ),
              message: t(
                locale,
                `${item.adapter.id} 剩余额度约 ${item.quota.remainingPercent}%（≤ ${cfg.lowQuotaThresholdPercent}%），可在项目目录执行 cli-relay handoff 随时交接。`,
                `${item.adapter.id} remaining ~${item.quota.remainingPercent}% (<= ${cfg.lowQuotaThresholdPercent}%). Run \`cli-relay handoff\` anytime to switch.`,
              ),
              desktopEnabled: cfg.desktopNotifications,
            });
          }
        } else {
          alerted.delete(item.adapter.id);
        }
      }
      console.log(
        `[${ts}] ${parts.join(" | ") || t(locale, "未检测到已安装 CLI", "No installed CLIs detected")}`,
      );
    };

    await pollOnce();
    if (once) return;
    console.log(
      t(
        locale,
        `后台额度守卫已启动（每 ${intervalSec} 秒检查一次，阈值 ≤ ${cfg.lowQuotaThresholdPercent}%，按 Ctrl+C 退出）。`,
        `Background quota guard running (every ${intervalSec}s, threshold <= ${cfg.lowQuotaThresholdPercent}%, Ctrl+C to exit).`,
      ),
    );
    let stopping = false;
    let sleepTimer: NodeJS.Timeout | null = null;
    let wakeSleep: (() => void) | null = null;
    const stop = () => {
      stopping = true;
      if (sleepTimer) {
        clearTimeout(sleepTimer);
        sleepTimer = null;
      }
      wakeSleep?.();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      while (!stopping) {
        await new Promise<void>((r) => {
          wakeSleep = r;
          sleepTimer = setTimeout(r, intervalSec * 1000);
        });
        sleepTimer = null;
        wakeSleep = null;
        if (!stopping) await pollOnce();
      }
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
    return;
  }

  if (cmd === "shortcut") {
    const action = argv[1];
    const parsed = parseCliArgs(argv.slice(2), {
      valueFlags: ["--dir", "--cwd"],
      boolFlags: ["--force"],
    });
    const targetDir = parsed.values["--dir"] ?? getDefaultDesktopDir();
    const workingDir = parsed.values["--cwd"] ?? resolveDefaultShortcutCwd();
    const force = parsed.booleans.has("--force");

    if (action === "remove") {
      const removed = removeRelayShortcuts(targetDir);
      console.log(
        removed.length > 0
          ? t(
              locale,
              `已安全删除 ${removed.length} 个 (Relay) 快捷方式：\n`,
              `Safely removed ${removed.length} (Relay) shortcuts:\n`,
            ) + removed.map((p) => "  - " + p).join("\n")
          : t(
              locale,
              `目录 ${targetDir} 中没有需要清理的 (Relay) 快捷方式。`,
              `No (Relay) shortcuts found in ${targetDir}.`,
            ),
      );
      return;
    }

    if (action === "create") {
      const cliIds = parsed.positionals;
      const all = loadAllAdapters();
      let targets = cliIds;
      if (targets.length === 0) {
        const detected = await detectAllAdapters();
        targets = detected.filter((d) => d.installed).map((d) => d.adapter.id);
      }
      if (targets.length === 0) {
        console.error(
          t(
            locale,
            "未检测到已安装 CLI，可显式传入名称例如：cli-relay shortcut create codex agy",
            "No installed CLIs detected. Pass IDs explicitly, e.g.: cli-relay shortcut create codex agy",
          ),
        );
        process.exitCode = 1;
        return;
      }
      const cliEntryPath = fileURLToPath(import.meta.url);
      for (const id of targets) {
        const adapter = getAdapterById(id) ?? all.find((a) => a.id === id);
        if (!adapter) {
          console.error(t(locale, `跳过未知 CLI：${id}`, `Skipped unknown CLI: ${id}`));
          continue;
        }
        const res = await createRelayShortcut({
          adapter,
          cliEntryPath,
          targetDir,
          workingDir,
          overwriteRelayOnly: force,
        });
        console.log(
          res.created
            ? t(locale, `✔ 已创建独立快捷方式：${res.path}`, `✔ Created independent shortcut: ${res.path}`)
            : t(locale, `· 跳过 ${id}：${res.reason} (${res.path})`, `· Skipped ${id}: ${res.reason} (${res.path})`),
        );
      }
      return;
    }

    console.error(
      t(
        locale,
        "用法：cli-relay shortcut create [cli...] [--dir <目录>] | remove [--dir <目录>]",
        "Usage: cli-relay shortcut create [cli...] [--dir <dir>] | remove [--dir <dir>]",
      ),
    );
    process.exitCode = 2;
    return;
  }

  if (cmd === "adapters") {
    const all = loadAllAdapters();
    console.log(
      t(
        locale,
        `\n已注册 CLI 适配器（共 ${all.length} 个）：\n  ID            状态       交互投递     无头投递     额度探针         名称\n  ----------------------------------------------------------------------------------`,
        `\nRegistered CLI Adapters (${all.length} total):\n  ID            Status     Interactive  Headless     Quota Probe      Name\n  ----------------------------------------------------------------------------------`,
      ),
    );
    for (const a of all) {
      const res = resolveExecutable(a);
      const st = res.found
        ? t(locale, "✔ 已安装", "✔ ready ")
        : t(locale, "· 未安装", "· absent");
      const hd = a.headless ? a.headless.delivery : "-";
      console.log(
        `  ${a.id.padEnd(13)} ${st.padEnd(9)} ${a.interactive.delivery.padEnd(12)} ${hd.padEnd(12)} ${a.quotaProbe.kind.padEnd(16)} ${a.displayName}`,
      );
    }
    console.log(
      t(
        locale,
        `\n自定义扩展文件：${getCustomAdaptersPath()}\n`,
        `\nCustom adapters file: ${getCustomAdaptersPath()}\n`,
      ),
    );
    return;
  }

  if (cmd === "stats") {
    const parsed = parseCliArgs(argv.slice(1), { boolFlags: ["--json"] });
    const stats = computeRelayStats();
    if (parsed.booleans.has("--json")) {
      console.log(JSON.stringify(stats, null, 2));
      return;
    }
    console.log(t(locale, "\nCLI-Relay 本地 0 Token 接力统计", "\nCLI-Relay Local 0-Token Relay Stats"));
    console.log(
      t(
        locale,
        `  累计会话数：${stats.totalSessions}（已完成 ${stats.completedSessions} · 待恢复 ${stats.pausedSessions}）`,
        `  Sessions: ${stats.totalSessions} (completed ${stats.completedSessions} · resumable ${stats.pausedSessions})`,
      ),
    );
    console.log(
      t(
        locale,
        `  累计执行棒数：${stats.totalSteps}（429/耗尽接力 ${stats.exhaustionHandoffs} 次 · 热键主动切换 ${stats.hotkeyHandoffs} 次）`,
        `  Total Hops: ${stats.totalSteps} (429/quota handoffs: ${stats.exhaustionHandoffs} · manual switches: ${stats.hotkeyHandoffs})`,
      ),
    );
    console.log(
      t(
        locale,
        `  累计无损保护变更文件数：${stats.totalChangedFilesRecorded}`,
        `  Changed Files Preserved: ${stats.totalChangedFilesRecorded}`,
      ),
    );
    const entries = Object.entries(stats.cliUsage);
    if (entries.length > 0) {
      console.log(t(locale, "\n  各 CLI 使用分布：", "\n  CLI Breakdown:"));
      for (const [id, u] of entries.sort((a, b) => b[1].runs - a[1].runs)) {
        console.log(
          t(
            locale,
            `    - ${id.padEnd(13)} 启动 ${u.runs} 次 | 正常完成 ${u.completions} | 触发耗尽 ${u.exhaustions}`,
            `    - ${id.padEnd(13)} runs ${u.runs} | completed ${u.completions} | exhausted ${u.exhaustions}`,
          ),
        );
      }
    }
    console.log("");
    return;
  }

  if (cmd === "config") {
    const action = argv[1] ?? "show";
    if (action === "init") {
      const cfgPath = saveConfig(loadConfig());
      const customPath = getCustomAdaptersPath();
      if (!existsSync(customPath)) saveCustomAdapters([]);
      console.log(
        t(
          locale,
          `✔ 配置已初始化：\n  ${cfgPath}\n  ${customPath}`,
          `✔ Config initialized:\n  ${cfgPath}\n  ${customPath}`,
        ),
      );
      return;
    }
    if (action === "set") {
      const key = argv[2];
      const rawVal = argv[3];
      if (!key || rawVal === undefined) {
        console.error(
          t(
            locale,
            "用法：cli-relay config set <配置项> <值>\n示例：cli-relay config set lowQuotaThresholdPercent 15",
            "Usage: cli-relay config set <key> <value>\nExample: cli-relay config set language en",
          ),
        );
        process.exitCode = 2;
        return;
      }
      const current = loadConfig();
      const candidate = { ...current, [key]: parseConfigScalar(key, rawVal) };
      const parsed = RelayConfigSchema.safeParse(candidate);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
          .join("; ");
        console.error(
          t(locale, `✖ 配置修改失败：${msg}`, `✖ Invalid config value: ${msg}`),
        );
        process.exitCode = 2;
        return;
      }
      const cfgPath = saveConfig(parsed.data);
      console.log(
        t(
          locale,
          `✔ 已更新 ${key} = ${JSON.stringify(parsed.data[key as keyof typeof parsed.data])}（${cfgPath}）`,
          `✔ Updated ${key} = ${JSON.stringify(parsed.data[key as keyof typeof parsed.data])} (${cfgPath})`,
        ),
      );
      return;
    }
    console.log(
      JSON.stringify(
        {
          relayHome: getRelayHome(),
          configPath: getConfigPath(),
          customAdaptersPath: getCustomAdaptersPath(),
          config: loadConfig(),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (cmd === "sessions") {
    const action = argv[1] ?? "list";
    if (action === "clean") {
      const n = cleanSessions();
      console.log(
        t(
          locale,
          `已清理 ${n} 条历史接力会话记录。`,
          `Cleaned ${n} historical relay sessions.`,
        ),
      );
      return;
    }
    if (action === "export") {
      const parsed = parseCliArgs(argv.slice(2), { boolFlags: ["--copy"] });
      const doCopy = parsed.booleans.has("--copy");
      const idArg = parsed.positionals[0];
      const target = findSession(idArg);
      if (!target || !target.latestHandoffPath || !existsSync(target.latestHandoffPath)) {
        console.error(
          t(locale, "未找到可导出的接力交接单。", "No exportable handoff bundle found."),
        );
        process.exitCode = 1;
        return;
      }
      const md = readFileSync(target.latestHandoffPath, "utf8");
      if (doCopy) {
        const copied = await copyToClipboard(md);
        if (copied.ok) {
          console.log(
            t(
              locale,
              `✔ 已将会话 ${target.id} 的完整交接单复制到系统剪贴板（${md.length} 字符）！`,
              `✔ Copied session ${target.id} handoff to clipboard (${md.length} chars)!`,
            ),
          );
        } else {
          console.error(
            t(
              locale,
              `⚠ 复制失败（${copied.error ?? "无可用剪贴板"}），文件路径：${target.latestHandoffPath}`,
              `⚠ Copy failed (${copied.error ?? "unavailable"}); file: ${target.latestHandoffPath}`,
            ),
          );
          process.exitCode = 1;
        }
      } else {
        process.stdout.write(md);
      }
      return;
    }
    if (action === "show") {
      const target = findSession(argv[2]);
      if (!target) {
        console.error(t(locale, "未找到匹配的接力会话。", "Matching relay session not found."));
        process.exitCode = 1;
        return;
      }
      console.log(t(locale, `会话 ID：${target.id}`, `Session ID: ${target.id}`));
      console.log(t(locale, `状态：${target.status}`, `Status: ${target.status}`));
      console.log(t(locale, `工作目录：${target.cwd}`, `CWD: ${target.cwd}`));
      console.log(t(locale, `创建时间：${target.createdAt}`, `Created: ${target.createdAt}`));
      if (target.latestHandoffPath) {
        console.log(
          t(
            locale,
            `最新交接单：${target.latestHandoffPath}`,
            `Latest Handoff: ${target.latestHandoffPath}`,
          ),
        );
      }
      console.log(
        t(
          locale,
          `接力棒次（共 ${target.steps.length} 棒）：`,
          `Steps (${target.steps.length} total):`,
        ),
      );
      for (const st of target.steps) {
        console.log(
          `  #${st.step} ${st.cliId} (${st.mode}) -> ${st.outcome} | files=${st.changedFilesCount}${st.exhaustionReason ? ` | ${st.exhaustionReason}` : ""}`,
        );
      }
      return;
    }
    const list = listSessions();
    if (list.length === 0) {
      console.log(t(locale, "暂无历史接力会话。", "No saved relay sessions yet."));
      return;
    }
    for (const s of list.slice(0, 20)) {
      console.log(
        `${s.id}  [${s.status}]  steps=${s.steps.length}  cwd=${s.cwd}${s.latestHandoffPath ? `\n    handoff: ${s.latestHandoffPath}` : ""}`,
      );
    }
    return;
  }

  console.error(
    `${t(locale, `未知命令：${cmd}`, `Unknown command: ${cmd}`)}\n\n${usage(locale)}`,
  );
  process.exitCode = 2;
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    const entryUrl = pathToFileURL(realpathSync(resolve(process.argv[1]))).href;
    const selfUrl = pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
    return entryUrl === selfUrl;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch(async (err) => {
    console.error(
      `[cli-relay] ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exitCode = 1;
    if (process.argv.includes("--pause-on-exit") && process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        await rl.question("\nPress Enter to close...");
      } finally {
        rl.close();
      }
    }
  });
}
