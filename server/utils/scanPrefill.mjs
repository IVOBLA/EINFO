// server/utils/scanPrefill.mjs
//
// Aus dem Erkennungsergebnis einer Seite den Vorschlag für das Protokollformular ableiten (ohne KI):
//   Fall A (Leerformular): Typ, Richtung, „ergeht an“, „erledigt“ aus den Ankreuzfeldern; beschriebene Textfelder
//                          werden als Handschrift-Ausschnitte neben dem Formular angezeigt.
//   Fall B (gedruckte Meldung): nur Ergänzungen – neu angekreuzte Felder und Handschrift in Feldern, die beim
//                          Druck leer waren, sowie Handschrift unter dem Meldungstext. Vorhandene Inhalte werden nie überschrieben.
const TYPES = ["Information", "Auftrag", "Lagemeldung"];
const ROLES = ["EL", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6"];
// Textfelder in Formularreihenfolge (Anzeige der Ausschnitte)
export const TEXT_FIELD_ORDER = ["datum", "zeit", "nr", "zu", "anvon", "kanal", "information", "informationAddition", "rueckmeldung1", "ergehtAnText",
  ...[0, 1, 2, 3, 4].flatMap((i) => [`m${i}.massnahme`, `m${i}.verantwortlich`])];
// In Fall B ergänzbar (alles andere ist nach dem Druck Kerninhalt der Meldung)
const ENTRY_ADDABLE = new Set(["anvon", "kanal", "informationAddition", "rueckmeldung1", "ergehtAnText", ...[0, 1, 2, 3, 4].flatMap((i) => [`m${i}.massnahme`, `m${i}.verantwortlich`])]);

const checked = (fields, key) => !!fields[key]?.checked;
const newlyChecked = (fields, key) => !!fields[key]?.checked && !fields[key]?.printedChecked;

/**
 * @param recognition Ergebnis von recognizeScan (payload + fields)
 * @param entry       aktuelle Meldung (Fall B) oder null
 * @returns {prefill, handwritten:[feld], warnings:[text]}
 */
export function buildScanPrefill(recognition, entry = null) {
  const { payload, fields } = recognition;
  const warnings = [];
  if (payload.kind === "blank") {
    const types = TYPES.filter((t) => checked(fields, `typ.${t}`));
    if (types.length > 1) warnings.push(`Mehrere Typen angekreuzt (${types.join(", ")}) – Typ bitte wählen.`);
    if (!types.length) warnings.push("Kein Typ angekreuzt – Typ bitte wählen.");
    const ein = checked(fields, "richtung.ein"), aus = checked(fields, "richtung.aus");
    if (ein && aus) warnings.push("Eingang und Ausgang angekreuzt – Richtung bitte wählen.");
    if (!ein && !aus) warnings.push("Keine Richtung angekreuzt – Richtung bitte wählen.");
    const handwritten = TEXT_FIELD_ORDER.filter((k) => fields[k]?.ink);
    return {
      prefill: {
        kind: "blank",
        infoTyp: types.length === 1 ? types[0] : "",
        richtung: ein !== aus ? (ein ? "ein" : "aus") : "",
        ergehtAn: ROLES.filter((r) => checked(fields, `ergehtAn.${r}`)),
        doneRows: [0, 1, 2, 3, 4].filter((i) => checked(fields, `m${i}.done`)),
      },
      handwritten,
      warnings,
    };
  }

  // Fall B
  const current = entry || {};
  const currentRoles = new Set(Array.isArray(current.ergehtAn) ? current.ergehtAn : []);
  const ergehtAnAdd = ROLES.filter((r) => newlyChecked(fields, `ergehtAn.${r}`) && !currentRoles.has(r));
  const doneRows = [0, 1, 2, 3, 4].filter((i) => newlyChecked(fields, `m${i}.done`) && !current.massnahmen?.[i]?.done);
  const handwritten = TEXT_FIELD_ORDER.filter((k) => ENTRY_ADDABLE.has(k) && fields[k]?.empty && fields[k]?.ink &&
    (k !== "kanal" || !String(current.uebermittlungsart?.kanalNr ?? "").trim()) &&
    (k !== "anvon" || !String(current.anvon ?? "").trim()));
  // Inzwischen am Bildschirm befüllt? Dann nur als Hinweis anzeigen
  const valueOf = (key) => {
    const m = /^m(\d)\.(massnahme|verantwortlich)$/.exec(key);
    if (m) return current.massnahmen?.[Number(m[1])]?.[m[2]];
    return current[key];
  };
  for (const key of handwritten) {
    if (String(valueOf(key) ?? "").trim()) warnings.push(`${fields[key].label}: in der Meldung inzwischen bereits ausgefüllt – Handschrift nur zum Vergleich.`);
  }
  if (handwritten.includes("informationAddition")) warnings.push("Information/Auftrag: Ergänzung bitte prüfen und bei Bedarf im Feld Information/Auftrag ergänzen. Der vorhandene Meldungstext bleibt erhalten.");
  if (recognition.layout?.legacyInformationSingleBlock === false)
    warnings.push("Älterer Ausdruck: Drucktext und Ergänzungen im Feld Information/Auftrag sind nicht sicher trennbar – bitte die ganze Seite prüfen.");
  const ignored = ["datum", "zeit", "anvon", "kanal", "information"].filter((k) => fields[k]?.empty && fields[k]?.ink && !handwritten.includes(k) && !(k === "information" && handwritten.includes("informationAddition")));
  if (ignored.length) warnings.push(`Handschrift in ${ignored.map((k) => fields[k].label).join(", ")} wird bei gedruckten Meldungen nicht übernommen.`);
  if (TYPES.some((t) => newlyChecked(fields, `typ.${t}`)) || ["richtung.ein", "richtung.aus"].some((k) => newlyChecked(fields, k)))
    warnings.push("Typ/Richtung wurden auf dem Ausdruck geändert – das wird nicht übernommen.");
  if (Number.isSafeInteger(current.revision) && Number.isSafeInteger(recognition.layout?.revision) && current.revision !== recognition.layout.revision)
    warnings.push("Die Meldung wurde nach dem Druck geändert – Ergänzungen bitte prüfen.");
  if (!ergehtAnAdd.length && !doneRows.length && !handwritten.length) warnings.push("Keine handschriftlichen Ergänzungen erkannt.");
  return { prefill: { kind: "entry", nr: payload.nr, ergehtAnAdd, doneRows }, handwritten, warnings };
}
