// Gemeinsame Wortvergleiche für Ortsnamen, Fachbegriffe und Einsatzdaten.

/** Bearbeitungsabstand mit Vertauschung benachbarter Buchstaben (Optimal String Alignment). */
export function editDistance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
  }
  return rows[a.length][b.length];
}

/** Grober Wortstamm für den Vergleich gebeugter Formen: „auftrage“ → „auftrag“, „arbeitet“ → „arbeit“. */
export function stem(word) {
  let result = word;
  for (let i = 0; i < 2; i++) {
    const next = result.replace(/(?:ungen|ung|ern|en|er|em|es|et|e|n|s|t)$/, "");
    if (next.length < 4 || next === result) break;
    result = next;
  }
  return result;
}
