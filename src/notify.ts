import { spawn } from "node:child_process";
import { escapePowerShellSingleQuoted } from "./sanitize.js";

export interface NotifyOptions {
  title: string;
  message: string;
  desktopEnabled?: boolean;
  osc9Enabled?: boolean;
}

/**
 * Send a non-blocking alert that NEVER pauses, freezes, or kills a running CLI.
 * - Emits terminal OSC 9 notification when stdout is a TTY (supported by Windows Terminal, iTerm2, etc.).
 * - On Windows, optionally spawns a detached lightweight PowerShell balloon/toast notification.
 */
export function sendNonBlockingNotice(opts: NotifyOptions): void {
  const safeTitle = opts.title.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 100);
  const safeMessage = opts.message.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 260);

  // 1. Terminal OSC 9 notification (non-intrusive; does NOT corrupt TUI canvas!)
  if (opts.osc9Enabled !== false && process.stdout.isTTY) {
    try {
      process.stdout.write(`\x1b]9;${safeTitle}: ${safeMessage}\x07`);
    } catch {
      // ignore
    }
  }

  if (opts.desktopEnabled === false) return;

  // 2. Non-blocking OS desktop notification (fire-and-forget, never awaited)
  try {
    if (process.platform === "win32") {
      const psTitle = escapePowerShellSingleQuoted(safeTitle);
      const psMsg = escapePowerShellSingleQuoted(safeMessage);
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$n = New-Object System.Windows.Forms.NotifyIcon;",
        "$n.Icon = [System.Drawing.SystemIcons]::Information;",
        "$n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info;",
        `$n.BalloonTipTitle = '${psTitle}';`,
        `$n.BalloonTipText = '${psMsg}';`,
        "$n.Visible = $true;",
        "$n.ShowBalloonTip(5000);",
        "Start-Sleep -Seconds 6;",
        "$n.Dispose();",
      ].join(" ");
      const encoded = Buffer.from(script, "utf16le").toString("base64");
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", encoded],
        { stdio: "ignore", detached: true, windowsHide: true },
      );
      child.on("error", () => {});
      child.unref();
    } else if (process.platform === "darwin") {
      const esc = (s: string) => s.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
      const child = spawn(
        "osascript",
        ["-e", `display notification "${esc(safeMessage)}" with title "${esc(safeTitle)}"`],
        { stdio: "ignore", detached: true },
      );
      child.on("error", () => {});
      child.unref();
    } else {
      const child = spawn("notify-send", [safeTitle, safeMessage], {
        stdio: "ignore",
        detached: true,
      });
      child.on("error", () => {});
      child.unref();
    }
  } catch {
    // Notification failure must NEVER impact CLI execution
  }
}
