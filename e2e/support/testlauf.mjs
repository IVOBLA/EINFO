// Gemeinsame Teile für das Nachspielen des Übungslaufs ESAS v1.4 (tests/03b, tests/03c).
// Die Daten stammen aus fixtures/testlauf-v14.json (erzeugt mit tools/build-testlauf-fixture.mjs).
import fs from "node:fs";
import { listProtocols, sleep } from "./helpers.mjs";

export const FX = JSON.parse(fs.readFileSync(new URL("../fixtures/testlauf-v14.json", import.meta.url), "utf8"));
export const RUN = process.env.E2E_SIM_RUN ?? "LISTE"; // gesetzt von global-setup (beim bloßen Auflisten --list gibt es keinen Lauf)
export const START = Number(process.env.E2E_SIM_START || 0);
/** Gesamtdauer des (verkürzten) Nachspielens in Sekunden – der echte Übungslauf dauerte ~11 Stunden. */
export const DAUER_S = Number(process.env.E2E_SIM_DAUER_S || 45);
/** Anteil der Meldungen, die über die Oberfläche statt über die API angelegt werden (1 = alle). */
// Alle Eingaben laufen über die Oberfläche. Die Meldestelle hat mehrere Melder gleichzeitig = mehrere Browser-Tabs.
export const MS_FENSTER = Math.max(1, Number(process.env.E2E_SIM_MS_FENSTER ?? 4));
export const MS_PRO_MIN = (DAUER_S * 1000) / FX.protokolle.at(-1).t;

/** Am Anfang jedes Tests aufrufen: stellt sicher, dass der Lauf über die Testlauf-Konfiguration gestartet wurde. */
export function pruefeStart() {
  if (!process.env.E2E_SIM_RUN || !process.env.E2E_SIM_START) throw new Error("E2E_SIM_RUN/E2E_SIM_START fehlen – bitte über 'npm run test:testlauf' starten (global-setup setzt sie).");
}

export const mark = (n) => `[${RUN}#${n}]`;
export const text = (e) => `${e.information} ${mark(e.n)}`;
export const taskTitle = (i, a) => `${a.titel} [${RUN}#t${i}]`;
/** Empfänger: mindestens einer ist Pflicht (Server/Oberfläche) */
export const empfaenger = (e) => (e.ergehtAn.length || e.ergehtAnText ? e.ergehtAn : ["LtStb"]);

/** Meldungen dieses Laufs, nach Fixture-Nummer (n) indiziert. */
export async function laufEintraege(api) {
  const all = await listProtocols(api);
  const map = new Map();
  for (const x of all) {
    const m = new RegExp(`\\[${RUN}#(\\d+)\\]`).exec(String(x.information));
    if (m) map.set(Number(m[1]), x);
  }
  return { all, map };
}

export async function waitFor(fn, { timeout = 90_000, interval = 1000, what = "Bedingung" } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`Timeout (${timeout} ms) beim Warten auf: ${what}`);
    await sleep(interval);
  }
}

export const warteBis = (zeitpunkt) => sleep(Math.max(0, zeitpunkt - Date.now()));

/** Automatische Aufgaben je Rolle: aus den Maßnahmen (Verantwortlicher) der Meldungen – wie im Übungslauf. */
export const AUTO_AUFGABEN = (() => {
  const m = {};
  for (const e of FX.protokolle) for (const r of new Set(e.massnahmen.map((x) => String(x.verantwortlich).toUpperCase()))) m[r] = (m[r] ?? 0) + 1;
  return m;
})();

/**
 * Wie viele automatische Aufgaben ein Rolle bekommen muss: Meldungen mit Maßnahme für diese Rolle.
 * Meldungen, die über das Aufgabenboard angelegt wurden (Rolle ohne Protokoll-Recht), erzeugen für den Anleger keine Zusatzaufgabe.
 */
export function erwarteteAutoAufgaben(map, rolle) {
  let n = 0;
  for (const e of FX.protokolle) {
    if (!e.massnahmen.some((m) => String(m.verantwortlich).toUpperCase() === rolle)) continue;
    const x = map.get(e.n);
    if (x?.meta?.createdVia === "task-board") continue;
    n += 1;
  }
  return n;
}
