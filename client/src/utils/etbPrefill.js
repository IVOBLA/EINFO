// Vorbelegung für „Ins ETB übernehmen“: Angaben aus der Meldung bzw. Einsatzstelle werden in das
// ETB-Formular übernommen und können vor dem Speichern geändert werden.
const MAX_TEXT = 10000; // wie Server (einsatztagebuch.mjs)

const text = (v) => String(v ?? "").trim();
const clip = (v) => (v.length > MAX_TEXT ? v.slice(0, MAX_TEXT) : v);

/** Datum ("YYYY-MM-DD" oder "TT.MM.JJJJ") + Zeit ("HH:MM") → lokale Date oder null */
export function protocolEventTime(datum, zeit) {
  const d = text(datum), z = text(zeit);
  let y, m, day;
  let mt = d.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mt) [, y, m, day] = mt;
  else if ((mt = d.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/))) [, day, m, y] = mt;
  else return null;
  const tm = z.match(/^(\d{1,2}):(\d{2})/);
  const date = new Date(Number(y), Number(m) - 1, Number(day), tm ? Number(tm[1]) : 0, tm ? Number(tm[2]) : 0);
  if (Number.isNaN(date.getTime()) || date.getDate() !== Number(day)) return null;
  return tm ? date : null; // ohne Uhrzeit keine Ereigniszeit
}

/** Meldung (Formularstand) → ETB-Vorbelegung */
export function protocolEtbPrefill(form = {}) {
  const richtung = form?.uebermittlungsart?.richtung;
  const direction = richtung === "ein" || richtung === "aus" ? richtung : "intern";
  // „Von“ ist immer der Absender. Empfänger einer ausgehenden Meldung ist der externe Empfänger
  // (ältere Einträge: „An: …“ im Feld Von/An). „ergeht an“ ist die interne Verteilung, kein Empfänger.
  const partner = text(form?.anvon?.name);
  const legacyRecipient = form?.anvon?.richtung === "an" ? partner : "";
  const address = direction === "ein" ? partner : direction === "aus" ? (text(form?.ergehtAnText) || legacyRecipient) : "";
  const betreff = text(form?.betreff), information = text(form?.information);
  return {
    direction,
    address,
    information: clip([betreff, information].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join("\n")),
    eventTime: protocolEventTime(form?.datum, form?.zeit),
  };
}

/** Einsatzstelle (Einsatz-Info) → ETB-Vorbelegung */
export function incidentEtbPrefill(info = {}) {
  const head = [text(info?.typ || info?.type), text(info?.content)].filter(Boolean).join(" – ");
  const where = text(info?.additionalAddressInfo || info?.ort);
  return {
    direction: "intern",
    address: "",
    information: clip([head, where].filter(Boolean).join(", ")),
    notes: clip(text(info?.description)),
  };
}
