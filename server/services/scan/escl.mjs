// server/services/scan/escl.mjs
//
// Netzwerkscanner über eSCL („AirScan“, Mopria): Fähigkeiten lesen, Scanauftrag anlegen, Seiten abholen.
// Nur Node-Bordmittel (http/https). EINFO stößt den Scan an und holt die Seiten selbst ab – am Server wird
// weder Samba noch FTP noch ein Mailserver benötigt; funktioniert ohne Internet.
//   GET  <url>/eSCL/ScannerCapabilities   GET <url>/eSCL/ScannerStatus
//   POST <url>/eSCL/ScanJobs  (ScanSettings-XML) → 201 + Location
//   GET  <job>/NextDocument   → 200 Bild | 404 keine weitere Seite | 503 noch nicht bereit
import http from "node:http";
import https from "node:https";

const MAX_PAGE_BYTES = 40 * 1024 * 1024;
const MAX_XML_BYTES = 512 * 1024;
const fail = (message, status = 502, code) => Object.assign(new Error(message), { status, code });

function request(urlString, { method = "GET", headers = {}, body = null, insecureTls = false, timeoutMs = 15000, maxBytes = MAX_XML_BYTES } = {}) {
  const url = new URL(urlString);
  const lib = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(url, {
      method, headers: { ...headers, ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}) },
      // Viele Scanner liefern HTTPS nur mit selbst signiertem Zertifikat – abschaltbar im Adminpanel
      ...(url.protocol === "https:" ? { rejectUnauthorized: !insecureTls } : {}),
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on("data", (c) => {
        size += c.length;
        if (size > maxBytes) { req.destroy(fail("Antwort des Scanners zu groß", 502, "TOO_LARGE")); return; }
        chunks.push(c);
      });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(fail("Scanner antwortet nicht (Zeitüberschreitung)", 504, "TIMEOUT")));
    req.on("error", (err) => {
      if (err?.status) return reject(err);
      const certificate = /certificate|self[- ]signed|CERT_/i.test(err?.message || "") || /CERT/.test(err?.code || "");
      reject(fail(certificate
        ? "Zertifikat des Scanners wird nicht anerkannt – im Adminpanel „Zertifikat nicht prüfen“ aktivieren oder http verwenden"
        : `Scanner nicht erreichbar (${err?.code || err?.message || err})`, 502, certificate ? "TLS" : "UNREACHABLE"));
    });
    if (body) req.write(body);
    req.end();
  });
}

const tag = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1].trim() : null;
};
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`, "g"))].map((m) => m[1].trim());
const section = (xml, name) => {
  const m = new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1] : "";
};

/** ScannerCapabilities auswerten (nur was EINFO braucht) */
export function parseCapabilities(xml) {
  const source = (name) => {
    const s = section(xml, name);
    if (!s) return null;
    const res = [...new Set(tags(s, "XResolution").map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
    return {
      resolutions: res, colorModes: [...new Set(tags(s, "ColorMode"))],
      formats: [...new Set([...tags(s, "DocumentFormat"), ...tags(s, "DocumentFormatExt")])],
      maxWidth: Number(tag(s, "MaxWidth")) || null, maxHeight: Number(tag(s, "MaxHeight")) || null,
    };
  };
  return {
    model: tag(xml, "MakeAndModel") || "",
    serial: tag(xml, "SerialNumber") || "",
    version: tag(xml, "Version") || "",
    platen: source("Platen"),
    feeder: source("Adf"),
  };
}

/** Scaneinstellungen als eSCL-XML. Bereich: A4 in 1/300 Zoll, begrenzt auf das Maximum des Geräts. */
export function scanSettingsXml({ source, resolution, colorMode, maxWidth = null, maxHeight = null, format = "image/jpeg" }) {
  const width = Math.min(2480, maxWidth || 2480), height = Math.min(3508, maxHeight || 3508);
  return `<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">
  <pwg:Version>2.6</pwg:Version>
  <pwg:ScanRegions>
    <pwg:ScanRegion>
      <pwg:Height>${height}</pwg:Height>
      <pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
      <pwg:Width>${width}</pwg:Width>
      <pwg:XOffset>0</pwg:XOffset>
      <pwg:YOffset>0</pwg:YOffset>
    </pwg:ScanRegion>
  </pwg:ScanRegions>
  <pwg:InputSource>${source === "Feeder" ? "Feeder" : "Platen"}</pwg:InputSource>
  <pwg:DocumentFormat>${format}</pwg:DocumentFormat>
  <scan:DocumentFormatExt>${format}</scan:DocumentFormatExt>
  <scan:XResolution>${resolution}</scan:XResolution>
  <scan:YResolution>${resolution}</scan:YResolution>
  <scan:ColorMode>${colorMode}</scan:ColorMode>
</scan:ScanSettings>`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createEsclClient({ url, insecureTls = false, requestFn = request }) {
  if (!url) throw fail("Kein Scanner eingestellt (Adminpanel → Meldezettel-Scan)", 409, "NOT_CONFIGURED");
  const base = `${url.replace(/\/+$/, "")}/eSCL`;
  const opts = { insecureTls };

  async function capabilities() {
    const res = await requestFn(`${base}/ScannerCapabilities`, opts);
    if (res.status !== 200) throw fail(`Scanner unterstützt kein eSCL/AirScan (HTTP ${res.status})`, 502, "NO_ESCL");
    return parseCapabilities(res.body.toString("utf8"));
  }

  async function status() {
    const res = await requestFn(`${base}/ScannerStatus`, opts);
    if (res.status !== 200) throw fail(`Scannerstatus nicht lesbar (HTTP ${res.status})`, 502);
    const xml = res.body.toString("utf8");
    return { state: tag(xml, "State") || "", adfState: tag(xml, "AdfState") || "" };
  }

  /**
   * Scan durchführen. onPage(buffer, index) wird je Seite aufgerufen, sobald sie da ist.
   * @returns Anzahl der Seiten
   */
  async function scan({ source, resolution, colorMode, timeoutSeconds = 120, onPage }) {
    const caps = await capabilities();
    const src = source === "Feeder" ? caps.feeder : caps.platen;
    if (!src) throw fail(source === "Feeder" ? "Scanner hat keinen Einzug – Quelle „Glas“ wählen" : "Scanner hat kein Vorlagenglas", 409, "NO_SOURCE");
    // JPEG bevorzugt (eine Seite je Abruf); sonst PDF – ESAS wandelt PDF-Seiten selbst in Bilder um
    const format = !src.formats.length || src.formats.includes("image/jpeg") ? "image/jpeg"
      : src.formats.includes("application/pdf") ? "application/pdf" : null;
    if (!format) throw fail("Scanner liefert weder JPEG noch PDF", 409, "NO_JPEG");
    const res = src.resolutions.length && !src.resolutions.includes(resolution)
      ? src.resolutions.reduce((a, b) => (Math.abs(b - resolution) < Math.abs(a - resolution) ? b : a)) : resolution;
    const mode = src.colorModes.length && !src.colorModes.includes(colorMode) ? (src.colorModes.find((m) => /Grayscale/i.test(m)) || src.colorModes[0]) : colorMode;
    const st = await status().catch(() => null);
    if (st && st.state && !/Idle/i.test(st.state)) throw fail(`Scanner ist beschäftigt (${st.state})`, 409, "BUSY");
    if (source === "Feeder" && st?.adfState && /Empty/i.test(st.adfState)) throw fail("Kein Papier im Einzug", 409, "ADF_EMPTY");

    const job = await requestFn(`${base}/ScanJobs`, { ...opts, method: "POST", headers: { "Content-Type": "text/xml" },
      body: scanSettingsXml({ source, resolution: res, colorMode: mode, maxWidth: src.maxWidth, maxHeight: src.maxHeight, format }) });
    if (job.status !== 201 || !job.headers.location) throw fail(`Scanauftrag abgelehnt (HTTP ${job.status})`, 502, "JOB_REJECTED");
    const jobUrl = new URL(job.headers.location, `${base}/`).href.replace(/\/+$/, "");
    if (new URL(jobUrl).host !== new URL(base).host) throw fail("Scanner verweist auf fremde Adresse", 502, "FOREIGN_LOCATION");

    const deadline = Date.now() + timeoutSeconds * 1000;
    let pages = 0;
    try {
      while (Date.now() < deadline) {
        const doc = await requestFn(`${jobUrl}/NextDocument`, { ...opts, timeoutMs: Math.min(60000, Math.max(5000, deadline - Date.now())), maxBytes: MAX_PAGE_BYTES });
        if (doc.status === 200 && doc.body.length) {
          await onPage(doc.body, pages++);
          if (source !== "Feeder") break; // Glas: genau eine Seite
          continue;
        }
        if (doc.status === 404 || doc.status === 410) break; // keine weitere Seite
        if (doc.status === 503) { await wait(1000); continue; }
        throw fail(`Seite nicht abholbar (HTTP ${doc.status})`, 502, "PAGE_FAILED");
      }
    } finally {
      // Auftrag aufräumen (manche Geräte halten ihn sonst bis zur Zeitüberschreitung fest)
      requestFn(jobUrl, { ...opts, method: "DELETE", timeoutMs: 5000 }).catch(() => {});
    }
    if (!pages) throw fail(Date.now() >= deadline ? "Zeitüberschreitung beim Scannen" : "Keine Seite gescannt", 502, "NO_PAGES");
    return pages;
  }

  return Object.freeze({ capabilities, status, scan });
}
