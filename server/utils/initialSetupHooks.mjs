// server/utils/initialSetupHooks.mjs
//
// Dienste, die beim Initialsetup ("Stab hochfahren" / Adminpanel) eigenen Zustand zurücksetzen müssen,
// melden sich hier an. Beispiel: E-Mail-Postfächer löschen die Verknüpfungen zu Protokollnummern
// (das Protokoll beginnt danach wieder bei 1 – alte Nummern würden auf falsche Einträge zeigen).
//
// critical: true -> ein Fehler des Hooks lässt das Initialsetup fehlschlagen (z. B. Board-Reset:
// sonst meldete die Oberfläche Erfolg, obwohl das alte Einsatzboard stehen blieb). Alle Hooks
// laufen trotzdem durch; danach wird der erste kritische Fehler geworfen.

const hooks = new Map(); // fn -> { critical }

export function onInitialSetup(fn, { critical = false, phase = "after" } = {}) {
  if (!["before", "after"].includes(phase)) throw new Error("Ungültige Initialsetup-Phase");
  hooks.set(fn, { critical: !!critical, phase });
  return () => hooks.delete(fn);
}

export async function runInitialSetupHooks(context = {}, phase = "after") {
  const criticalErrors = [];
  for (const [fn, opts] of hooks) {
    if (opts.phase !== phase) continue;
    try {
      await fn(context);
    } catch (e) {
      console.warn("[initialsetup] Hook fehlgeschlagen:", e?.message || e);
      if (opts.critical) {
        criticalErrors.push(e);
        if (phase === "before") break; // keine weiteren vorbereitenden Änderungen
      }
    }
  }
  if (criticalErrors.length) {
    const first = criticalErrors[0];
    const err = new Error(`Initialsetup unvollständig: ${first?.message || first}`);
    err.cause = first;
    err.errors = criticalErrors;
    throw err;
  }
}
