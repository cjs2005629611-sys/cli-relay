import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  CustomAdaptersFileSchema,
  RelayConfigSchema,
  type AdapterDefinition,
  type RelayConfig,
} from "./types.js";

/**
 * Returns the isolated cli-relay data home (default: ~/.cli-relay).
 * Supports CLI_RELAY_HOME env override for 100% isolated testing without touching user's home!
 */
export function getRelayHome(override?: string): string {
  return override ?? process.env.CLI_RELAY_HOME ?? join(homedir(), ".cli-relay");
}

export function getConfigPath(relayHome = getRelayHome()): string {
  return join(relayHome, "config.json");
}

export function getCustomAdaptersPath(relayHome = getRelayHome()): string {
  return join(relayHome, "adapters.json");
}

export function getSessionsRoot(relayHome = getRelayHome()): string {
  return join(relayHome, "sessions");
}

export function getQuotaCachePath(relayHome = getRelayHome()): string {
  return join(relayHome, "quota-cache.json");
}

export function loadConfig(relayHome = getRelayHome()): RelayConfig {
  const path = getConfigPath(relayHome);
  if (!existsSync(path)) {
    return RelayConfigSchema.parse({});
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw Error(
      `配置文件 JSON 语法有误 (${path}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = RelayConfigSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw Error(`配置文件校验失败 (${path}): ${details}`);
  }
  return parsed.data;
}

export function saveConfig(
  cfg: RelayConfig,
  relayHome = getRelayHome(),
): string {
  const validated = RelayConfigSchema.parse(cfg);
  mkdirSync(relayHome, { recursive: true });
  const path = getConfigPath(relayHome);
  writeFileSync(path, JSON.stringify(validated, null, 2) + "\n", "utf8");
  return path;
}

export function loadCustomAdapters(
  relayHome = getRelayHome(),
): AdapterDefinition[] {
  const path = getCustomAdaptersPath(relayHome);
  if (!existsSync(path)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw Error(
      `自定义适配器文件 JSON 语法有误 (${path}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = CustomAdaptersFileSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw Error(`自定义适配器配置校验失败 (${path}): ${details}`);
  }
  return parsed.data.adapters;
}

export function saveCustomAdapters(
  adapters: AdapterDefinition[],
  relayHome = getRelayHome(),
): string {
  const validated = CustomAdaptersFileSchema.parse({ adapters });
  mkdirSync(relayHome, { recursive: true });
  const path = getCustomAdaptersPath(relayHome);
  writeFileSync(path, JSON.stringify(validated, null, 2) + "\n", "utf8");
  return path;
}
