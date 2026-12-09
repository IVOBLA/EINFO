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
export function shouldShowScanSuggestion(suggestion, matched) {
  return !suggestion?.text || !!suggestion.error || !matched;
}
