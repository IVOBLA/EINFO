/**
 * Asset Proxy Configuration Store
 * Speichert die Asset-Proxy-Einstellungen in server/data/conf/assetproxy.json.
 * Kein Neustart nötig – Einstellungen werden bei jedem Request frisch gelesen.
 *
 * mode: "online-first"  → versucht zuerst das Internet, fällt auf Cache zurück (Standard)
 * mode: "offline-only"  → verwendet ausschließlich lokale Cache-Dateien, kein Internet-Zugriff
 */
import fs from "fs/promises";
import path from "path";

const DEFAULT_CONFIG = {
  mode: "online-first", // "online-first" | "offline-only"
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
    return { ...DEFAULT_CONFIG, ...parsed };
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

  const merged = { ...existing, ...partial };

  // Gültige Werte sicherstellen
  if (!["online-first", "offline-only"].includes(merged.mode)) {
    merged.mode = DEFAULT_CONFIG.mode;
  }

  await fs.writeFile(configFilePath, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}
