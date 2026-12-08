// server/utils/whisperText.js
//
// Bereinigt Whisper-Ergebnisse. Bei Stille, Rauschen oder sehr leisem Signal "halluziniert" Whisper
// typische Floskeln aus seinen Trainingsdaten (Untertitel von Videos): "Danke.", "[MUSIK]",
// "Untertitel im Auftrag des ZDF", "Vielen Dank fürs Zuschauen" … Diese Texte dürfen nicht im
// Protokoll landen. Reine Funktion ohne I/O.

// Geräusch-/Musik-Markierungen: [MUSIK], (Musik), *Applaus*, [BLANK_AUDIO], ♪ … ♪
// NUR bekannte Markierungen – echter Inhalt in Klammern ("Patient (45, bewusstlos)") bleibt erhalten.
const MARKER_WORDS = "musik|music|applaus|applause|lachen|gelächter|laughter|stille|silence|blank_audio|"
  + "geräusche?|hintergrundgeräusche?|rauschen|noise|sound|unverständlich|inaudible|husten|räuspern|atmen|seufzen|piepen|klopfen|klicken";
const NOISE_MARKS = new RegExp(
  `[\\[(*]\\s*(?:[a-zäöüß]+\\s+){0,2}(?:${MARKER_WORDS})(?:\\s+[a-zäöüß]+){0,2}\\s*[\\])*]|[♪♫]+`, "gi");

// Typische Geräusche im Stab bzw. am Funk – nur, wenn sie ALLEIN in der Klammer stehen („[Sirene]“, „(Hupen)“).
// Mit weiteren Wörtern ist es Inhalt („Pumpe (Motor defekt)“, „(kein Wind)“) und bleibt (Codex-Review).
const SOUND_ONLY = new RegExp("[\\[(*]\\s*(?:hupen|hupe|hupton|sirenen?|sirenengeheul|martinshorn|folgetonhorn|motorengeräusche?|"
  + "donner|donnergrollen|schritte|telefonklingeln|telefon klingelt|klingeln|klingelt|funkrauschen|gemurmel|bellen|"
  + "pfeifen|knistern|piepton|piepen)\\s*[\\])*]", "gi");

// Geräuschbeschreibung aus Untertiteln zwischen Sternchen: ein großgeschriebenes Hauptwort, ggf. mit einem
// weiteren Wort („*Hupen*“, „*Telefon klingelt*“, „*Sirene heult*“). So werden auch Geräusche erkannt, die nicht in
// der Liste stehen. Kleingeschriebene Hervorhebungen im Diktat („*dringend*“) bleiben erhalten.
const STAR_SOUND = /\*\s*[A-ZÄÖÜ][a-zäöüß]+(?:\s+[a-zäöüß]+)?\s*\*/g;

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
  let t = String(raw ?? "").replace(STAR_SOUND, " ").replace(SOUND_ONLY, " ").replace(NOISE_MARKS, " ");
  for (const re of HALLUCINATION_SENTENCES) t = t.replace(re, " ");
  t = t.replace(/\s+/g, " ").trim();
  const bare = t.toLowerCase().replace(/[.,!?…\s]+/g, " ").trim();
  if (!bare || ALONE.has(bare)) return "";
  // nur wiederholte Floskel ("Danke. Danke. Danke.")
  const words = bare.split(" ");
  if (words.length > 1 && words.every((w) => ALONE.has(w))) return "";
  return t;
}
