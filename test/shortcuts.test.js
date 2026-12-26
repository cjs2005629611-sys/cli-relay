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

    // Create Antigravity shortcut too, in a Chinese working dir with spaces, and read back real .lnk metadata on Windows
    const cjkWorkDir = join(fakeDesktop, "中文 项目 目录");
    mkdirSync(cjkWorkDir, { recursive: true });
    const r2 = await createRelayShortcut({
      adapter: agy,
      cliEntryPath: cliEntry,
      targetDir: fakeDesktop,
      workingDir: cjkWorkDir,
    });
    assert.equal(r2.created, true);
    assert.ok(shortcutDisplayFileName(agy).includes(" (Relay)"));

    if (process.platform === "win32") {
      const esc = escapePowerShellSingleQuoted(r2.path);
      const inspectPs = [
        "$ProgressPreference = 'SilentlyContinue';",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;",
        "$ws = New-Object -ComObject WScript.Shell;",
        `$sc = $ws.CreateShortcut('${esc}');`,
        "@{ target=$sc.TargetPath; args=$sc.Arguments; cwd=$sc.WorkingDirectory } | ConvertTo-Json -Compress",
      ].join(" ");
      const encoded = Buffer.from(inspectPs, "utf16le").toString("base64");
      const meta = JSON.parse(
        execFileSync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
          { encoding: "utf8", windowsHide: true },
        ).trim(),
      );
      assert.equal(meta.target.toLowerCase(), process.execPath.toLowerCase());
      assert.ok(meta.args.includes("wrap agy --pause-on-exit"));
      assert.ok(meta.args.includes(cliEntry));
      assert.equal(meta.cwd, cjkWorkDir);
    }

    // Remove removes ONLY (Relay) shortcuts, NEVER originalUserShortcut!
    const removed = removeRelayShortcuts(fakeDesktop);
    assert.equal(removed.length, 2);
    assert.equal(existsSync(r1.path), false);
    assert.equal(existsSync(r2.path), false);
    assert.equal(existsSync(originalUserShortcut), true);
  } finally {
    rmSync(fakeDesktop, { recursive: true, force: true });
  }
});
