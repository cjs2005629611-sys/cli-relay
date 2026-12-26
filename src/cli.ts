#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { getAdapterById, loadAllAdapters } from "./adapters.js";
import {
  getConfigPath,
  getCustomAdaptersPath,
  getRelayHome,
  loadConfig,
  saveConfig,
  saveCustomAdapters,
} from "./config.js";
import {
  detectAllAdapters,
  manualHandoffWorkspace,
  resumeSavedSession,
  runDoctor,
  startRelay,
} from "./engine.js";
import { cleanSessions, findSession, listSessions } from "./handoff.js";
import { sendNonBlockingNotice } from "./notify.js";
import { formatQuotaBadge } from "./selector.js";
import {
  createRelayShortcut,
  getDefaultDesktopDir,
  removeRelayShortcuts,
} from "./shortcuts.js";

function readPackageVersion(): string {
  try {
    const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "1.0.0";
  } catch {
    return "1.0.0";
  }
}

function usage(): string {
  return [
    `cli-relay v${readPackageVersion()} · 通用主流 AI CLI 透明接力器（0 Token 完整现场交接）`,
    "",
    "常用命令：",
    "  cli-relay init                           一键初始化配置并体检本机已安装 CLI",
    "  cli-relay wrap <cli> [透传参数...]       透明 ConPTY 交互外壳启动指定 CLI（桌面快捷方式默认入口）",
    "  cli-relay run [--cli <id>] <任务描述>     直接运行任务并在撞额度时交互选下一个 CLI 接棒",
    "  cli-relay handoff [任务说明]              手动打包当前目录完整改动并选择任意 CLI 接盘",
    "  cli-relay resume [sessionId]             恢复已保存的交接现场并选择目标 CLI 续跑",
    "  cli-relay doctor [--json]                检查 ConPTY 健康度、已安装 CLI 与实时额度（0 Token）",
    "  cli-relay status                         快速查看本机所有主流 CLI 状态与余量",
    "  cli-relay watch [--interval-sec 60]      后台定时监测各 CLI 余量，低于阈值发桌面提醒",
    "  cli-relay shortcut create [cli...] [--dir <目录>] [--cwd <工作目录>] [--force]",
    "                                           新建独立的 `<CLI> (Relay)` 快捷方式（绝不动原版）",
    "  cli-relay shortcut remove [--dir <目录>]  一键清理所有 `(Relay)` 快捷方式",
    "  cli-relay config init | show             初始化或查看 ~/.cli-relay/config.json",
    "  cli-relay sessions list | show [id] | clean",
    "                                           查看、检视或清理 ~/.cli-relay/sessions/",
    "",
    "内置主流 CLI：codex, agy, claude, gemini, opencode, aider, copilot",
    "自定义扩展：编辑 ~/.cli-relay/adapters.json 即可接入市场上任意其他 CLI。",
  ].join("\n");
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

function stripFlags(args: string[], valueFlags: string[], boolFlags: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (valueFlags.includes(a)) {
      i++;
      continue;
    }
    if (boolFlags.includes(a)) continue;
    out.push(a);
  }
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(usage());
    return;
  }

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    console.log(readPackageVersion());
    return;
  }

  if (cmd === "init") {
    const cfgPath = saveConfig(loadConfig());
    const customPath = getCustomAdaptersPath();
    if (!existsSync(customPath)) saveCustomAdapters([]);
    console.log(`✔ 已初始化配置目录：${getRelayHome()}`);
    console.log(`  配置文件：${cfgPath}`);
    console.log(`  自定义 CLI：${customPath}`);
    const report = await runDoctor();
    const installed = report.adapters.filter((a) => a.installed).map((a) => a.id);
    console.log(
      `  ConPTY 状态：${report.ptyHealth.ok ? "✔ 正常" : "✖ 异常 (" + (report.ptyHealth.error ?? "") + ")"}`,
    );
    console.log(
      `  已检测到本机 CLI：${installed.length > 0 ? installed.join(", ") : "无"}`,
    );
    console.log("\n下一步可运行 `cli-relay shortcut create` 在桌面生成独立 (Relay) 快捷方式。");
    return;
  }

  if (cmd === "doctor" || cmd === "status") {
    const asJson = hasFlag(argv, "--json");
    const report = await runDoctor();
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(`\nCLI-Relay 诊断报告 (Node ${report.nodeVersion} · ${report.platform})`);
    console.log(`数据目录：${report.relayHome}`);
    console.log(
      `ConPTY 终端外壳：${report.ptyHealth.ok ? "✔ 正常" : "✖ 异常 (" + (report.ptyHealth.error ?? "") + ")"}`,
    );
    console.log("\n已注册主流与自定义 CLI：");
    console.log("  ID         状态       实时额度                       来源");
    console.log("  ------------------------------------------------------------------------");
    for (const a of report.adapters) {
      const st = a.installed ? "✔ 已安装" : "· 未安装";
      const quotaText = a.installed
        ? formatQuotaBadge({
            cliId: a.id,
            status: a.quotaStatus,
            remainingPercent: a.remainingPercent,
            resetAt: a.resetAt,
            source: a.quotaSource,
            checkedAt: Date.now(),
          })
        : "-";
      console.log(
        `  ${a.id.padEnd(10)} ${st.padEnd(8)} ${quotaText.padEnd(30)} ${a.quotaSource}`,
      );
    }
    console.log("");
    return;
  }

  if (cmd === "wrap") {
    const rawWrapArgs = argv.slice(1);
    const pauseOnExit = hasFlag(rawWrapArgs, "--pause-on-exit");
    const cwdB64 = getFlagValue(rawWrapArgs, "--cwd-b64");
    const wrapCwd = cwdB64
      ? Buffer.from(cwdB64, "base64").toString("utf8")
      : process.cwd();
    const cleanedWrapArgs = stripFlags(
      rawWrapArgs,
      ["--cwd-b64"],
      ["--pause-on-exit"],
    );
    const cliId = cleanedWrapArgs[0];
    if (!cliId) {
      console.error("用法：cli-relay wrap <cli> [--pause-on-exit] [透传参数...]");
      process.exitCode = 2;
      return;
    }
    const extraArgs = cleanedWrapArgs.slice(1);
    const res = await startRelay({
      cliId,
      mode: "interactive",
      cwd: wrapCwd,
      extraArgs,
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    if (
      pauseOnExit &&
      process.stdin.isTTY &&
      res.status !== "completed"
    ) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        await rl.question("\n按回车键关闭窗口...");
      } finally {
        rl.close();
      }
    }
    return;
  }

  if (cmd === "run") {
    const sub = argv.slice(1);
    const requestedCli = getFlagValue(sub, "--cli");
    const cwd = getFlagValue(sub, "--cwd") ?? process.cwd();
    const headless = hasFlag(sub, "--headless");
    const positional = stripFlags(sub, ["--cli", "--cwd"], ["--headless"]);
    const prompt = positional.join(" ").trim();
    if (!prompt) {
      console.error("用法：cli-relay run [--cli <id>] [--headless] <任务描述>");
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
        console.error("未在本机检测到任何已支持的 CLI。请先运行 cli-relay doctor。");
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
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "handoff") {
    const sub = argv.slice(1);
    const fromCli = getFlagValue(sub, "--from");
    const cwd = getFlagValue(sub, "--cwd") ?? process.cwd();
    const headless = hasFlag(sub, "--headless");
    const positional = stripFlags(sub, ["--from", "--cwd"], ["--headless"]);
    const taskDescription =
      positional.join(" ").trim() || "请核对当前工作区已有改动并继续完成未竟任务。";
    const res = await manualHandoffWorkspace({
      cwd,
      taskDescription,
      previousCliId: fromCli,
      mode: headless ? "headless" : "interactive",
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "resume") {
    const sub = argv.slice(1);
    const headless = hasFlag(sub, "--headless");
    const positional = stripFlags(sub, [], ["--headless"]);
    const res = await resumeSavedSession({
      sessionId: positional[0],
      mode: headless ? "headless" : "interactive",
    });
    if (res.status === "error") process.exitCode = res.lastExitCode ?? 1;
    return;
  }

  if (cmd === "watch") {
    const sub = argv.slice(1);
    const cfg = loadConfig();
    const intervalSec = Math.max(
      15,
      Number(getFlagValue(sub, "--interval-sec") ?? String(cfg.quotaPollIntervalSec)),
    );
    const once = hasFlag(sub, "--once");
    const alerted = new Set<string>();
    const pollOnce = async () => {
      const list = await detectAllAdapters({}, { bypassCache: true });
      const ts = new Date().toISOString().slice(11, 19);
      const parts: string[] = [];
      for (const item of list) {
        if (!item.installed) continue;
        parts.push(`${item.adapter.id}=${formatQuotaBadge(item.quota)}`);
        if (
          item.quota.status === "known" &&
          item.quota.remainingPercent !== null &&
          item.quota.remainingPercent <= cfg.lowQuotaThresholdPercent
        ) {
          if (!alerted.has(item.adapter.id)) {
            alerted.add(item.adapter.id);
            sendNonBlockingNotice({
              title: `CLI-Relay 后台额度提醒 (${item.adapter.id})`,
              message: `${item.adapter.id} 剩余额度约 ${item.quota.remainingPercent}%（≤ ${cfg.lowQuotaThresholdPercent}%），可在项目目录执行 cli-relay handoff 随时交接。`,
              desktopEnabled: cfg.desktopNotifications,
            });
          }
        } else {
          alerted.delete(item.adapter.id);
        }
      }
      console.log(`[${ts}] ${parts.join(" | ") || "未检测到已安装 CLI"}`);
    };

    await pollOnce();
    if (once) return;
    console.log(
      `后台额度守卫已启动（每 ${intervalSec} 秒检查一次，阈值 ≤ ${cfg.lowQuotaThresholdPercent}%，按 Ctrl+C 退出）。`,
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
    const sub = argv.slice(2);
    const targetDir = getFlagValue(sub, "--dir") ?? getDefaultDesktopDir();
    const workingDir = getFlagValue(sub, "--cwd") ?? process.cwd();
    const force = hasFlag(sub, "--force");

    if (action === "remove") {
      const removed = removeRelayShortcuts(targetDir);
      console.log(
        removed.length > 0
          ? `已安全删除 ${removed.length} 个 (Relay) 快捷方式：\n` +
              removed.map((p) => "  - " + p).join("\n")
          : `目录 ${targetDir} 中没有需要清理的 (Relay) 快捷方式。`,
      );
      return;
    }

    if (action === "create") {
      const cliIds = stripFlags(sub, ["--dir", "--cwd"], ["--force"]);
      const all = loadAllAdapters();
      let targets = cliIds;
      if (targets.length === 0) {
        const detected = await detectAllAdapters();
        targets = detected.filter((d) => d.installed).map((d) => d.adapter.id);
      }
      if (targets.length === 0) {
        console.error("未检测到已安装 CLI，可显式传入名称例如：cli-relay shortcut create codex agy");
        process.exitCode = 1;
        return;
      }
      const cliEntryPath = fileURLToPath(import.meta.url);
      for (const id of targets) {
        const adapter = getAdapterById(id) ?? all.find((a) => a.id === id);
        if (!adapter) {
          console.error(`跳过未知 CLI：${id}`);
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
            ? `✔ 已创建独立快捷方式：${res.path}`
            : `· 跳过 ${id}：${res.reason} (${res.path})`,
        );
      }
      return;
    }

    console.error("用法：cli-relay shortcut create [cli...] [--dir <目录>] | remove [--dir <目录>]");
    process.exitCode = 2;
    return;
  }

  if (cmd === "config") {
    const action = argv[1] ?? "show";
    if (action === "init") {
      const cfgPath = saveConfig(loadConfig());
      const customPath = getCustomAdaptersPath();
      if (!existsSync(customPath)) saveCustomAdapters([]);
      console.log(`✔ 配置已初始化：\n  ${cfgPath}\n  ${customPath}`);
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
      console.log(`已清理 ${n} 条历史接力会话记录。`);
      return;
    }
    if (action === "show") {
      const target = findSession(argv[2]);
      if (!target) {
        console.error("未找到匹配的接力会话。");
        process.exitCode = 1;
        return;
      }
      console.log(`会话 ID：${target.id}`);
      console.log(`状态：${target.status}`);
      console.log(`工作目录：${target.cwd}`);
      console.log(`创建时间：${target.createdAt}`);
      if (target.latestHandoffPath) {
        console.log(`最新交接单：${target.latestHandoffPath}`);
      }
      console.log(`接力棒次（共 ${target.steps.length} 棒）：`);
      for (const st of target.steps) {
        console.log(
          `  #${st.step} ${st.cliId} (${st.mode}) -> ${st.outcome} | 变更文件=${st.changedFilesCount}${st.exhaustionReason ? ` | ${st.exhaustionReason}` : ""}`,
        );
      }
      return;
    }
    const list = listSessions();
    if (list.length === 0) {
      console.log("暂无历史接力会话。");
      return;
    }
    for (const s of list.slice(0, 20)) {
      console.log(
        `${s.id}  [${s.status}]  棒数=${s.steps.length}  目录=${s.cwd}${s.latestHandoffPath ? `\n    交接单：${s.latestHandoffPath}` : ""}`,
      );
    }
    return;
  }

  console.error(`未知命令：${cmd}\n\n${usage()}`);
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
      `[cli-relay] 错误：${err instanceof Error ? err.message : String(err)}`,
    );
    process.exitCode = 1;
    if (process.argv.includes("--pause-on-exit") && process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        await rl.question("\n按回车键关闭窗口...");
      } finally {
        rl.close();
      }
    }
  });
}
