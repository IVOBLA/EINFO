// Vergleich nur für Scan-Vorschläge, nicht für gespeicherte Originaltexte.
const comparable = value => String(value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("de-AT");

export function sameScanValue(current, suggestion) {
  return !!comparable(suggestion) && comparable(current) === comparable(suggestion);
}

// Beim erneuten Scan ist der vorhandene Text bereits auf dem Papier.
// Entferne ausschließlich eindeutig übereinstimmenden Drucktext am Beginn,
// auch wenn der Scan-Ausschnitt nur die letzten Druckzeilen enthält.
export function newScanInformation(existing, suggestion) {
  const prior = String(existing ?? "").trim();
  let text = String(suggestion ?? "").trim();
  if (!prior || !text) return text;
  if (sameScanValue(prior, text)) return "";
  // OCR kann Zeilenumbrüche im Drucktext anders setzen. Ganze Wörter
  // vergleichen, aber die Schreibweise und Zeilenumbrüche der Ergänzung behalten.
  const oldWords = comparable(prior).split(" ");
  const tokens = [...text.matchAll(/\S+/g)];
  if (tokens.length > oldWords.length &&
      oldWords.every((word,i)=>word===comparable(tokens[i][0]))) {
    const last=tokens[oldWords.length-1];
    return text.slice(last.index+last[0].length).trim();
  }
  const oldLines = prior.split(/\r?\n/).map(comparable).filter(Boolean);
  const lines = text.split(/\r?\n/);
  const normalized = lines.map(comparable);
  let overlap = 0;
  for (let start=0; start<oldLines.length; start++) {
    let count=0;
    while (start+count<oldLines.length && count<normalized.length && oldLines[start+count]===normalized[count]) count++;
    overlap=Math.max(overlap,count);
  }
  return lines.slice(overlap).join("\n").trim();
}

export function appendScanInformation(existing, addition) {
  const prior = String(existing ?? "");
  const extra = newScanInformation(prior, addition);
  return extra ? (prior ? prior+"\n"+extra : extra) : prior;
}

// Unleserliche bzw. noch nicht ausgewertete Ausschnitte dürfen nicht verschwinden.
export function shouldShowScanSuggestion(suggestion, matched, accepted = false) {
  return !accepted && (!suggestion?.text || !!suggestion.error || !matched);
}

// Auch ältere Scan-Eingänge können noch eine Protokollnummer enthalten.
// Sie ist nie ein übernehmbarer Feldvorschlag.
export function scanSuggestionKeys(item) {
  return (item?.handwritten || []).filter(key => key !== "nr" && item.fields?.[key]?.crop);
}

// Ankreuzfelder einmalig in den geladenen Entwurf übernehmen, ohne den
// vorherigen Zustand zu mutieren. Bereits gesetzte Empfänger bleiben erhalten.
export function applyScanCheckboxes(form, prefill) {
  const next = structuredClone(form);
  if (prefill.kind === "blank") {
    if (prefill.infoTyp) next.infoTyp = prefill.infoTyp;
    if (prefill.richtung) next.uebermittlungsart = {...next.uebermittlungsart, richtung:prefill.richtung};
    if (prefill.ergehtAn?.length) next.ergehtAn = [...prefill.ergehtAn];
  } else {
    next.ergehtAn = [...new Set([...(next.ergehtAn || []), ...(prefill.ergehtAnAdd || [])])];
  }
  for (const i of prefill.doneRows || []) {
    if (next.massnahmen?.[i]) next.massnahmen[i] = {...next.massnahmen[i],done:true};
  }
  return next;
}

// Der Hinweis muss den tatsächlichen Formularzustand abbilden, nicht einen
// zwischenzeitlich ausgeführten oder von einer späteren Hydrierung verlorenen Updater.
export function scanCheckboxSummary(form,prefill) {
  if (!prefill) return [];
  const labels=[];
  if (prefill.kind==="blank") {
    if (prefill.infoTyp && form.infoTyp===prefill.infoTyp) labels.push("Typ "+prefill.infoTyp);
    if (prefill.richtung && form.uebermittlungsart?.richtung===prefill.richtung)
      labels.push(prefill.richtung==="ein"?"Eingang":"Ausgang");
  }
  const roles=(prefill.kind==="blank"?prefill.ergehtAn:prefill.ergehtAnAdd || []) || [];
  const checked=roles.filter(r=>form.ergehtAn?.includes(r));
  if (checked.length) labels.push((prefill.kind==="blank"?"ergeht an ":"ergeht an + ")+checked.join(", "));
  const done=(prefill.doneRows||[]).filter(i=>form.massnahmen?.[i]?.done);
  if (done.length) labels.push("erledigt: Zeile "+done.map(i=>i+1).join(", "));
  return labels;
}

// Eine gesperrte Meldung darf im Originalfeld nur unterhalb des
// unveränderten bisherigen Textes bearbeitet werden.
export function editScanInformation(existing, proposed) {
  const prior = String(existing ?? "");
  const value = String(proposed ?? "").replace(/\r\n?/g, "\n");
  if (!prior) return value;
  const normalized = prior.replace(/\r\n?/g, "\n");
  if (!value.startsWith(normalized)) return null;
  const suffix = value.slice(normalized.length);
  return prior + (suffix && !suffix.startsWith("\n") ? "\n" : "") + suffix;
}

export function canEditScannedField(key, {item, scanId, applied, serverItem, canModify}) {
  if (!canModify || !applied || !item || item.kind !== "entry" ||
      !scanId || item.id !== scanId || !serverItem ||
      Number(item.nr) !== Number(serverItem.nr) ||
      (item.entryId && String(item.entryId) !== String(serverItem.id))) return false;
  const field = item.fields?.[key];
  if (!item.handwritten?.includes(key) || field?.empty !== true || field.ink !== true || !field.crop) return false;
  if (key === "informationAddition") return true;
  if (key === "anvon") return !String(serverItem.anvon ?? "").trim();
  if (key === "kanal") return !String(serverItem.uebermittlungsart?.kanalNr ?? "").trim();
  return false;
}
