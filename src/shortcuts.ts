import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { escapePowerShellSingleQuoted } from "./sanitize.js";
import type { AdapterDefinition } from "./types.js";

const execFileAsync = promisify(execFile);

export const SHORTCUT_SUFFIX = " (Relay)";

export function getDefaultDesktopDir(): string {
  return join(homedir(), "Desktop");
}

export function shortcutDisplayFileName(
  adapter: Pick<AdapterDefinition, "id" | "displayName">,
  platform: NodeJS.Platform = process.platform,
): string {
  const cleanName = adapter.displayName
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/\s*\([^)]*\)\s*/g, "")
    .trim();
  const base = `${cleanName || adapter.id}${SHORTCUT_SUFFIX}`;
  if (platform === "win32") return `${base}.lnk`;
  if (platform === "darwin") return `${base}.command`;
  return `${base}.desktop`;
}

export interface CreateShortcutOptions {
  adapter: AdapterDefinition;
  cliEntryPath: string;
  targetDir?: string;
  workingDir?: string;
  overwriteRelayOnly?: boolean;
}

export interface ShortcutResult {
  cliId: string;
  path: string;
  created: boolean;
  reason?: string;
}

/**
 * Safely creates a NEW `<Name> (Relay)` shortcut without EVER modifying or overwriting
 * the user's original CLI shortcuts, Windows Registry, or installed binaries.
 */
export async function createRelayShortcut(
  opts: CreateShortcutOptions,
): Promise<ShortcutResult> {
  const targetDir = resolve(opts.targetDir ?? getDefaultDesktopDir());
  mkdirSync(targetDir, { recursive: true });
  const fileName = shortcutDisplayFileName(opts.adapter);
  const fullPath = join(targetDir, fileName);

  // Double safety guard: filename MUST carry our explicit "(Relay)" suffix!
  if (!fileName.includes(SHORTCUT_SUFFIX)) {
    throw Error("safety_guard_missing_relay_suffix");
  }

  if (existsSync(fullPath) && !opts.overwriteRelayOnly) {
    return {
      cliId: opts.adapter.id,
      path: fullPath,
      created: false,
      reason: "快捷方式已存在（传 --force 可刷新此 Relay 快捷方式）",
    };
  }

  const workDir = resolve(opts.workingDir ?? homedir());
  const cliJs = resolve(opts.cliEntryPath);

  if (process.platform === "win32") {
    const lnkEsc = escapePowerShellSingleQuoted(fullPath);
    const nodeEsc = escapePowerShellSingleQuoted(process.execPath);
    const nonAsciiCwdFlag = /[^\x00-\x7f]/.test(workDir)
      ? ` --cwd-b64 ${Buffer.from(workDir, "utf8").toString("base64")}`
      : "";
    const argsStr = `"${cliJs}" wrap ${opts.adapter.id} --pause-on-exit${nonAsciiCwdFlag}`;
    const argsEsc = escapePowerShellSingleQuoted(argsStr);
    const cwdEsc = escapePowerShellSingleQuoted(workDir);
    const descEsc = escapePowerShellSingleQuoted(
      `CLI-Relay 透明接力启动 ${opts.adapter.displayName}（不影响原版快捷方式）`,
    );

    const ps = [
      "$ProgressPreference = 'SilentlyContinue';",
      "$ws = New-Object -ComObject WScript.Shell;",
      `$sc = $ws.CreateShortcut('${lnkEsc}');`,
      `$sc.TargetPath = '${nodeEsc}';`,
      `$sc.Arguments = '${argsEsc}';`,
      `$sc.WorkingDirectory = '${cwdEsc}';`,
      `$sc.Description = '${descEsc}';`,
      "$sc.Save();",
    ].join(" ");

    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { windowsHide: true },
    );
    return { cliId: opts.adapter.id, path: fullPath, created: true };
  }

  if (process.platform === "darwin") {
    const script = [
      "#!/bin/sh",
      `cd "${workDir.replaceAll('"', '\\"')}" || exit 1`,
      `exec "${process.execPath.replaceAll('"', '\\"')}" "${cliJs.replaceAll('"', '\\"')}" wrap ${opts.adapter.id}`,
      "",
    ].join("\n");
    writeFileSync(fullPath, script, "utf8");
    chmodSync(fullPath, 0o755);
    return { cliId: opts.adapter.id, path: fullPath, created: true };
  }

  const desktopEntry = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${opts.adapter.displayName}${SHORTCUT_SUFFIX}`,
    `Exec="${process.execPath}" "${cliJs}" wrap ${opts.adapter.id}`,
    `Path=${workDir}`,
    "Terminal=true",
    "Categories=Development;Utility;",
    "",
  ].join("\n");
  writeFileSync(fullPath, desktopEntry, "utf8");
  chmodSync(fullPath, 0o755);
  return { cliId: opts.adapter.id, path: fullPath, created: true };
}

/**
 * Safely removes ONLY files matching our explicit ` (Relay)` suffix in targetDir.
 * Never deletes any user shortcut!
 */
export function removeRelayShortcuts(
  targetDir = getDefaultDesktopDir(),
): string[] {
  const dir = resolve(targetDir);
  if (!existsSync(dir)) return [];
  const removed: string[] = [];
  for (const name of readdirSync(dir)) {
    if (
      name.includes(SHORTCUT_SUFFIX) &&
      (name.endsWith(".lnk") ||
        name.endsWith(".command") ||
        name.endsWith(".desktop"))
    ) {
      const full = join(dir, name);
      unlinkSync(full);
      removed.push(full);
    }
  }
  return removed;
}
