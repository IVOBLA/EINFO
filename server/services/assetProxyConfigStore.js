/**
 * Asset Proxy Configuration Store
 * Speichert die Asset-Proxy-Einstellungen in server/data/conf/assetproxy.json.
 * Kein Neustart nötig – Einstellungen werden bei jedem Request frisch gelesen.
 *
 * mode:         globaler Default-Modus ("offline-only" | "online-first")
 * urlOverrides: pro-Hostname-Overrides, z.B. { "www.lagekarte.info": "online-first" }
 * lagekartUrl:  URL die beim Klick auf den "Lagekarte"-Button geöffnet wird
 */
import fs from "fs/promises";
import path from "path";

const DEFAULT_CONFIG = {
  mode: "offline-only",
  urlOverrides: {},
  lagekartUrl: "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info",
};

let configFilePath = "";

export function initAssetProxyConfigStore(dataDir) {
  configFilePath = path.join(dataDir, "conf", "assetproxy.json");
}

async function ensureDir() {
  await fs.mkdir(path.dirname(configFilePath), { recursive: true });
}

export async function loadAssetProxyConfig() {
  try {
    const raw = await fs.readFile(configFilePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      urlOverrides: { ...DEFAULT_CONFIG.urlOverrides, ...(parsed.urlOverrides || {}) },
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export async function saveAssetProxyConfig(partial) {
  await ensureDir();
  let existing = {};
  try {
    const raw = await fs.readFile(configFilePath, "utf8");
    existing = JSON.parse(raw);
  } catch { /* neu anlegen */ }

  const merged = {
    ...existing,
    ...partial,
    urlOverrides: { ...(existing.urlOverrides || {}), ...(partial.urlOverrides || {}) },
  };

  if (!["online-first", "offline-only"].includes(merged.mode)) {
    merged.mode = DEFAULT_CONFIG.mode;
  }

  for (const [host, val] of Object.entries(merged.urlOverrides || {})) {
    if (!["online-first", "offline-only"].includes(val)) {
      delete merged.urlOverrides[host];
    }
  }

  await fs.writeFile(configFilePath, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}

/**
 * Ermittelt den effektiven Modus für einen konkreten Upstream-Hostname.
 * urlOverrides hat Vorrang vor dem globalen mode.
 */
export function getModeForHost(config, hostname) {
  if (config?.urlOverrides?.[hostname]) {
    return config.urlOverrides[hostname];
  }
  return config?.mode ?? DEFAULT_CONFIG.mode;
}
