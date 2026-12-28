import { spawn } from "node:child_process";

export interface ClipboardResult {
  ok: boolean;
  error?: string;
}

function pipeToCommand(
  command: string,
  args: string[],
  text: string,
  timeoutMs = 5000,
): Promise<ClipboardResult> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: ClipboardResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    let child;
    try {
      child = spawn(command, args, {
        stdio: ["pipe", "ignore", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      done({ ok: false, error: err instanceof Error ? err.message : String(err) });
      return;
    }
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      done({ ok: false, error: "clipboard_timeout" });
    }, timeoutMs);
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < 4096) stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      done({ ok: false, error: err.message });
    });
    child.on("close", (code) => {
      if (code === 0) done({ ok: true });
      else done({ ok: false, error: stderr.trim() || `exit ${code}` });
    });
    try {
      child.stdin?.end(text, "utf8");
    } catch (err) {
      done({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });
}

/**
 * Zero-dependency cross-platform UTF-8 clipboard writer.
 * Uses UTF-8 stdin into PowerShell `Set-Clipboard` on Windows (preserves CJK cleanly on any locale),
 * `pbcopy` on macOS, and `wl-copy` / `xclip` / `xsel` fallback chain on Linux.
 */
export async function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
): Promise<ClipboardResult> {
  if (platform === "win32") {
    const ps =
      "$ProgressPreference='SilentlyContinue';" +
      "[Console]::InputEncoding=[System.Text.Encoding]::UTF8;" +
      "$t=[Console]::In.ReadToEnd();" +
      "Set-Clipboard -Value $t";
    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    return pipeToCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      encoded,
    ], text);
  }
  if (platform === "darwin") {
    return pipeToCommand("pbcopy", [], text);
  }
  // Linux: try Wayland wl-copy -> xclip -> xsel cleanly
  for (const [cmd, args] of [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]],
  ] as const) {
    const res = await pipeToCommand(cmd, [...args], text);
    if (res.ok) return res;
  }
  return { ok: false, error: "未找到系统剪贴板命令（wl-copy / xclip / xsel）" };
}
