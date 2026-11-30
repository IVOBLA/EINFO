// server/utils/whisperText.js
//
// Bereinigt Whisper-Ergebnisse. Bei Stille, Rauschen oder sehr leisem Signal "halluziniert" Whisper
// typische Floskeln aus seinen Trainingsdaten (Untertitel von Videos): "Danke.", "[MUSIK]",
// "Untertitel im Auftrag des ZDF", "Vielen Dank fürs Zuschauen" … Diese Texte dürfen nicht im
// Protokoll landen. Reine Funktion ohne I/O.

// Geräusch-/Musik-Markierungen: [MUSIK], (Musik), *Applaus*, ♪ … ♪
const NOISE_MARKS = /\[[^\]]{0,40}\]|\([^)]{0,40}\)|\*[^*]{0,40}\*|[♪♫]+/g;

// Ganze Sätze, die Whisper bei Stille erfindet – werden überall entfernt
const HALLUCINATION_SENTENCES = [
  /[^.!?]*amara\.org[^\s.!?]*[.!?]?/gi,   // vor den Untertitel-Mustern (Punkt in "Amara.org")
  /untertitel(?:ung)?(?: im auftrag)? (?:des|der|von) [^.!?]*[.!?]?/gi,
  /untertitel von [^.!?]*[.!?]?/gi,
  /copyright [^.!?]*[.!?]?/gi,
  /(?:vielen )?dank (?:fürs|für's|für das) zu(?:schauen|sehen|hören)[.!?]?/gi,
  /bis zum nächsten mal[.!?]?/gi,
];

// Ergebnisse, die ALLEIN (ohne weiteren Text) als Halluzination gelten
const ALONE = new Set([
  "danke", "danke schön", "dankeschön", "vielen dank", "tschüss", "tschüs", "ciao",
  "musik", "applaus", "lachen", "stille", "hm", "hmm", "äh", "ähm",
]);

export function cleanWhisperText(raw) {
  let t = String(raw ?? "").replace(NOISE_MARKS, " ");
  for (const re of HALLUCINATION_SENTENCES) t = t.replace(re, " ");
  t = t.replace(/\s+/g, " ").trim();
  const bare = t.toLowerCase().replace(/[.,!?…\s]+/g, " ").trim();
  if (!bare || ALONE.has(bare)) return "";
  // nur wiederholte Floskel ("Danke. Danke. Danke.")
  const words = bare.split(" ");
  if (words.length > 1 && words.every((w) => ALONE.has(w))) return "";
  return t;
}
