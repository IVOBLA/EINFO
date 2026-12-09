// server/utils/scanForm.mjs
//
// Gemeinsame Festlegungen für einscannbare Meldezettel (Druck + Erkennung):
//   - vier Passmarken: dicke Winkel (L, 10 mm Schenkel, 2 mm stark) auf den Ecken des Formularrahmens – kein
//     Platzverlust; Bezugspunkt ist die äußere Spitze des Winkels
//   - QR-Code nur auf gedruckten Meldungen (rechts in der Bestätigungszeile, neben der Ecke rechts unten):
//     "MZ2/E/<nr>/<BLATTID>" (kompakt, siehe encodeScanPayload).
//     Das Leerformular hat keinen QR-Code; ein Blatt mit Passmarken ohne QR-Code ist ein Leerformular
//     (Lage wird über den Titel bestimmt). Ältere Inhalte ("EINFO-MZ1|…") werden weiterhin gelesen.
//   - Feldpositionen werden beim Druck aus dem HTML gemessen (CSS-Pixel relativ zum Blatt) und je Blatt-ID gespeichert
// Der Druck der Passmarken ist optional (Adminpanel → Meldezettel-Scan → Druck).
import crypto from "node:crypto";

export const SCAN_FORM_PREFIX = "EINFO-MZ1"; // ältere Ausdrucke
export const SCAN_FORM_PREFIX_V2 = "MZ2";
// v2: Winkel auf den Rahmenecken statt Quadrate (Layouts v1 passen nicht mehr → neu drucken)
// v3: QR-Code rechts unten (Bestätigungszeile) statt links im Kopfbereich
export const SCAN_LAYOUT_VERSION = 3;
// Größen in mm (Druck). Die Erkennung arbeitet mit den gemessenen CSS-Pixeln, nicht mit diesen Werten.
// Passmarke: Schenkellänge und Stärke des Winkels
export const SCAN_MARK_MM = 10;
export const SCAN_MARK_THICK_MM = 2;
export const SCAN_QR_MM = 9;
// Layout des Leerformulars (ohne QR-Code) wird unter dieser festen Blatt-ID gespeichert
export const BLANK_SHEET_ID = "leerformular";
// Höhe einer A4-Seite abzüglich der Druckränder (6 mm oben/unten) in CSS-Pixeln (96 dpi)
export const PRINTABLE_PAGE_HEIGHT_PX = ((297 - 12) / 25.4) * 96;

const SHEET_ID = /^[a-z0-9]{12}$/;

export function newSheetId() {
  return crypto.randomBytes(9).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "0").slice(0, 12);
}

export function isSheetId(value) {
  return typeof value === "string" && SHEET_ID.test(value);
}

/**
 * QR-Inhalt eines Blatts: "MZ2/E/<nr>/<BLATTID>" – nur Großbuchstaben, Ziffern und „/“, damit der QR-Code im
 * kompakten Alphanumerik-Modus mit 21×21 Modulen auskommt (9-mm-Code bleibt auch bei 200 dpi lesbar).
 * Ältere Ausdrucke ("EINFO-MZ1|E|<nr>|<blattId>", "EINFO-MZ1|B||<blattId>") werden weiterhin gelesen.
 */
export function encodeScanPayload({ kind, nr = null, sheetId }) {
  if (!isSheetId(sheetId)) throw new Error("Ungültige Blatt-ID");
  if (kind === "blank") return `${SCAN_FORM_PREFIX_V2}/B//${sheetId.toUpperCase()}`;
  if (kind === "entry" && Number.isSafeInteger(nr) && nr > 0) return `${SCAN_FORM_PREFIX_V2}/E/${nr}/${sheetId.toUpperCase()}`;
  throw new Error("Ungültiger Blatttyp");
}

/** QR-Inhalt lesen; null = kein EINFO-Meldezettel */
export function parseScanPayload(text) {
  if (typeof text !== "string") return null;
  const raw = text.trim();
  const v2 = raw.startsWith(`${SCAN_FORM_PREFIX_V2}/`);
  const parts = raw.split(v2 ? "/" : "|");
  if (parts.length !== 4 || parts[0] !== (v2 ? SCAN_FORM_PREFIX_V2 : SCAN_FORM_PREFIX)) return null;
  const sheetId = v2 ? parts[3].toLowerCase() : parts[3];
  if (!isSheetId(sheetId)) return null;
  if (parts[1] === "B" && parts[2] === "") return { kind: "blank", nr: null, sheetId };
  const nr = Number(parts[2]);
  if (parts[1] === "E" && /^\d{1,9}$/.test(parts[2]) && Number.isSafeInteger(nr) && nr > 0) return { kind: "entry", nr, sheetId };
  return null;
}

// Felder, die beim Einlesen ausgewertet werden. "box" = Ankreuzfeld, "text" = Handschrift (Ausschnitt).
export const SCAN_FIELDS = Object.freeze({
  datum: { type: "text", label: "Datum" },
  zeit: { type: "text", label: "Uhrzeit" },
  nr: { type: "text", label: "Protokoll-Nr" },
  zu: { type: "text", label: "ZU" },
  "typ.Information": { type: "box", label: "Typ: Information" },
  "typ.Auftrag": { type: "box", label: "Typ: Auftrag" },
  "typ.Lagemeldung": { type: "box", label: "Typ: Lagemeldung" },
  anvon: { type: "text", label: "Von" },
  kanal: { type: "text", label: "Kanal" },
  "richtung.ein": { type: "box", label: "Eingang" },
  "richtung.aus": { type: "box", label: "Ausgang" },
  information: { type: "text", label: "Information/Auftrag" },
  rueckmeldung1: { type: "text", label: "Rückmeldung 1" },
  ergehtAnText: { type: "text", label: "Externer Empfänger" },
  ...Object.fromEntries(["EL", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6"].map((k) => [`ergehtAn.${k}`, { type: "box", label: `ergeht an: ${k}` }])),
  ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [
    [`m${i}.massnahme`, { type: "text", label: `Maßnahme ${i + 1}` }],
    [`m${i}.verantwortlich`, { type: "text", label: `Verantwortlich ${i + 1}` }],
    [`m${i}.done`, { type: "box", label: `Erledigt ${i + 1}` }],
  ])),
});

/**
 * Läuft im Browser (Puppeteer, page.evaluate): misst je Blatt Passmarken, QR-Code und Felder relativ zum Blatt.
 * Wird als Funktion übergeben – keine Abhängigkeiten auf Variablen außerhalb.
 */
export function measureScanSheetsInBrowser() {
  const rect = (el, origin) => {
    const r = el.getBoundingClientRect();
    return [r.left - origin.left, r.top - origin.top, r.width, r.height].map((v) => Math.round(v * 100) / 100);
  };
  return [...document.querySelectorAll(".scan-page")].map((page) => {
    const origin = page.getBoundingClientRect();
    const marks = {};
    for (const el of page.querySelectorAll("[data-scan-mark]")) {
      const [x, y, w, h] = rect(el, origin);
      // äußere Spitze des Winkels = die Ecke des Markenrechtecks, die zur Blattecke zeigt
      const key = el.dataset.scanMark;
      const px = key.endsWith("r") ? x + w : x, py = key.startsWith("b") ? y + h : y;
      marks[key] = [Math.round(px * 100) / 100, Math.round(py * 100) / 100];
    }
    const fields = {};
    for (const el of page.querySelectorAll("[data-scan]")) {
      const field = fields[el.dataset.scan] = { rect: rect(el, origin), empty: el.dataset.scanEmpty === "1", checked: el.dataset.scanChecked === "1" };
      if (el.dataset.scan === "information" && !field.empty) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()];
        if (lines.length) field.printedTextBottom = Math.round((Math.max(...lines.map(r => r.bottom)) - origin.top) * 100) / 100;
      }
    }
    const qrEl = page.querySelector("[data-scan-qr]");
    const titleEl = page.querySelector("[data-scan-title]");
    return {
      sheetId: page.dataset.sheetId || "",
      width: Math.round(origin.width * 100) / 100,
      height: Math.round(origin.height * 100) / 100,
      marks,
      qr: qrEl ? rect(qrEl, origin) : null,
      hasQr: qrEl?.dataset.scanQr === "1",
      title: titleEl ? rect(titleEl, origin) : null,
      fields,
    };
  });
}
