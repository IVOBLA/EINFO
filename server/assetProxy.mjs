// server/assetProxy.mjs
// Generischer Asset-Caching-Reverse-Proxy
//
// SICHERHEIT:
//   Nur Domains in ALLOWED_DOMAINS sind erlaubt.
//   Neue Domain hinzufügen: ALLOWED_DOMAINS-Array erweitern + Server neu starten.
//
// VERWENDUNG:
//   GET /api/assetproxy/<pfad>?target=https%3A%2F%2Fwww.example.com
//
// EINSCHRÄNKUNGEN:
//   ✅ Statische Assets (HTML, JS, CSS, Bilder, Fonts) werden gecacht
//   ✅ Offline-Betrieb mit zuletzt gecachtem Stand
//   ✅ Mehrere Domains über eine einzige Route
//   ⚠️ Dynamische API-Calls der Ziel-App funktionieren offline nicht
//   ⚠️ URL-Rewriting ist Best-Effort (keine tief verschachtelten JS-Strings)
//   ❌ Kein POST/PUT-Support (nur lesender Zugriff)

import { Router } from "express";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { loadAssetProxyConfig, getModeForHost } from "./services/assetProxyConfigStore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_BASE = path.join(__dirname, "data", "assetcache");
const FETCH_TIMEOUT_MS = 5000;
const USER_AGENT = "ESAS-AssetProxy/1.0 (BFK Feldkirchen)";
const PROXY_PREFIX = "/api/assetproxy";
const MAX_TARGET_LEN = 300;

const ALLOWED_DOMAINS = [
  "www.lagekarte.info",
  "lagekarte.info",
  "test.lagekarte.info",
  "basemap.at",
  "www.basemap.at",
];

function isAllowedTarget(targetOrigin) {
  try {
    const u = new URL(targetOrigin);
    return ALLOWED_DOMAINS.includes(u.hostname);
  } catch {
    return false;
  }
}

// Cookie, in dem sich der Proxy das zuletzt verwendete target merkt.
// Nötig für Folge-Requests ohne ?target= UND ohne verwertbaren Referer,
// z.B. Icons aus einer per JS nachgeladenen CSS-Datei (Referer = CSS-URL
// ohne target) oder per JS gesetzte <img src="../src/icons/...">.
const TARGET_COOKIE = "ap_target";

function readCookie(req, name) {
  const raw = req.headers?.cookie || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function cacheKeyFromRequest(targetOrigin, pathname) {
  const hostname = new URL(targetOrigin).hostname;

  let normalized = (!pathname || pathname === "/") ? "index.html" : pathname;
  normalized = normalized.replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) {
    normalized = normalized + "index.html";
  }

  // Query-String wird bewusst ignoriert:
  // ?v=31072025 (Version-Busting) → Inhalt identisch, würde nur
  // Duplikate im Cache erzeugen. Cache-Key = Hostname + Pfad.

  return path.join(CACHE_BASE, hostname, normalized);
}

const TEXT_TYPES = ["text/html", "application/javascript", "text/css", "application/json"];

function isTextType(contentType) {
  if (!contentType) return false;
  return TEXT_TYPES.some((t) => contentType.includes(t));
}

function rewriteBody(body, contentType, targetOrigin, basePath) {
  if (!isTextType(contentType)) return body;

  const encodedTarget = encodeURIComponent(targetOrigin);

  // --- Fix 1: Absolute URLs ---
  // Matche Origin + optionalen Pfad, erzeuge /api/assetproxy/PFAD?target=ORIGIN
  // Beide Protokoll-Varianten abdecken (https + http)
  const origins = [targetOrigin];
  if (targetOrigin.startsWith("https://")) {
    origins.push("http://" + targetOrigin.slice("https://".length));
  } else if (targetOrigin.startsWith("http://")) {
    origins.push("https://" + targetOrigin.slice("http://".length));
  }

  let result = body;
  // Fix 1 nur für HTML und CSS — in JavaScript würde die Regex-Ersetzung
  // JS-Syntax (Funktionsargumente, Template-Literals, Ausdrücke) zerstören.
  // JS-interne API-Calls zu lagekarte.info laufen weiterhin direkt.
  if (contentType.includes("text/html") || contentType.includes("text/css")) {
    for (const origin of origins) {
      const esc = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(esc + "(/[^\"'`\\s<>)]*)?", "g");
      result = result.replace(re, (_, urlPath) => {
        const proxyPath = urlPath || "/";
        return PROXY_PREFIX + proxyPath + "?target=" + encodedTarget;
      });
    }
  }

  // --- Fix 2: Root-relative URLs in HTML und CSS ---
  // Attribute: src="/  href="/  action="/  (nur wenn noch nicht umgeschrieben)
  if (contentType.includes("text/html")) {
    result = result.replace(
      /((?:src|href|action|data-src|data-href)=)(["'])\/(?!api\/assetproxy)([^"']*)\2/g,
      (_, attr, quote, p) => {
        // p kann Query-String enthalten: "foo.js?v=1" → separator korrekt wählen
        const sep = p.includes("?") ? "&" : "?";
        return `${attr}${quote}${PROXY_PREFIX}/${p}${sep}target=${encodedTarget}${quote}`;
      }
    );
  }

  // CSS: url(/path) — in HTML-internem <style> und .css-Dateien
  if (contentType.includes("text/html") || contentType.includes("text/css")) {
    result = result.replace(
      /url\((['"]?)\/(?!api\/assetproxy)([^)'"]*)(\1)\)/g,
      (_, q, p) => `url(${q}${PROXY_PREFIX}/${p}?target=${encodedTarget}${q})`
    );
  }

  // --- Fix 3: Relative Pfade (./  ../) in HTML ---
  // Benötigt basePath um ./  ../ korrekt in absolute Proxy-Pfade aufzulösen.
  // Beispiel: basePath="/de/", href="./main.js?v=1"
  //   → baseDir="/de/" → absPath="/de/main.js" → /api/assetproxy/de/main.js?v=1&target=...
  if (contentType.includes("text/html") && basePath) {
    // baseDir = Verzeichnis-Teil von basePath (immer mit trailing slash)
    const baseDir = basePath.endsWith("/")
      ? basePath
      : basePath.slice(0, basePath.lastIndexOf("/") + 1) || "/";

    // Hilfsfunktion: relativen Pfad + optionalen Query-String → Proxy-URL
    const resolveRel = (relPath) => {
      // Query-String vom Pfad trennen
      const qIdx = relPath.indexOf("?");
      const pathOnly = qIdx >= 0 ? relPath.slice(0, qIdx) : relPath;
      const queryStr = qIdx >= 0 ? relPath.slice(qIdx) : ""; // inkl. "?"

      // Relativen Pfad gegen baseDir auflösen (path.posix für URL-Pfade)
      const absPath = path.posix.normalize(baseDir + pathOnly);

      // target= anfügen: wenn bereits Query-String vorhanden → &, sonst ?
      const sep = queryStr ? "&" : "?";
      return `${PROXY_PREFIX}${absPath}${queryStr}${sep}target=${encodedTarget}`;
    };

    // Quoted: src="./..."  src="../..."  href="./..."  href="../..."
    result = result.replace(
      /((?:src|href|action|data-src|data-href)=)(["'])(\.\.?\/[^"']*)(\2)/g,
      (_, attr, quote, relPath, closeQuote) =>
        `${attr}${quote}${resolveRel(relPath)}${closeQuote}`
    );

    // Unquoted: href=../src/img/logo.png  (kein Anführungszeichen — invalides
    // aber verbreitetes HTML; Wert endet an Whitespace, > oder ")
    result = result.replace(
      /((?:src|href|action|data-src|data-href)=)(\.\.?\/[^\s>"']*)/g,
      (_, attr, relPath) =>
        `${attr}"${resolveRel(relPath)}"`
    );
  }

  return result;
}

// ESAS-Integrationsskripte in die Lagekarte-HTML einhängen (Reihenfolge = Ladereihenfolge).
//  - lagekarte-integration.js: WMS-Overlays, Einzugsgebiete, Auto-Export, Panel
//  - weather-layer.js:         Wetter-Layer (eigene Datei, hängt sich an das Panel)
// Als letzter Schritt eingefügt, damit der /esas/-Pfad nicht umgeschrieben wird.
const ESAS_SCRIPTS = ["/esas/lagekarte-marker-hover.js", "/esas/lagekarte-integration.js", "/esas/weather-layer.js", "/esas/weather-stations-layer.js" /* Wetter: Messstationen */, "/esas/pegel-layer.js" /* Pegel */, "/esas/lagekarte-start.js" /* Lagekarte: Startansicht */, "/esas/lagekarte-esas-link.js" /* Lagekarte: Verknüpfung mit dem Einsatzboard */];
function injectEsasScript(html) {
  const tags = ESAS_SCRIPTS
    .filter((src) => !html.includes(src))
    .map((src) => `<script defer src="${src}"></script>`)
    .join("");
  if (!tags) return html;
  return html.includes("</body>") ? html.replace("</body>", tags + "</body>") : html + tags;
}

export function createAssetProxyRouter() {
  const router = Router();

  // CORS
  router.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    if (req.method === "OPTIONS") return res.status(204).end();
    next();
  });

  // Diagnose: Cache-Statistik
  router.get("/stats", async (_req, res) => {
    try {
      const hosts = [];
      let totalFiles = 0;
      let totalBytes = 0;

      let topEntries;
      try { topEntries = await fs.readdir(CACHE_BASE, { withFileTypes: true }); }
      catch { topEntries = []; }

      for (const entry of topEntries) {
        if (!entry.isDirectory()) continue;
        const hostDir = path.join(CACHE_BASE, entry.name);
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
        await countDir(hostDir);

        hosts.push({ host: entry.name, files: fileCount, sizeMB: +(bytes / 1048576).toFixed(2) });
        totalFiles += fileCount;
        totalBytes += bytes;
      }

      res.json({
        ok: true,
        totalFiles,
        totalSizeMB: +(totalBytes / 1048576).toFixed(2),
        hosts,
        allowedDomains: ALLOWED_DOMAINS,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Cache löschen
  router.delete("/cache", async (req, res) => {
    try {
      const host = req.query.host;
      const target = host ? path.join(CACHE_BASE, host) : CACHE_BASE;
      await fs.rm(target, { recursive: true, force: true });
      await fs.mkdir(CACHE_BASE, { recursive: true });
      res.json({ ok: true, message: host ? `Cache für ${host} geleert` : "Gesamter Asset-Cache geleert" });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Hauptroute: Asset holen (online mit Cache, oder nur aus Cache je nach Konfiguration)
  router.get("/*", async (req, res) => {
    let targetOrigin = req.query.target;
    let targetSource = targetOrigin ? "query" : null;

    // Fallback: target aus Referer-Header extrahieren wenn nicht in Query.
    // Tritt auf bei dynamisch per JS geladenen CSS-Dateien und darin
    // referenzierten Fonts/Icons — diese haben kein ?target= in der URL.
    // Beispiel Referer:
    //   http://host/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info
    if (!targetOrigin) {
      const referer = req.headers["referer"] || req.headers["referrer"] || "";
      if (referer) {
        try {
          const refUrl = new URL(referer);
          const refTarget = refUrl.searchParams.get("target");
          if (refTarget) { targetOrigin = refTarget; targetSource = "referer"; }
        } catch {
          // ungültiger Referer — ignorieren
        }
      }
    }

    // Fallback 2: target aus Cookie (zuletzt gültiges target dieses Browsers)
    if (!targetOrigin) {
      const cookieTarget = readCookie(req, TARGET_COOKIE);
      if (cookieTarget) { targetOrigin = cookieTarget; targetSource = "cookie"; }
    }

    if (!targetOrigin || targetOrigin.length > MAX_TARGET_LEN || !isAllowedTarget(targetOrigin)) {
      console.warn(
        `[AssetProxy] 400 kein gültiges target für ${req.path} ` +
        `(referer=${req.headers["referer"] || "-"})`
      );
      return res.status(400).json({
        ok: false,
        error: "Fehlender oder nicht erlaubter target-Parameter",
        allowedDomains: ALLOWED_DOMAINS,
      });
    }

    // Gültiges target aus Query merken → Folge-Requests ohne target funktionieren.
    // Path auf den Proxy beschränkt, kein Zugriff aus JS nötig.
    if (targetSource === "query") {
      res.cookie(TARGET_COOKIE, targetOrigin, {
        path: PROXY_PREFIX,
        sameSite: "lax",
        httpOnly: true,
        maxAge: 12 * 60 * 60 * 1000, // 12 h
      });
    }

    // Query-String wird nicht an upstream weitergegeben:
    // ?v=... (Version-Busting) ist für den Server bedeutungslos.
    const upstreamUrl = targetOrigin + req.path;

    const cachePath = cacheKeyFromRequest(targetOrigin, req.path);

    // Aktuelle Proxy-Konfiguration lesen (kein Neustart nötig)
    let proxyConfig;
    try{proxyConfig=await loadAssetProxyConfig();}
    catch{return res.status(503).json({ok:false,error:"asset_proxy_config_unavailable"});}
    const upstreamHost = new URL(upstreamUrl).hostname;
    const offlineOnly = getModeForHost(proxyConfig, upstreamHost) === "offline-only";

    // 1) Online-Fetch – wird übersprungen wenn mode === "offline-only"
    if (!offlineOnly) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);

        const upstream = await fetch(upstreamUrl, {
          signal: ctrl.signal,
          headers: {
            "User-Agent": USER_AGENT,
            // Explizit unkomprimiert anfordern: verhindert dass
            // Dekompressions-Edge-Cases das URL-Rewriting brechen
            "Accept-Encoding": "identity",
          },
        });
        clearTimeout(timer);

        if (upstream.ok) {
          const contentType = upstream.headers.get("content-type") || "application/octet-stream";
          let buf = Buffer.from(await upstream.arrayBuffer());

          // Text-basierte Inhalte: URL-Rewriting
          let rewriteCount = 0;
          if (isTextType(contentType)) {
            const text = buf.toString("utf-8");
            let rewritten = rewriteBody(text, contentType, targetOrigin, req.path);
            rewriteCount = (rewritten.match(/api\/assetproxy/g) || []).length;
            if (contentType.includes("text/html")) rewritten = injectEsasScript(rewritten);
            buf = Buffer.from(rewritten, "utf-8");
          }

          console.log(
            `[AssetProxy] online  ${req.path} (${contentType.split(";")[0]}, ${buf.length}B` +
            (rewriteCount ? `, ${rewriteCount} URLs umgeschrieben` : "") + ")"
          );

          res.set("Content-Type", contentType);
          res.set("Cache-Control", "no-store");
          res.set("X-Proxy-Source", "online");
          res.send(buf);

          // Fire-and-forget: auf Disk cachen
          const dir = path.dirname(cachePath);
          fs.mkdir(dir, { recursive: true })
            .then(() => fs.writeFile(cachePath, buf))
            .catch((err) => {
              if (err.code !== "EEXIST") {
                console.error("[AssetProxy] cache write error:", err.message);
              }
            });
          return;
        }

        // HTTP-Fehler vom Upstream (z.B. 404) → Logging + Fallthrough zu Cache
        console.warn(`[AssetProxy] upstream ${upstream.status} für ${upstreamUrl}`);

      } catch (err) {
        // Netzwerk-Fehler, Timeout, DNS → Logging + Fallback auf Cache
        const reason = err.name === "AbortError" ? "timeout" : err.message;
        console.warn(`[AssetProxy] fetch error für ${upstreamUrl}: ${reason}`);
      }
    } else {
      console.log(`[AssetProxy] offline-only  ${req.path} → lese aus Cache`);
    }

    // 2) Cache-Fallback: aus Disk-Cache lesen
    try {
      const buf = await fs.readFile(cachePath);
      const ext = path.extname(cachePath).toLowerCase();
      const mimeMap = {
        ".html": "text/html", ".css": "text/css", ".js": "application/javascript",
        ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg", ".gif": "image/gif", ".svg": "image/svg+xml",
        ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
        ".ttf": "font/ttf", ".eot": "application/vnd.ms-fontobject",
        ".webp": "image/webp", ".avif": "image/avif",
      };
      const contentType = mimeMap[ext] || "application/octet-stream";
      res.set("Content-Type", contentType);
      res.set("Cache-Control", "no-store");
      res.set("X-Proxy-Source", "cache");
      // HTML aus dem Cache: ESAS-Skript beim Ausliefern einhängen (Offline-Betrieb!)
      if (contentType === "text/html") {
        res.send(injectEsasScript(buf.toString("utf-8")));
      } else {
        res.send(buf);
      }
    } catch (e) {
      if (e.code === "ENOENT") {
        const hostname = new URL(targetOrigin).hostname;
        console.warn(
          `[AssetProxy] 502 Cache-Miss ${hostname}${req.path}` +
          (offlineOnly ? " (offline-only)" : " (upstream nicht erreichbar)")
        );
        res.status(502).json({
          ok: false,
          error: offlineOnly
            ? `Kein Cache für ${hostname} vorhanden (Offline-Modus aktiv)`
            : `Upstream ${hostname} nicht erreichbar und kein Cache vorhanden`,
          host: hostname,
        });
      } else {
        res.status(500).json({ ok: false, error: e.message });
      }
    }
  });

  return router;
}
