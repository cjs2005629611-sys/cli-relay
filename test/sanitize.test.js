import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanTranscript,
  escapePowerShellSingleQuoted,
  projectSlug,
  redactSecrets,
  stripAnsi,
} from "../dist/sanitize.js";

test("stripAnsi 完整剥离 CSI、OSC 窗口标题、DCS 序列并保留进度行最终文本", () => {
  const raw =
    "\x1b]0;Codex CLI\x07\x1b[32m✔ 完成\x1b[0m\r\n" +
    "Loading 10%\rLoading 50%\rLoading 100%\r\n" +
    "\x1bP1$r0m\x1b\\普通中文行";
  const cleaned = stripAnsi(raw);
  assert.equal(cleaned, "✔ 完成\nLoading 100%\n普通中文行");
});

test("redactSecrets 脱敏各类常见凭据且不破坏正常代码与中文文本", () => {
  const input = [
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456",
    "OPENAI_API_KEY=sk-proj1234567890abcdef",
    "GOOGLE_KEY=AIzaSyDummyKey12345678901234567890",
    "GH_TOKEN=ghp_1234567890abcdefghij1234567890abcd",
    "GH_PAT=github_pat_11ABCDEF0123456789_abcdefghijklmnop",
    "AWS_KEY=AKIAIOSFODNN7EXAMPLE",
    "JWT=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    "SLACK=xoxb-123456789012-abcdefghij",
    "password: supersecretvalue",
    "proxy=http://alice:mysecretpass@127.0.0.1:7890",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIE...\n-----END RSA PRIVATE KEY-----",
    "正常中文日志：已完成 3 个文件修改，耗时 12 秒。",
  ].join("\n");

  const redacted = redactSecrets(input);
  assert.ok(!redacted.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!redacted.includes("sk-proj1234567890abcdef"));
  assert.ok(!redacted.includes("AIzaSyDummyKey"));
  assert.ok(!redacted.includes("ghp_1234567890"));
  assert.ok(!redacted.includes("github_pat_11ABCDEF"));
  assert.ok(!redacted.includes("AKIAIOSFODNN7EXAMPLE"));
  assert.ok(!redacted.includes("dozjgNryP4J3jVmNHl0w5N"));
  assert.ok(!redacted.includes("xoxb-123456789012"));
  assert.ok(!redacted.includes("supersecretvalue"));
  assert.ok(!redacted.includes("mysecretpass"));
  assert.ok(!redacted.includes("MIIE"));
  assert.ok(redacted.includes("正常中文日志：已完成 3 个文件修改，耗时 12 秒。"));
});

test("cleanTranscript 与工具函数处理中文路径和 PowerShell 引号安全转义", () => {
  const out = cleanTranscript("\x1b[31mBearer secret123456789\x1b[0m\n\n\n\n\n\n尾部");
  assert.ok(out.includes("Bearer [REDACTED_TOKEN]"));
  assert.ok(!out.includes("\n\n\n\n"));

  const slug = projectSlug("C:\\Users\\Alice\\我的项目");
  assert.match(slug, /^我的项目-[0-9a-f]{8}$/);
  assert.equal(escapePowerShellSingleQuoted("it's a 'test'"), "it''s a ''test''");
});

test("抗 ReDoS 性能回归：1MB 连续单行压缩代码/Base64 脱敏清洗须在 300ms 内线性完成", () => {
  const t0 = Date.now();
  const huge = "A".repeat(1_000_000) + " http://user:pass123@example.com/path";
  const res = cleanTranscript(huge, true);
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 300, `cleanTranscript took ${elapsed}ms (expected < 300ms)`);
  assert.ok(!res.includes("pass123"));
  assert.ok(res.includes("http://user:[REDACTED]@example.com/path"));
});
