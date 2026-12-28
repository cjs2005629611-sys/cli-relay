export type RelayLocale = "zh" | "en";
export type LocalePreference = "auto" | RelayLocale;

function normalizeLocaleToken(raw: string | undefined): RelayLocale | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v === "auto" || v === "c" || v === "posix") return null;
  if (v === "zh" || v.startsWith("zh-") || v.startsWith("zh_")) return "zh";
  if (v === "en" || v.startsWith("en-") || v.startsWith("en_")) return "en";
  return "en";
}

/**
 * Resolve active UI & handoff language with zero external dependencies.
 * Priority:
 *   1. Explicit CLI flag (`--lang en|zh`)
 *   2. Environment variable `CLI_RELAY_LANG`
 *   3. Config preference (`config.language` when `"en"` or `"zh"`)
 *   4. System locale (`LC_ALL`, `LC_MESSAGES`, `LANG`, then `Intl`)
 */
export function resolveLocale(opts: {
  explicit?: string;
  configLanguage?: LocalePreference;
  env?: Record<string, string | undefined>;
} = {}): RelayLocale {
  const env = opts.env ?? process.env;
  const fromExplicit = normalizeLocaleToken(opts.explicit);
  if (fromExplicit) return fromExplicit;

  const fromEnvOverride = normalizeLocaleToken(env.CLI_RELAY_LANG);
  if (fromEnvOverride) return fromEnvOverride;

  if (opts.configLanguage === "zh" || opts.configLanguage === "en") {
    return opts.configLanguage;
  }

  const fromPosix =
    normalizeLocaleToken(env.LC_ALL) ??
    normalizeLocaleToken(env.LC_MESSAGES) ??
    normalizeLocaleToken(env.LANG);
  if (fromPosix) return fromPosix;

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale.toLowerCase().startsWith("zh")) return "zh";
  } catch {
    // ignore
  }
  return "en";
}

export function t(locale: RelayLocale, zh: string, en: string): string {
  return locale === "zh" ? zh : en;
}

/**
 * Format an ISO reset timestamp as a concise human-friendly countdown (e.g. `resets in 2h 14m` / `2小时14分后重置`).
 * Falls back cleanly to UTC timestamp when >48h away or already elapsed.
 */
export function formatResetCountdown(
  resetAtIso: string | null | undefined,
  locale: RelayLocale,
  now = Date.now(),
): string {
  if (!resetAtIso) return "";
  const ts = Date.parse(resetAtIso);
  if (!Number.isFinite(ts)) {
    return locale === "zh"
      ? ` · 重置 ${resetAtIso.replace("T", " ").slice(0, 16)}Z`
      : ` · resets ${resetAtIso.replace("T", " ").slice(0, 16)}Z`;
  }
  const diffMs = ts - now;
  if (diffMs <= 60_000) {
    return locale === "zh" ? " · 即将重置" : " · resets soon";
  }
  const totalMin = Math.round(diffMs / 60_000);
  if (totalMin <= 48 * 60) {
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    if (h > 0 && m > 0) {
      return locale === "zh"
        ? ` · ${h}小时${m}分后重置`
        : ` · resets in ${h}h ${m}m`;
    }
    if (h > 0) {
      return locale === "zh" ? ` · ${h}小时后重置` : ` · resets in ${h}h`;
    }
    return locale === "zh" ? ` · ${m}分钟后重置` : ` · resets in ${m}m`;
  }
  const shortUtc = resetAtIso.replace("T", " ").slice(0, 16) + "Z";
  return locale === "zh" ? ` · 重置 ${shortUtc}` : ` · resets ${shortUtc}`;
}
