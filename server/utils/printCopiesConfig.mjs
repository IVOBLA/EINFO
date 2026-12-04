// server/utils/printCopiesConfig.mjs
//
// Einstellung "Druckanzahl" für den Protokolldruck (Meldestelle, Mehrkopien-Druck):
//   mode "auto"  – wie bisher: je Empfänger ("ergeht an" + sonstiger Empfänger) ein Blatt + 1 Archivkopie
//   mode "fixed" – immer genau `fixedCopies` Blätter (gleicher Blattaufbau wie bisher):
//                  Empfängerblätter in Reihenfolge, dann ggf. leere Exemplare, als letztes die Archivkopie.
//                  Sind mehr Empfänger als Exemplare vorhanden, werden die überzähligen Empfängerblätter
//                  weggelassen (alle Empfänger stehen trotzdem auf jedem Blatt unter "ergeht an").
// Gespeichert in einfo_config, im Adminpanel einstellbar.
import {createConfigModuleStore} from "../services/configModuleStore.mjs";

export const PRINT_COPIES_MIN = 1;
export const PRINT_COPIES_MAX = 20;
export const DEFAULT_PRINT_COPIES_CONFIG = Object.freeze({ mode: "auto", fixedCopies: 3 });

export function sanitizePrintCopiesConfig(input) {
  const mode = input?.mode === "fixed" ? "fixed" : "auto";
  const n = Number.parseInt(input?.fixedCopies, 10);
  const fixedCopies = Number.isFinite(n)
    ? Math.min(PRINT_COPIES_MAX, Math.max(PRINT_COPIES_MIN, n))
    : DEFAULT_PRINT_COPIES_CONFIG.fixedCopies;
  return { mode, fixedCopies };
}

/**
 * Liste der Blätter (Empfänger-Label je Blatt) für den Mehrkopien-Druck.
 * @param {string[]} recipients  Empfänger aus dem Formular
 * @param {{mode:string, fixedCopies:number}} config
 * @param {{archiveLabel:string, extraCopies:number}} opts
 */
export function buildPrintSheetList(recipients, config, { archiveLabel = "Archiv", extraCopies = 1 } = {}) {
  const base = Array.isArray(recipients) ? [...recipients] : [];
  const archive = Array.from({ length: Math.max(0, extraCopies) }, () => archiveLabel);
  const cfg = sanitizePrintCopiesConfig(config);
  if (cfg.mode !== "fixed") return [...base, ...archive];

  const total = cfg.fixedCopies;
  // Archivkopie(n) bleiben am Ende, solange danach noch Platz für mindestens ein Empfängerblatt ist
  const keepArchive = total > archive.length ? archive : [];
  const recipientSlots = total - keepArchive.length;
  const sheets = base.slice(0, recipientSlots);
  while (sheets.length < recipientSlots) sheets.push("");
  return [...sheets, ...keepArchive];
}

export function createPrintCopiesStore({store=createConfigModuleStore("printCopies")}={}) {
  return {
    load: async () => sanitizePrintCopiesConfig(await store.get()),
    save: (input, actor) => store.update(() => sanitizePrintCopiesConfig(input), actor),
  };
}
