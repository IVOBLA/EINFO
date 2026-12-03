// Zentrale Zeitwerte für das Nachspielen des Übungslaufs (tests/03b, 03c). Einzige Quelle für Spielzeit, Test-Timeout und Wartezeiten,
// damit Test-Timeout und Wartezeiten nicht mehr getrennt von der Spielzeit gepflegt werden müssen.
//
// E2E_SIM_DAUER_S          Spielzeit in Sekunden. Standard: gerade noch realistisch (berechnet). "max" = kein künstliches Warten.
// E2E_SIM_EINGABE_S        Sekunden je Meldung einer Person (Standard 20); E2E_SIM_AUFGABE_S (8) und E2E_SIM_BESTAETIGUNG_S (5) für Aufgaben/Bestätigungen.
// E2E_SIM_TIMEOUT_FAKTOR   Multiplikator für das Test-Timeout und die Wartezeiten dieses Moduls (Standard 1) – z. B. 2 für den langsamen
//                          Remote-Client. NICHT betroffen: die Playwright-Limits je Aktion/Navigation/expect (actionTimeout,
//                          navigationTimeout usw. in den playwright*.config.mjs) und feste UI-Waits in helpers.mjs.

import fs from "node:fs";

const FX = JSON.parse(fs.readFileSync(new URL("../fixtures/testlauf-v14.json", import.meta.url), "utf8"));
/** Dauer des echten Übungslaufs in Minuten (~11,5 h) = Zeitpunkt der LETZTEN Handlung (Meldung, Aufgabe oder Bestätigung); die Spielzeit
 *  (DAUER_S) bezieht sich auf diese gesamte Zeitachse. */
export const ORIGINAL_MIN = Math.max(
  ...FX.protokolle.map((e) => e.t),
  ...FX.protokolle.filter((e) => e.bestaetigt).map((e) => e.t + 1.5),
  ...FX.protokolle.filter((e) => e.von==="MS").map((e)=>e.t+(e.bestaetigt?3:0.2)),
  ...FX.aufgaben.map((a) => a.t),
);

/** Besetzung je Stelle (Personen). JEDE Person ist ein eigener Playwright-Worker mit eigenem Browser und eigener Sitzung. Die Meldestelle ist mit 3 Personen besetzt, alle anderen mit 1. */
export const PERSONEN = { MS: 3 };
export const personenVon = (stelle) => PERSONEN[stelle] ?? 1;

const zahl = (name, standard) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : standard);
/** Zeit, die EINE Person für eine Meldung braucht (Sekunden, Formular ausfüllen und speichern). */
export const EINGABE_S = zahl("E2E_SIM_EINGABE_S", 20);
/** Aufgabe anlegen und Status weiterschalten: wenige Klicks, deutlich kürzer als eine Meldung (höchstens EINGABE_S). */
export const AUFGABE_S = Math.min(zahl("E2E_SIM_AUFGABE_S", 8), EINGABE_S);
/** Meldestelle schließt eine Meldung mit „Erledigt" ab (speichern + abschließen + drucken): wenige Sekunden; im echten Lauf rund 8 s nach dem Anlegen. */
export const ERLEDIGT_S = Math.min(zahl("E2E_SIM_ERLEDIGT_S", 4), EINGABE_S);
/** LtStb-Bestätigung einer Meldung: ein Klick (höchstens EINGABE_S). */
export const BESTAETIGUNG_S = Math.min(zahl("E2E_SIM_BESTAETIGUNG_S", 5), EINGABE_S);

/**
 * Handlungen ({ t: Zeitpunkt in Original-Minuten, dauer: Sekunden }) je PERSON, genau wie der Test sie verteilt (tests/03b): Meldungen einer Stelle reihum
 * auf ihre Personen; Aufgaben und – bei LTSTB – Bestätigungen nur auf die erste Person der Stelle. Alles läuft über dieselbe Seite
 * der Person, also nacheinander.
 */
function handlungenJePerson() {
  const stellen = new Set([...FX.protokolle.map((p) => p.von), ...FX.aufgaben.map((a) => a.rolle), "LTSTB"]);
  const personen = [];
  for (const stelle of stellen) {
    const anzahl = personenVon(stelle);
    // Die Meldestelle schließt jede Meldung zusätzlich mit „Erledigt" ab (im echten Lauf 132 von 132)
    const meldungen = FX.protokolle.filter((e) => e.von === stelle).map((e) => ({ t: e.t, dauer: EINGABE_S + (stelle === "MS" ? ERLEDIGT_S : 0) }));
    const weitere = [
      ...FX.aufgaben.filter((a) => a.rolle === stelle).map((a) => ({ t: a.t, dauer: AUFGABE_S })),
      ...(stelle === "LTSTB" ? FX.protokolle.filter((e) => e.bestaetigt).map((e) => ({ t: e.t + 1.5, dauer: BESTAETIGUNG_S })) : []),
    ];
    for (let nr = 0; nr < anzahl; nr += 1) personen.push([...meldungen.filter((_, i) => i % anzahl === nr), ...(nr === 0 ? weitere : [])]);
  }
  return personen.filter((h) => h.length);
}

/**
 * Kleinste Spielzeit (Sekunden), bei der JEDE Person alle ihre Handlungen (Meldungen, Aufgaben, Bestätigungen) noch schafft: sie
 * arbeitet sie nacheinander ab (Meldung EINGABE_S, Aufgabe AUFGABE_S, Bestätigung BESTAETIGUNG_S), ein Rückstau von höchstens einer
 * Meldung (EINGABE_S) ist erlaubt. Schneller wäre der Verlauf für
 * einen Menschen nicht mehr realistisch (die Meldestelle legt 109 von 124 Meldungen in Stößen an).
 */
function realistischeSpielzeitS(eingabeS) {
  const personen = handlungenJePerson();
  const rueckstau = (handlungen, sekProMin) => {
    let frei = 0, max = 0;
    for (const h of handlungen.slice().sort((a, b) => a.t - b.t)) {
      const t = h.t * sekProMin;
      const start = Math.max(t, frei);
      max = Math.max(max, start - t);
      frei = start + h.dauer;
    }
    return max;
  };
  let lo = 1, hi = ORIGINAL_MIN * 60; // hi = Originalgeschwindigkeit (immer machbar)
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    if (personen.every((z) => rueckstau(z, mid / ORIGINAL_MIN) <= eingabeS)) hi = mid; else lo = mid;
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
export const WARTE_BEZUG_MS = skaliert(Math.max(90_000, Math.min(DAUER_S * 500, 600_000)));
/** Nach den eigenen Handlungen: warten, bis ALLE Meldungen des Laufs auf dem Server stehen (langsamste Stelle bestimmt das). */
export const WARTE_ALLE_MS = skaliert(Math.max(90_000, Math.min(DAUER_S * 500, 600_000)));
/** Alle Rollen erhalten dieselbe Frist: bis zum geplanten Laufende PLUS Nachfrist.
 * Eine Rolle ohne eigene frühe/ späte Schreibaktion darf nicht nach zehn Minuten abbrechen. */
export function restWartezeitBisLaufende(start, now = Date.now(), dauerS = DAUER_S, nachfristMs = WARTE_ALLE_MS) {
  return Math.max(0, start + dauerS * 1000 + nachfristMs - now);
}
/** Nachlauf für automatisch erzeugte Aufgaben, nachdem alle Meldungen da sind. */
export const NACHLAUF_AUFGABEN_MS = skaliert(60_000);
/** Endansicht der Stelle (Übersicht prüfen) plus Puffer. */
export const ENDANSICHT_MS = skaliert(40_000);

/** Test-Timeout je Person = Summe aller Phasen; E2E_SIM_TIMEOUT_FAKTOR wirkt auf das Ganze (auch auf die Spielzeit: ein langsamer Client liegt entsprechend weiter hinter dem Plan). Standard (45 s): ca. 5 min; Höchstgeschwindigkeit: ca. 4 min als Obergrenze. */
export const LAUF_TIMEOUT_MS = skaliert(DAUER_S * 1000) + ANLAUF_MS + WARTE_ALLE_MS + NACHLAUF_AUFGABEN_MS + ENDANSICHT_MS;
