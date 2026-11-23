// Zentrale Zeitwerte für das Nachspielen des Übungslaufs (tests/03b, 03c). Einzige Quelle für ALLE Limits,
// damit Test-Timeout und Wartezeiten nicht mehr getrennt von der Spielzeit gepflegt werden müssen.
//
// E2E_SIM_DAUER_S          Spielzeit in Sekunden. Standard: gerade noch realistisch (berechnet). "max" = kein künstliches Warten.
// E2E_SIM_EINGABE_S        Sekunden je Eingabe einer Person (Standard 20) – bestimmt die berechnete Spielzeit.
// E2E_SIM_TIMEOUT_FAKTOR   Multiplikator für alle Limits (Standard 1) – z. B. 2 für den langsamen Remote-Client.

import fs from "node:fs";

const FX = JSON.parse(fs.readFileSync(new URL("../fixtures/testlauf-v14.json", import.meta.url), "utf8"));
const ORIGINAL_MIN = FX.protokolle.at(-1).t; // Dauer des echten Übungslaufs in Minuten (~11 h)

/** Besetzung je Stelle (Personen). JEDE Person ist ein eigener Playwright-Worker mit eigenem Browser und eigener Sitzung. Die Meldestelle ist mit 3 Personen besetzt, alle anderen mit 1. */
export const PERSONEN = { MS: 3 };
export const personenVon = (stelle) => PERSONEN[stelle] ?? 1;

/** Zeit, die EINE Person für eine Eingabe braucht (Sekunden). */
export const EINGABE_S = Number(process.env.E2E_SIM_EINGABE_S) > 0 ? Number(process.env.E2E_SIM_EINGABE_S) : 20;

/**
 * Kleinste Spielzeit (Sekunden), bei der JEDE Stelle ihre Meldungen mit ihrer Besetzung (PERSONEN) noch schafft: jede Person gibt
 * nacheinander ein (je EINGABE_S), ein Rückstau von höchstens einer Eingabe ist erlaubt. Schneller wäre der Verlauf für einen Menschen nicht mehr
 * realistisch (die Meldestelle legt 109 von 124 Meldungen in Stößen an).
 */
function realistischeSpielzeitS(eingabeS) {
  const proStelle = {};
  for (const p of FX.protokolle) (proStelle[p.von] ??= []).push(p.t);
  // Meldungen einer Stelle werden reihum auf ihre Personen verteilt (jede Person = ein eigener Worker, gibt nacheinander ein)
  const rueckstau = (zeiten, sekProMin, personen) => {
    const sortiert = zeiten.map((m) => m * sekProMin).sort((a, b) => a - b);
    let max = 0;
    for (let person = 0; person < personen; person += 1) {
      let frei = 0;
      for (const t of sortiert.filter((_, i) => i % personen === person)) {
        const start = Math.max(t, frei);
        max = Math.max(max, start - t);
        frei = start + eingabeS;
      }
    }
    return max;
  };
  let lo = 1, hi = ORIGINAL_MIN * 60; // hi = Originalgeschwindigkeit (immer machbar)
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    if (Object.entries(proStelle).every(([stelle, z]) => rueckstau(z, mid / ORIGINAL_MIN, personenVon(stelle)) <= eingabeS)) hi = mid; else lo = mid;
  }
  return Math.ceil(hi);
}

// E2E_SIM_DAUER_S: Zahl = feste Spielzeit in Sekunden | "max"/"0" = Höchstgeschwindigkeit (Stresstest, unrealistisch)
//                  | nicht gesetzt oder "real" = gerade noch realistisch (berechnet aus dem Verlauf und EINGABE_S)
const roh = String(process.env.E2E_SIM_DAUER_S ?? "").trim().toLowerCase();
export const MAX_SPEED = roh === "max" || roh === "0";
export const DAUER_S = MAX_SPEED ? 0 : Number(roh) > 0 ? Number(roh) : realistischeSpielzeitS(EINGABE_S);

const FAKTOR = Number(process.env.E2E_SIM_TIMEOUT_FAKTOR) > 0 ? Number(process.env.E2E_SIM_TIMEOUT_FAKTOR) : 1;
const skaliert = (ms) => Math.round(ms * FAKTOR);

/** Anmeldung, Seitenaufbau, Formularprüfung vor dem ersten Ereignis. */
export const ANLAUF_MS = skaliert(60_000);
/** Warten auf eine Meldung, auf die sich eine andere bezieht (kann von einer anderen Stelle kommen). */
export const WARTE_BEZUG_MS = skaliert(Math.max(90_000, Math.min(DAUER_S * 500, 300_000)));
/** Nach den eigenen Handlungen: warten, bis ALLE Meldungen des Laufs auf dem Server stehen (langsamste Stelle bestimmt das). */
export const WARTE_ALLE_MS = skaliert(Math.max(90_000, Math.min(DAUER_S * 500, 300_000)));
/** Nachlauf für automatisch erzeugte Aufgaben, nachdem alle Meldungen da sind. */
export const NACHLAUF_AUFGABEN_MS = skaliert(60_000);
/** Endansicht der Stelle (Übersicht prüfen) plus Puffer. */
export const ENDANSICHT_MS = skaliert(40_000);

/** Test-Timeout je Person = Summe aller Phasen; E2E_SIM_TIMEOUT_FAKTOR wirkt auf das Ganze (auch auf die Spielzeit: ein langsamer Client liegt entsprechend weiter hinter dem Plan). Standard (45 s): ca. 5 min; Höchstgeschwindigkeit: ca. 4 min als Obergrenze. */
export const LAUF_TIMEOUT_MS = skaliert(DAUER_S * 1000) + ANLAUF_MS + WARTE_ALLE_MS + NACHLAUF_AUFGABEN_MS + ENDANSICHT_MS;
