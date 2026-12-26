import { createHash } from "node:crypto";
import { basename } from "node:path";

/**
 * Strip ANSI / VT100 / xterm escape sequences cleanly:
 * - OSC (Operating System Command, e.g., window title `ESC ] ... BEL` or `ST`)
 * - DCS / PM / APC strings (`ESC P/X/^/_ ... ST`)
 * - CSI sequences (`ESC [ ... finalByte`)
 * - 2-byte ESC sequences (`ESC ( B`, `ESC =`, etc.)
 */
const ANSI_OSC = /\x1b\][^\x07\x1b]{0,4096}(?:\x07|\x1b\\)/g;
const ANSI_DCS = /\x1b[PX^_][\s\S]{0,4096}?\x1b\\/g;
const ANSI_CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const ANSI_ESC = /\x1b[@-Z\\-_]|\x1b[()][0-9A-Za-z]/g;

export function stripAnsi(raw: string): string {
  const withoutEsc = raw
    .replace(ANSI_OSC, "")
    .replace(ANSI_DCS, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_ESC, "");
  // Normalize CRLF -> LF, then resolve in-line carriage-return progress overwrites cleanly
  const normalized = withoutEsc.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n").map((line) => {
    if (!line.includes("\r")) return line;
    const parts = line.split("\r");
    // Keep the final non-empty segment on progress-bar lines
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i].length > 0) return parts[i];
    }
    return "";
  });
  return lines
    .join("\n")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

const SECRET_REPLACEMENTS: Array<[RegExp, string]> = [
  [
    /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]{1,16384}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g,
    "[REDACTED_PRIVATE_KEY]",
  ],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [REDACTED_TOKEN]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]"],
  [/\bsk-[A-Za-z0-9_-]{12,}/g, "[REDACTED_API_KEY]"],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_GOOGLE_KEY]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{12,}/g, "[REDACTED_SLACK_TOKEN]"],
  [
    /\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret|password|passwd|cookie)\s*[:=]\s*["']?)([^\s"'`,;}{)]{6,})/gi,
    "$1[REDACTED]",
  ],
  [/(\b[a-zA-Z][a-zA-Z0-9+.-]{1,15}:\/\/[^:\s/@]{1,128}:)([^@\s/]{1,256})(@)/g, "$1[REDACTED]$3"],
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function cleanTranscript(raw: string, redact = true): string {
  const stripped = stripAnsi(raw);
  const collapsed = stripped.replace(/\n{4,}/g, "\n\n\n");
  return redact ? redactSecrets(collapsed) : collapsed;
}

export function projectSlug(cwd: string): string {
  const base = basename(cwd.replace(/\\/g, "/"))
    .replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, "_")
    .slice(0, 32) || "workspace";
  const hash = createHash("sha256").update(cwd).digest("hex").slice(0, 8);
  return `${base}-${hash}`;
}

export function escapePowerShellSingleQuoted(str: string): string {
  return str.replaceAll("'", "''");
}
