// server/utils/protocolSheetHtml.mjs
// HTML eines Protokoll-/Meldungsblatts (Druck als PDF über Puppeteer). Gemeinsame Quelle für den Druck
// (printRoutes.js) und das Einlesen gescannter Meldezettel (Feldpositionen werden aus diesem HTML gemessen).
import { directCommunicationText } from "./directCommunication.mjs";
import { discardText } from "./protocolDiscard.mjs";

const CONFIRM_ROLE_INFO = {
  LTSTB: { label: "LtStb", description: "Leiter Stab" },
  LTSTBSTV: { label: "LtStbStv", description: "Stellv. Leiter Stab" },
  S3: { label: "S3", description: null }
};

const INTERNAL_RECIPIENT_IDS = new Set(["EL", "LTSTB", "LTSTBSTV", "S1", "S2", "S3", "S4", "S5", "S6"]);

function canonicalRoleId(raw) {
  return String(raw ?? "").trim().toUpperCase();
}

function confirmRoleDisplay(raw) {
  const role = canonicalRoleId(raw);
  const info = CONFIRM_ROLE_INFO[role];
  if (!info) return role || "LtStb (Leiter Stab)";
  return info.description ? `${info.label} (${info.description})` : info.label;
}

function formatConfirmTimestamp(value) {
  if (value === null || value === undefined) return "";
  if (Number.isFinite(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    const d = new Date(numeric);
    if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  }
  const d = new Date(value);
  if (!Number.isNaN(d.valueOf())) return d.toLocaleString("de-DE");
  return "";
}


// ---------- Helpers ----------
function esc(s) {
  return String(s ?? "").
  replace(/&/g, "&amp;").replace(/</g, "&lt;").
  replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function yes(b) {return b ? "☑" : "☐";}
const fmt = (s) => String(s ?? "");
const sanitizeZu = (value) => typeof value === "string" ? value.trim() : "";
const sanitizeRecipient = (value) => typeof value === "string" ? value.trim() : "";
const parseAnvon = (raw) => {
  const s = String(raw || "").trim();
  if (/^an\s*:/i.test(s)) return { dir: "an", name: s.replace(/^an\s*:/i, "").trim() };
  if (/^von\s*:/i.test(s)) return { dir: "von", name: s.replace(/^von\s*:/i, "").trim() };
  return { dir: "", name: s };
};

// Ankreuzfeld: ohne Scan wie bisher als Zeichen (☐/☑), mit Scan als gezeichnetes Kästchen mit fester Größe,
// damit die Erkennung das Innere zuverlässig vermessen kann.
function box(checked, key, scan) {
  if (scan) return `<span class="sbox${checked ? " sbox--on" : ""}" data-scan="${esc(key)}" data-scan-checked="${checked ? 1 : 0}"></span>`;
  return `<span data-scan="${esc(key)}" data-scan-checked="${checked ? 1 : 0}">${yes(checked)}</span>`;
}
const fieldAttrs = (key, value) => `data-scan="${esc(key)}" data-scan-empty="${String(value ?? "").trim() ? 0 : 1}"`;

/**
 * @param scan  null = normaler Druck. {sheetId, qrSvg} = mit Passmarken (Meldezettel-Scan); qrSvg nur bei gedruckten
 *              Meldungen – das Leerformular hat keinen QR-Code. Die Marken sind Winkel auf den Rahmenecken, der
 *              QR-Code liegt rechts in der Bestätigungszeile (Zeile dafür ca. 1,5 mm höher).
 */
export function sheetHtml(item, recipient, nr, scan = null) {
  const u = item?.uebermittlungsart || {};
  const { dir } = parseAnvon(item?.anvon || "");
  const mass = Array.isArray(item?.massnahmen) ? item.massnahmen : [];
  const ergehtSet = new Set(Array.isArray(item?.ergehtAn) ? item.ergehtAn : []);
  const EA = ["EL", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6"];
  const isBlank = nr === "blank";
  const displayNr = !nr || isBlank ? "" : nr;
  const displayZu = nr === "blank" ? "" : sanitizeZu(item?.zu);
  const recipientLabel = sanitizeRecipient(recipient);
  const normalizedRecipient = canonicalRoleId(recipientLabel);
  const extraRecipient = sanitizeRecipient(item?.ergehtAnText);
  const displayOtherRecipient = extraRecipient || (
  !normalizedRecipient || !INTERNAL_RECIPIENT_IDS.has(normalizedRecipient) ? recipientLabel : "");
  const confirm = item?.otherRecipientConfirmation && typeof item.otherRecipientConfirmation === "object" ?
  item.otherRecipientConfirmation :
  null;
  const msManualConfirm = item?.msManualLtStbConfirmation && typeof item.msManualLtStbConfirmation === "object" ?
  item.msManualLtStbConfirmation :
  null;
  const confirmActive = !!confirm?.confirmed;
  const msManualActive = !confirmActive && !!msManualConfirm?.confirmed;
  const directText = !confirmActive && !msManualActive ? directCommunicationText(item?.directCommunication) : "";
  let confirmText = "";
  if (confirmActive) {
    // LtStb/primary confirmation
    const roleId = canonicalRoleId(confirm?.byRole);
    const roleInfo = CONFIRM_ROLE_INFO[roleId];
    const roleText = roleInfo?.description || roleInfo?.label || confirmRoleDisplay(confirm?.byRole);
    const name = fmt(confirm?.by).trim();
    let line = name;
    if (roleText) {
      line = line ? `${line} (${roleText})` : roleText;
    }
    const time = formatConfirmTimestamp(confirm?.at);
    confirmText = line ? `Bestätigt durch: ${line}` : "Bestätigt";
    if (time) {
      confirmText = `${confirmText} – ${time}`;
    }
  } else if (msManualActive) {
    // MS manual confirmation: "Der Benutzer <Name> bestätigt, dass der LtStb manuell abgezeichnet hat!"
    const name = fmt(msManualConfirm?.by).trim() || "Unbekannt";
    const time = formatConfirmTimestamp(msManualConfirm?.at);
    confirmText = `Der Benutzer ${name} bestätigt, dass der LtStb manuell abgezeichnet hat!`;
    if (time) {
      confirmText = `${confirmText} – ${time}`;
    }
  } else if (directText) {
    // E-Mail direkt aus dem Postfach einer Stabsstelle: "Durch S2 direkt kommuniziert 30.11.2026 13:05"
    confirmText = directText;
  }
  // Verworfene Meldung: roter Vermerk quer über dem Blatt und in der Bestätigungszeile (ersetzt die Bestätigung)
  const discarded = discardText(item?.discarded);
  if (discarded) confirmText = discarded.length > 240 ? `${discarded.slice(0, 239)}…` : discarded; // Blatt bleibt einseitig
  const discardedStamp = discarded ? `<div class="discarded-stamp">VERWORFEN</div>` : "";
  // Noch nicht bestätigt (auch Leerformular): nur Beschriftung und Linie zum händischen Abzeichnen –
  // kein vorgedruckter Name/keine Rolle
  const confirmHtml = confirmText ?
  `<div class="ea-confirm${confirmActive || discarded ? " ea-confirm--active" : ""}"><span class="ea-confirm-text">${esc(confirmText)}</span></div>` :
  `<div class="ea-confirm"><span class="ea-confirm-text">Bestätigt durch: <span class="ea-sign"></span></span></div>`;
  // Mit Passmarken: QR-Code (nur gedruckte Meldungen) rechts in der Bestätigungszeile, neben dem Winkel rechts unten
  const confirmSection = scan
    ? `<div class="cell scan-confirm">${confirmHtml}<span class="scan-qr" data-scan-qr="${scan.qrSvg ? 1 : 0}">${scan.qrSvg || ""}</span></div>`
    : `<div class="cell">${confirmHtml}</div>`;

  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"/>
<title>Protokoll ${nr}</title>
<style>
  @page { size: A4; margin: 6mm; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; margin:0; padding:0; font-size:12px; }
  .sheet { border: 2px solid #111; border-radius: 10px; padding: 6px; }
  .header { display:grid; grid-template-columns: 9fr 3fr; }
  .title { font-weight: 800; font-size: 20px; letter-spacing:.4px; padding:8px; }
  .nrbox { border-left: 2px solid #111; display:flex; flex-direction:column; }
  .nrbox .section { border-bottom: 2px solid #111; }
  .nrbox .section:last-child { border-bottom:none; }
  .nrbox .lbl { font-size: 11px; color:#555; border-bottom:2px solid #111; padding:4px 8px; }
  .nrbox .val { font-size: 22px; text-align:center; padding:8px 8px; font-weight:800; min-height: 26px; }
  .nrbox .val-zu { font-size: 20px; }

  /* Grids */
  .row3 { display: grid; grid-template-columns: 6fr 4fr 3fr; column-gap: 6px; }
  .row  { display: grid; grid-template-columns: 1fr 1fr; column-gap: 6px; }

  .cell  { border-top: 2px solid #111; padding: 4px 5px; }
  .label { font-size: 11px; color: #555; margin-bottom: 3px; }
  .input { border:1px solid #999; border-radius:5px; padding:5px 7px; min-height: 26px; }

  .mh160 { min-height: 200px; }
  .info-field { min-height: 100mm; }
  .mh100 { min-height: 36px; }

  .tgrid { display:grid; grid-template-columns: 6fr 5fr 1fr; }
  .tgrid .cell { padding:4px 6px; font-size:12px; line-height:1.3; }
  .thead { background:#f1f5f9; font-weight:600; }
  .thead .cell { font-size:11px; text-transform:uppercase; letter-spacing:.4px; }
  .chk   { text-align:center; display:flex; align-items:center; justify-content:center; }
  .typ-list { display:flex; flex-direction:column; gap:4px; font-size:11px; line-height:1.2; }
  .typ-item { display:flex; align-items:center; gap:6px; }
  .typ-box { font-size:13px; }

  .pb    { page-break-after: always; }

  .vstack { display:flex; flex-direction:column; gap:6px; }

  /* Von + Priorität */
  .prio-badge { display:inline-block; background:#fff3cd; border:1px solid #e67e22;
                color:#c0392b; font-weight:700; font-size:10px; padding:1px 6px;
                border-radius:4px; letter-spacing:.3px; }

  .pre { white-space: pre-wrap; overflow-wrap: anywhere; }

  .ea-row   { display:grid; grid-template-columns: 1fr 260px; column-gap: 6px; align-items:center; }
  .ea-left  { display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size: 11px; }
  .ea-left span { display:inline-flex; align-items:center; gap:4px; }
  .ea-right { display:flex; align-items:center; gap:4px; font-size:11px; }
  .ea-input { min-width: 180px; width:100%; }
  .ea-confirm { margin-top:8px; font-size:12px; color:#4b5563; font-weight:600; }
  .ea-confirm-text { display:block; }
  .ea-sign { display:inline-block; width:70mm; height:1em; vertical-align:baseline; border-bottom:1px solid #6b7280; }
  .ea-confirm--active { color:#dc2626; }
  .discarded-page { position:relative; }
  .discarded-stamp { position:absolute; left:0; right:0; top:95mm; text-align:center; transform:rotate(-18deg); z-index:5;
                     color:#dc2626; opacity:.45; font-size:74px; font-weight:900; letter-spacing:8px; }

  /* Meldezettel-Scan: Passmarken = dicke Winkel (L) auf den vier Ecken des Formularrahmens – sie liegen auf dem
     Rahmen und kosten keinen Platz. Gemessen wird die äußere Spitze jedes Winkels. QR-Code (nur Meldungen, 9 mm)
     rechts in der Bestätigungszeile neben dem Winkel rechts unten. */
  .scan-page .sheet { position:relative; border-radius:0; }
  .scan-head { position:relative; }
  .scan-mark { position:absolute; display:block; width:10mm; height:10mm; box-sizing:border-box; border:0 solid #000; }
  .scan-mark--tl { left:-2px; top:-2px; border-top-width:2mm; border-left-width:2mm; }
  .scan-mark--tr { right:-2px; top:-2px; border-top-width:2mm; border-right-width:2mm; }
  .scan-mark--bl { left:-2px; bottom:-2px; border-bottom-width:2mm; border-left-width:2mm; }
  .scan-mark--br { right:-2px; bottom:-2px; border-bottom-width:2mm; border-right-width:2mm; }
  .scan-confirm { position:relative; display:flex; align-items:center; min-height:10mm;
                  padding-top:2px !important; padding-bottom:2px !important; padding-right:calc(10mm + 3mm) !important; }
  .scan-confirm .ea-confirm { margin-top:0; }
  .scan-qr { position:absolute; right:1.5mm; top:50%; transform:translateY(-50%); width:10mm; height:10mm; display:block; }
  .scan-qr svg { width:10mm; height:10mm; display:block; }
  .sbox { display:inline-block; width:3.6mm; height:3.6mm; border:0.35mm solid #111; box-sizing:border-box;
          vertical-align:-0.7mm; position:relative; background:#fff; }
  .sbox--on::after { content:"✕"; position:absolute; inset:0; font-size:3mm; line-height:3mm; text-align:center; font-weight:700; }
</style></head><body>
${scan ? `<div class="scan-page" data-sheet-id="${esc(scan.sheetId)}">` : ""}
${discardedStamp ? `<div class="discarded-page">${discardedStamp}` : ""}
<div class="sheet">
  <div class="header">
    ${scan ? `<div class="scan-head">
      <div class="title"><span data-scan-title="1">MELDUNG/INFORMATION</span></div>
    </div>` : `<div class="title">MELDUNG/INFORMATION</div>`}
    <div class="nrbox">
      <div class="section">
        <div class="lbl">PROTOKOLL-NR</div>
        <div class="val" ${fieldAttrs("nr", displayNr)}>${esc(displayNr || "")}</div>
      </div>
      <div class="section">
        <div class="lbl">ZU</div>
        <div class="val val-zu" ${fieldAttrs("zu", displayZu)}>${esc(displayZu || "")}</div>
      </div>
    </div>
  </div>

  <!-- Obere Zeile: Datum | Uhrzeit | Typ -->
  <div class="row3 cell">
    <div>
      <div class="label">Datum</div>
      <div class="input" ${fieldAttrs("datum", item?.datum)}>${esc(fmt(item?.datum))}</div>
    </div>
    <div>
      <div class="label">Uhrzeit</div>
      <div class="input" ${fieldAttrs("zeit", item?.zeit)}>${esc(fmt(item?.zeit))}</div>
    </div>
    <div>
      <div class="label">Typ</div>
      <div class="typ-list">
        <span class="typ-item"><span class="typ-box">${box((item?.infoTyp || "Information") === "Information", "typ.Information", scan)}</span> Information</span>
        <span class="typ-item"><span class="typ-box">${box((item?.infoTyp || "Information") === "Auftrag", "typ.Auftrag", scan)}</span> Auftrag</span>
        <span class="typ-item"><span class="typ-box">${box((item?.infoTyp || "Information") === "Lagemeldung", "typ.Lagemeldung", scan)}</span> Lagemeldung</span>
      </div>
    </div>
  </div>

  <!-- Zweite Zeile: Von | Kanal | Richtung (Typ steht oben drüber) -->
  <div class="row3 cell">
    <div>
      <div class="label">Von${item?.prioritaet ? ' &nbsp;<span class="prio-badge">PRIORITÄT</span>' : ''}</div>
      <div class="input" ${fieldAttrs("anvon", (item?.anvon || "").replace(/^(an|von)\s*:/i, ""))}>
        ${esc((item?.anvon || "").replace(/^(an|von)\s*:/i, "").trim())}
      </div>
    </div>

    <div>
      <div class="label">Kanal</div>
      <div class="input" ${fieldAttrs("kanal", u?.kanalNr)}>${esc(fmt(u?.kanalNr))}</div>
    </div>

    <div>
      <div class="label">Richtung</div>
      <div class="vstack">
        <div>${box(!!u?.ein, "richtung.ein", scan)} Eingang</div>
        <div>${box(!!u?.aus, "richtung.aus", scan)} Ausgang</div>
      </div>
    </div>
  </div>

  <div class="cell">
    <div class="label">Information/Auftrag</div>
    <div class="input mh160 info-field pre" ${fieldAttrs("information", item?.information)}>${esc(fmt(item?.information))}</div>
  </div>

  <!-- Rückmeldung wieder untereinander (volle Breite) -->
  <div class="cell">
    <div class="label">Rückmeldung 1</div>
    <div class="input mh100 pre" ${fieldAttrs("rueckmeldung1", item?.rueckmeldung1)}>${esc(fmt(item?.rueckmeldung1))}</div>
  </div>

  <div class="cell">
    <div class="label">ergeht an:</div>
    <div class="ea-row">
      <div class="ea-left">
        ${EA.map((k) => `<span>${box(ergehtSet.has(k), `ergehtAn.${k}`, scan)} ${k}</span>`).join("")}
      </div>
      <div class="ea-right">
        <span style="color:#555">Externer Empf.:</span>
        <span class="input ea-input" ${fieldAttrs("ergehtAnText", displayOtherRecipient)}>${esc(displayOtherRecipient)}</span>
      </div>
    </div>
  </div>

  <div class="cell">
    <div class="tgrid thead">
      <div class="cell" style="border-top:none">Maßnahme</div>
      <div class="cell" style="border-top:none">Verantwortlich</div>
      <div class="cell chk" style="border-top:none">Erledigt</div>
    </div>
    ${Array.from({ length: 5 }).map((_, i) => {
    const m = mass[i] || {};
    return `<div class="tgrid">
        <div class="cell" ${fieldAttrs(`m${i}.massnahme`, m.massnahme)}>${esc(fmt(m.massnahme))}</div>
        <div class="cell" ${fieldAttrs(`m${i}.verantwortlich`, m.verantwortlich)}>${esc(fmt(m.verantwortlich))}</div>
        <div class="cell chk">${box(!!m.done, `m${i}.done`, scan)}</div>
      </div>`;
  }).join("")}
  </div>
  ${confirmSection}
  ${scan ? ["tl", "tr", "bl", "br"].map((k) => `<span class="scan-mark scan-mark--${k}" data-scan-mark="${k}"></span>`).join("") : ""}
</div>
${discardedStamp ? "</div>" : ""}
${scan ? `</div>` : ""}
</body></html>`;
}
