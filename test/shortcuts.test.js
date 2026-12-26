import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { getAdapterById } from "../dist/adapters.js";
import { escapePowerShellSingleQuoted } from "../dist/sanitize.js";
import {
  createRelayShortcut,
  removeRelayShortcuts,
  shortcutDisplayFileName,
} from "../dist/shortcuts.js";

test("无损快捷方式：仅创建带 (Relay) 后缀的独立快捷方式，绝不触碰或删除原版文件", async () => {
  const fakeDesktop = mkdtempSync(join(tmpdir(), "relay-desktop-test-"));
  try {
    // Pretend user already has an original shortcut on Desktop
    const originalUserShortcut = join(fakeDesktop, "Codex CLI.lnk");
    writeFileSync(originalUserShortcut, "ORIGINAL_SHORTCUT_CONTENT", "utf8");

    const codex = getAdapterById("codex");
    const agy = getAdapterById("agy");
    const cliEntry = resolve("dist/cli.js");

    const r1 = await createRelayShortcut({
      adapter: codex,
      cliEntryPath: cliEntry,
      targetDir: fakeDesktop,
      workingDir: fakeDesktop,
    });
    assert.equal(r1.created, true);
    assert.ok(r1.path.includes(" (Relay)"));
    assert.equal(existsSync(r1.path), true);

    // Second creation without --force safely skips
    const r1Dup = await createRelayShortcut({
      adapter: codex,
      cliEntryPath: cliEntry,
      targetDir: fakeDesktop,
      workingDir: fakeDesktop,
    });
    assert.equal(r1Dup.created, false);

    // Create Antigravity shortcut too, in a directory with spaces & CJK chars, and inspect real .lnk metadata on Windows
    const spaceWorkDir = join(fakeDesktop, "My Relay Project");
    mkdirSync(spaceWorkDir, { recursive: true });
    const r2 = await createRelayShortcut({
      adapter: agy,
      cliEntryPath: cliEntry,
      targetDir: fakeDesktop,
      workingDir: spaceWorkDir,
    });
    assert.equal(r2.created, true);
    assert.ok(shortcutDisplayFileName(agy).includes(" (Relay)"));

    const cjkWorkDir = join(fakeDesktop, "中文 项目 目录");
    mkdirSync(cjkWorkDir, { recursive: true });
    const r3 = await createRelayShortcut({
      adapter: getAdapterById("claude"),
      cliEntryPath: cliEntry,
      targetDir: fakeDesktop,
      workingDir: cjkWorkDir,
    });
    assert.equal(r3.created, true);

    if (process.platform === "win32") {
      const readLnk = (lnkPath) => {
        const esc = escapePowerShellSingleQuoted(lnkPath);
        const inspectPs = [
          "$ProgressPreference = 'SilentlyContinue';",
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;",
          "$ws = New-Object -ComObject WScript.Shell;",
          `$sc = $ws.CreateShortcut('${esc}');`,
          "@{ target=$sc.TargetPath; args=$sc.Arguments; cwd=$sc.WorkingDirectory } | ConvertTo-Json -Compress",
        ].join(" ");
        const encoded = Buffer.from(inspectPs, "utf16le").toString("base64");
        return JSON.parse(
          execFileSync(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
            { encoding: "utf8", windowsHide: true },
          ).trim(),
        );
      };

      const meta = readLnk(r2.path);
      assert.equal(meta.target.toLowerCase(), process.execPath.toLowerCase());
      assert.ok(meta.args.includes("wrap agy --pause-on-exit"));
      assert.ok(meta.args.includes(cliEntry));
      assert.equal(meta.cwd, spaceWorkDir);

      // Non-ASCII working dir is safely carried via ASCII --cwd-b64 even on non-CJK Windows codepages
      const metaCjk = readLnk(r3.path);
      const b64Match = metaCjk.args.match(/--cwd-b64\s+([A-Za-z0-9+/=]+)/);
      assert.ok(b64Match);
      assert.equal(Buffer.from(b64Match[1], "base64").toString("utf8"), cjkWorkDir);
    }

    // Remove removes ONLY (Relay) shortcuts, NEVER originalUserShortcut!
    const removed = removeRelayShortcuts(fakeDesktop);
    assert.equal(removed.length, 3);
    assert.equal(existsSync(r1.path), false);
    assert.equal(existsSync(r2.path), false);
    assert.equal(existsSync(r3.path), false);
    assert.equal(existsSync(originalUserShortcut), true);
  } finally {
    rmSync(fakeDesktop, { recursive: true, force: true });
  }
});
