// server/tileProxy.mjs
import { Router } from "express";
import crypto from "node:crypto";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_BASE = path.join(__dirname, "data", "tilecache");
const FETCH_TIMEOUT_MS = 3000;
const USER_AGENT = "ESAS-TileProxy/1.0 (BFK Feldkirchen)";
const DEFAULT_TEMPLATE = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const MAX_URL_LEN = 500;

function templateHash(template) {
  return crypto.createHash("sha256").update(template).digest("hex").slice(0, 8);
}

function resolveTemplate(template, z, x, y, subdomains) {
  const tmsY = (1 << z) - 1 - y;
  let url = template
    .replace(/\{z\}/g, String(z))
    .replace(/\{x\}/g, String(x))
    .replace(/\{y\}/g, String(y))
    .replace(/\{-y\}/g, String(tmsY));

  if (subdomains && url.includes("{s}")) {
    const subs = subdomains.split(",").map((s) => s.trim()).filter(Boolean);
    if (subs.length > 0) {
      const idx = (x + y + z) % subs.length;  // deterministisch
      url = url.replace(/\{s\}/g, subs[idx]);
    }
  }
  return url;
}

function isAllowedUrl(template) {
  if (!template || template.length > MAX_URL_LEN) return false;
  const lower = template.toLowerCase();
  return lower.startsWith("https://") || lower.startsWith("http://");
}

export function createTileProxyRouter() {
  const router = Router();

  // CORS: externe Kartenclient (z.B. Lagekarte.info) dürfen Tiles abrufen
  router.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });

  // Hauptroute: Tile holen (online mit Cache, offline aus Cache)
  router.get("/:z/:x/:y.png", async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);

    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) ||
        z < 0 || z > 22 || x < 0 || y < 0) {
      return res.status(400).end("Invalid tile coordinates");
    }

    const template = req.query.url || DEFAULT_TEMPLATE;
    const subdomains = req.query.subdomains || "";

    if (!isAllowedUrl(template)) {
      return res.status(400).end("Invalid URL template");
    }

    const hash = templateHash(template);
    const cachePath = path.join(CACHE_BASE, hash, String(z), String(x), `${y}.png`);

    // 1) Online-Fetch versuchen
    try {
      const upstreamUrl = resolveTemplate(template, z, x, y, subdomains);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);

      const upstream = await fetch(upstreamUrl, {
        signal: ctrl.signal,
        headers: { "User-Agent": USER_AGENT },
      });
      clearTimeout(timer);

      if (upstream.ok) {
        const contentType = upstream.headers.get("content-type") || "image/png";
        const buf = Buffer.from(await upstream.arrayBuffer());

        res.set("Content-Type", contentType);
        res.set("Cache-Control", "public, max-age=86400");
        res.set("X-Tile-Source", "online");
        res.set("X-Tile-Upstream", hash);
        res.send(buf);

        // Fire-and-forget: auf Disk cachen
        const dir = path.join(CACHE_BASE, hash, String(z), String(x));
        fs.mkdir(dir, { recursive: true })
          .then(() => fs.writeFile(cachePath, buf))
          .catch((err) => {
            if (err.code !== "EEXIST") {
              console.error("[TileProxy] cache write error:", err.message);
            }
          });
        return;
      }
      // HTTP-Fehler vom Upstream (404 etc.) → Fallthrough zu Cache-Check.
    } catch (_) {
      // Netzwerk-Fehler, Timeout, DNS-Fehler → Fallback auf Cache
    }

    // 2) Offline-Fallback: aus Disk-Cache lesen
    try {
      const buf = await fs.readFile(cachePath);
      res.set("Content-Type", "image/png");
      res.set("Cache-Control", "public, max-age=86400");
      res.set("X-Tile-Source", "cache");
      res.set("X-Tile-Upstream", hash);
      res.send(buf);
    } catch (_) {
      // Kein Cache → leere Antwort
      res.status(204).end();
    }
  });

  // Diagnose: Cache-Statistik
  router.get("/stats", async (_req, res) => {
    try {
      const sources = [];
      let totalFiles = 0;
      let totalBytes = 0;

      let topEntries;
      try { topEntries = await fs.readdir(CACHE_BASE, { withFileTypes: true }); }
      catch { topEntries = []; }

      for (const entry of topEntries) {
        if (!entry.isDirectory()) continue;
        const sourceDir = path.join(CACHE_BASE, entry.name);
        let fileCount = 0;
        let bytes = 0;

        const countDir = async (dir) => {
          let items;
          try { items = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
          for (const item of items) {
            const full = path.join(dir, item.name);
            if (item.isDirectory()) await countDir(full);
            else if (item.isFile()) {
              fileCount++;
              try { const s = await fs.stat(full); bytes += s.size; } catch {}
            }
          }
        };
        await countDir(sourceDir);

        sources.push({ hash: entry.name, tiles: fileCount, sizeMB: +(bytes / 1048576).toFixed(2) });
        totalFiles += fileCount;
        totalBytes += bytes;
      }

      res.json({
        ok: true,
        totalTiles: totalFiles,
        totalSizeMB: +(totalBytes / 1048576).toFixed(2),
        sources,
        cacheDir: CACHE_BASE,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Cache komplett oder pro Source löschen
  router.delete("/cache", async (req, res) => {
    try {
      const hash = req.query.hash;  // optional: nur bestimmte Source löschen
      const target = hash ? path.join(CACHE_BASE, hash) : CACHE_BASE;
      await fs.rm(target, { recursive: true, force: true });
      await fs.mkdir(CACHE_BASE, { recursive: true });
      res.json({ ok: true, message: hash ? `Cache für ${hash} geleert` : "Gesamter Tile-Cache geleert" });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}
