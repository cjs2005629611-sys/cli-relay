import type { AdapterDefinition } from "./types.js";

export type SupportedShell = "powershell" | "bash" | "zsh" | "fish";

export function normalizeShellName(raw: string | undefined): SupportedShell | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "pwsh" || v === "ps" || v === "ps1" || v === "powershell") return "powershell";
  if (v === "bash" || v === "sh") return "bash";
  if (v === "zsh") return "zsh";
  if (v === "fish") return "fish";
  return null;
}

function safeFnName(id: string, shadow: boolean): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, "");
  return shadow ? clean : `r-${clean}`;
}

/**
 * Generates read-only shell wrapper functions printed to stdout.
 * NEVER modifies user dotfiles automatically — users opt in explicitly via `eval` / `Invoke-Expression`.
 *
 * - Default mode (`shadow=false`): creates non-conflicting `r-<cli>` wrappers (e.g. `r-codex`, `r-claude`, `r-agy`).
 * - Shadow mode (`shadow=true`): wraps `<cli>` directly with a `CLI_RELAY_ACTIVE=1` recursion guard so typing
 *   `codex` or `claude` in a terminal automatically uses cli-relay while child processes bypass straight to native binary.
 */
export function generateShellInitScript(params: {
  shell: SupportedShell;
  adapters: Pick<AdapterDefinition, "id" | "command">[];
  shadow?: boolean;
}): string {
  const { shell, adapters, shadow = false } = params;
  const headerComment = shadow
    ? "cli-relay shadow shell wrappers (guarded by CLI_RELAY_ACTIVE=1 against recursion)"
    : "cli-relay safe prefixed shell wrappers (r-<cli>; never shadows native commands)";

  if (shell === "powershell") {
    const lines = [
      `# ${headerComment}`,
      "# Add to $PROFILE:  cli-relay shell-init powershell | Out-String | Invoke-Expression",
      "",
    ];
    for (const a of adapters) {
      const fn = safeFnName(a.id, shadow);
      if (shadow) {
        lines.push(
          `function ${fn} {`,
          `  if ($env:CLI_RELAY_ACTIVE -eq '1') {`,
          `    $native = Get-Command '${a.command}' -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1`,
          `    if ($native) { & $native.Source @args; return }`,
          `  }`,
          `  cli-relay wrap ${a.id} -- @args`,
          `}`,
        );
      } else {
        lines.push(`function ${fn} { cli-relay wrap ${a.id} -- @args }`);
      }
    }
    lines.push("");
    return lines.join("\n");
  }

  if (shell === "fish") {
    const lines = [
      `# ${headerComment}`,
      "# Add to ~/.config/fish/config.fish:  cli-relay shell-init fish | source",
      "",
    ];
    for (const a of adapters) {
      const fn = safeFnName(a.id, shadow);
      if (shadow) {
        lines.push(
          `function ${fn}`,
          `  if test "$CLI_RELAY_ACTIVE" = "1"`,
          `    command ${a.command} $argv`,
          `    return $status`,
          `  end`,
          `  cli-relay wrap ${a.id} -- $argv`,
          `end`,
        );
      } else {
        lines.push(`function ${fn}; cli-relay wrap ${a.id} -- $argv; end`);
      }
    }
    lines.push("");
    return lines.join("\n");
  }

  // bash / zsh
  const rcFile = shell === "zsh" ? "~/.zshrc" : "~/.bashrc";
  const lines = [
    `# ${headerComment}`,
    `# Add to ${rcFile}:  eval "$(cli-relay shell-init ${shell}${shadow ? " --shadow" : ""})"`,
    "",
  ];
  for (const a of adapters) {
    const fn = safeFnName(a.id, shadow);
    if (shadow) {
      lines.push(
        `${fn}() {`,
        `  if [ "\${CLI_RELAY_ACTIVE:-}" = "1" ]; then`,
        `    command ${a.command} "$@"`,
        `    return $?`,
        `  fi`,
        `  cli-relay wrap ${a.id} -- "$@"`,
        `}`,
      );
    } else {
      lines.push(`${fn}() { cli-relay wrap ${a.id} -- "$@"; }`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
