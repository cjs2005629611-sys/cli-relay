import { createInterface } from "node:readline/promises";
import { formatResetCountdown, t, type RelayLocale } from "./i18n.js";
import type { DetectedAdapter, QuotaReading } from "./types.js";

export type PromptReader = (question: string) => Promise<string>;

export interface SelectorPromptOptions {
  headline: string;
  subtitle?: string;
  currentCliId?: string;
  allowContinueCurrent?: boolean;
  candidates: DetectedAdapter[];
  preferredOrder: string[];
  exhaustedCliIds?: Set<string>;
  /** Optional callback for [c] Copy handoff to clipboard (CLI -> Cursor / Windsurf / Web AI!) */
  onCopyHandoff?: () => Promise<{ ok: boolean; error?: string }>;
  askLine?: PromptReader;
  writeOut?: (text: string) => void;
  locale?: RelayLocale;
}

export type SelectorChoice =
  | { kind: "continue"; cliId: string }
  | { kind: "switch"; cliId: string }
  | { kind: "quit" };

export function formatQuotaBadge(
  q: QuotaReading,
  exhausted = false,
  locale: RelayLocale = "zh",
): string {
  if (exhausted) {
    return t(locale, "本轮已耗尽/限流", "exhausted / rate-limited");
  }
  if (q.status === "known" && q.remainingPercent !== null) {
    const reset = formatResetCountdown(q.resetAt, locale);
    return locale === "zh"
      ? `剩余 ~${q.remainingPercent}%${reset}`
      : `~${q.remainingPercent}% left${reset}`;
  }
  if (q.status === "probe_error") {
    return t(locale, "余量探测失败（可手动选用）", "probe failed (manual select ok)");
  }
  return t(locale, "余量未知", "quota unknown");
}

export function sortCandidates(
  candidates: DetectedAdapter[],
  preferredOrder: string[],
  currentCliId?: string,
  exhaustedCliIds?: Set<string>,
): DetectedAdapter[] {
  const orderIndex = (id: string) => {
    const idx = preferredOrder.indexOf(id);
    return idx === -1 ? 999 : idx;
  };
  return candidates
    .filter((c) => c.installed && c.adapter.id !== currentCliId)
    .sort((a, b) => {
      const aEx = Number(exhaustedCliIds?.has(a.adapter.id) ?? false);
      const bEx = Number(exhaustedCliIds?.has(b.adapter.id) ?? false);
      if (aEx !== bEx) return aEx - bEx;
      const aPct = a.quota.status === "known" ? (a.quota.remainingPercent ?? -1) : -1;
      const bPct = b.quota.status === "known" ? (b.quota.remainingPercent ?? -1) : -1;
      // Prefer known higher quota first when both known
      if (aPct !== -1 && bPct !== -1 && aPct !== bPct) return bPct - aPct;
      if (aPct !== -1 && bPct === -1 && aPct > 10) return -1;
      if (bPct !== -1 && aPct === -1 && bPct > 10) return 1;
      return (
        orderIndex(a.adapter.id) - orderIndex(b.adapter.id) ||
        a.adapter.id.localeCompare(b.adapter.id)
      );
    });
}

async function defaultAskLine(question: string): Promise<string> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/**
 * Interactive CLI picker menu.
 * Always requires explicit human confirmation (never silently switches behind the user's back).
 * Displays all installed candidate CLIs with honest quota/status badges and handles invalid inputs cleanly.
 */
export async function promptCliSelection(
  opts: SelectorPromptOptions,
): Promise<SelectorChoice> {
  const locale: RelayLocale = opts.locale ?? "zh";
  const write = opts.writeOut ?? ((s: string) => process.stdout.write(s));
  const ask = opts.askLine ?? defaultAskLine;
  const sorted = sortCandidates(
    opts.candidates,
    opts.preferredOrder,
    opts.currentCliId,
    opts.exhaustedCliIds,
  );
  const current = opts.candidates.find((c) => c.adapter.id === opts.currentCliId);

  const lines: string[] = [
    "",
    "================================================================",
    `  ${opts.headline}`,
    ...(opts.subtitle ? [`  ${opts.subtitle}`] : []),
    "----------------------------------------------------------------",
  ];

  if (opts.allowContinueCurrent && current) {
    lines.push(
      `  [0] ${t(locale, "继续使用", "Keep using")} ${current.adapter.id.padEnd(10)} (${current.adapter.displayName} · ${formatQuotaBadge(current.quota, false, locale)})`,
    );
  }

  if (sorted.length === 0) {
    lines.push(
      t(
        locale,
        "  （未检测到其他已安装的候选 CLI，可在 ~/.cli-relay/adapters.json 添加自定义 CLI）",
        "  (No other installed candidate CLIs detected — add custom CLIs in ~/.cli-relay/adapters.json)",
      ),
    );
  } else {
    sorted.forEach((cand, idx) => {
      const exhausted = opts.exhaustedCliIds?.has(cand.adapter.id) ?? false;
      lines.push(
        `  [${idx + 1}] ${t(locale, "切换到", "Switch to")} ${cand.adapter.id.padEnd(10)} (${cand.adapter.displayName} · ${formatQuotaBadge(cand.quota, exhausted, locale)})`,
      );
    });
  }

  if (opts.onCopyHandoff) {
    lines.push(
      t(
        locale,
        "  [c] 复制完整交接单到剪贴板（可直接粘贴到 Cursor / Windsurf / 网页版 AI）",
        "  [c] Copy full handoff bundle to clipboard (paste into Cursor / Windsurf / Web AI)",
      ),
    );
  }
  lines.push(
    t(
      locale,
      "  [q] 暂不切换并退出（完整现场已保存，稍后可 cli-relay resume 续接）",
      "  [q] Save & exit (full context preserved — run `cli-relay resume` anytime)",
    ),
  );
  lines.push("================================================================");
  write(lines.join("\n") + "\n");

  let invalidTries = 0;
  while (invalidTries < 5) {
    const raw = (
      await ask(
        t(
          locale,
          "请输入编号或 CLI 名称后回车：",
          "Enter number, CLI id, c, or q: ",
        ),
      )
    ).trim();
    const lower = raw.toLowerCase();
    if (opts.onCopyHandoff && (lower === "c" || lower === "copy")) {
      const copied = await opts.onCopyHandoff();
      if (copied.ok) {
        write(
          t(
            locale,
            "✔ 已将完整交接单复制到系统剪贴板！可直接粘贴到 Cursor / Windsurf / 网页版 AI，或继续在下方选 CLI / 按 q 退出。\n",
            "✔ Full handoff bundle copied to clipboard! Paste into Cursor / Windsurf / Web AI, or pick a CLI / press q.\n",
          ),
        );
      } else {
        write(
          t(
            locale,
            `⚠ 复制到剪贴板失败（${copied.error ?? "未知原因"}），你仍可直接打开上面的交接单文件。\n`,
            `⚠ Clipboard copy failed (${copied.error ?? "unknown error"}); you can still open the handoff file above directly.\n`,
          ),
        );
      }
      continue;
    }
    if (lower === "q" || lower === "quit" || lower === "exit" || lower === "n") {
      return { kind: "quit" };
    }
    if (opts.allowContinueCurrent && current && (lower === "0" || lower === current.adapter.id.toLowerCase())) {
      return { kind: "continue", cliId: current.adapter.id };
    }
    if (/^\d+$/.test(lower)) {
      const idx = Number(lower) - 1;
      if (idx >= 0 && idx < sorted.length) {
        return { kind: "switch", cliId: sorted[idx].adapter.id };
      }
    }
    const byName = sorted.find((c) => c.adapter.id.toLowerCase() === lower);
    if (byName) {
      return { kind: "switch", cliId: byName.adapter.id };
    }
    invalidTries++;
    write(
      t(
        locale,
        "输入无效，请直接输入上面方括号中的数字、CLI 名称、c 或 q。\n",
        "Invalid choice. Enter a bracketed number, CLI id, c, or q.\n",
      ),
    );
  }
  return { kind: "quit" };
}
