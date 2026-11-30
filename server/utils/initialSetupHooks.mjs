// server/utils/initialSetupHooks.mjs
//
// Dienste, die beim Initialsetup ("Stab hochfahren" / Adminpanel) eigenen Zustand zurücksetzen müssen,
// melden sich hier an. Beispiel: E-Mail-Postfächer löschen die Verknüpfungen zu Protokollnummern
// (das Protokoll beginnt danach wieder bei 1 – alte Nummern würden auf falsche Einträge zeigen).

const hooks = new Set();

export function onInitialSetup(fn) {
  hooks.add(fn);
  return () => hooks.delete(fn);
}

export async function runInitialSetupHooks(context = {}) {
  for (const fn of hooks) {
    try { await fn(context); } catch (e) { console.warn("[initialsetup] Hook fehlgeschlagen:", e?.message || e); }
  }
}
