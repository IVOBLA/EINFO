// Shared pure simulation-role policy. Importing from either process does not initialize a database, files or workers.
// Stabsstellen die simuliert werden können
export const STABSSTELLEN = new Set([
  "LTSTB", "LTSTBSTV", "S1", "S2", "S3", "S4", "S5", "S6"
]);

// Rollen-Aliasse: Verschiedene Bezeichnungen → Standard-ID
// Das LLM verwendet manchmal volle Namen, diese werden auf die Standard-IDs gemappt
export const ROLE_ALIASES = {
  "EINSATZLEITER": "LTSTB",
  "EINSATZLEITERIN": "LTSTB",
  "LEITER TECHNISCHER STAB": "LTSTB",
  "LEITERIN TECHNISCHER STAB": "LTSTB",
  "LT STB": "LTSTB",
  "STELLVERTRETER LTSTB": "LTSTBSTV",
  "STELLVERTRETERIN LTSTB": "LTSTBSTV",
  "SACHGEBIET 1": "S1",
  "SACHGEBIET 2": "S2",
  "SACHGEBIET 3": "S3",
  "SACHGEBIET 4": "S4",
  "SACHGEBIET 5": "S5",
  "SACHGEBIET 6": "S6",
  "FEUERWEHR": "S3",
  "POLIZEI": "POL",
  "ROTES KREUZ": "RK",
  "BEZIRKSHAUPTMANNSCHAFT": "BH",
  "GEMEINDE": "GEM",
  "LEITSTELLE": "LST"
};

// Externe Stellen (für Simulation von ein-/ausgehenden Meldungen)
export const EXTERNE_STELLEN = new Set([
  "LST", "POL", "BM", "WLV", "STM", "EVN", "RK", "BH",
  "GEM", "ÖBB", "ASFINAG", "KELAG", "LWZ", "LAWZ"
]);

// Meldestelle-Bezeichnungen - wird NIE simuliert!
export const MELDESTELLE = new Set([
  "MELDESTELLE", "MS", "MELDESTELLE/S6"
]);

/**
 * Prüft ob eine Rolle eine Stabsstelle ist.
 * Stabsstellen können simuliert werden.
 *
 * @param {string} role - Die zu prüfende Rolle
 * @returns {boolean} - true wenn Stabsstelle
 */
export function isStabsstelle(role) {
  if (!role) return false;
  const normalized = String(role).trim().toUpperCase();
  return STABSSTELLEN.has(normalized);
}

/**
 * Prüft ob eine Rolle eine externe Stelle ist.
 * Externe Stellen sind z.B. Polizei, Gemeinde, Energieversorger.
 *
 * @param {string} role - Die zu prüfende Rolle
 * @returns {boolean} - true wenn externe Stelle
 */
export function isExterneStelle(role) {
  if (!role) return false;
  const normalized = String(role).trim().toUpperCase();
  return EXTERNE_STELLEN.has(normalized);
}

/**
 * Prüft ob eine Rolle die Meldestelle ist.
 * Die Meldestelle wird NIE simuliert!
 *
 * @param {string} role - Die zu prüfende Rolle
 * @returns {boolean} - true wenn Meldestelle
 */
export function isMeldestelle(role) {
  if (!role) return false;
  const normalized = String(role).trim().toUpperCase();
  return MELDESTELLE.has(normalized);
}

/**
 * Gibt alle definierten Stabsstellen zurück.
 * @returns {string[]} - Array der Stabsstellen-IDs
 */
export function getAllStabsstellen() {
  return [...STABSSTELLEN];
}

/**
 * Gibt alle definierten externen Stellen zurück.
 * @returns {string[]} - Array der externen Stellen-IDs
 */
export function getAllExterneStellen() {
  return [...EXTERNE_STELLEN];
}

/**
 * Normalisiert eine Rolle zu Großbuchstaben und wendet Aliasse an.
 * Das LLM verwendet manchmal volle Namen wie "Einsatzleiter" statt "LTSTB",
 * diese werden auf die Standard-IDs gemappt.
 *
 * @param {string} role - Die zu normalisierende Rolle
 * @returns {string} - Die normalisierte Rolle (Standard-ID)
 */
export function normalizeRole(role) {
  if (!role) return "";
  const normalized = String(role).trim().toUpperCase();
  // Alias-Mapping anwenden falls vorhanden
  return ROLE_ALIASES[normalized] || normalized;
}

/**
 * Normalisiert ein Array von Rollen (entfernt Duplikate und leere Einträge)
 * @param {string[]} roles - Array von Rollen
 * @returns {string[]} - Normalisiertes Array
 */
export function normalizeRoleArray(roles) {
  if (!Array.isArray(roles)) return [];

  const normalized = roles
    .map(role => normalizeRole(role))
    .filter(role => role && role.length > 0);

  // Duplikate entfernen
  return [...new Set(normalized)];
}

export const SIMULATABLE_ROLES = STABSSTELLEN;

export function calculateRoles(onlineRoles) {
  // Online-Rollen als Set für schnellen Lookup
  const onlineSet = new Set(
    onlineRoles.map(r => String(r).toUpperCase())
  );

  const active = [];
  const missing = [];

  // Jede simulierbare Rolle prüfen
  for (const role of SIMULATABLE_ROLES) {
    if (onlineSet.has(role)) {
      // Rolle ist online → aktiv (wird NICHT simuliert)
      active.push(role);
    } else {
      // Rolle ist offline → missing (wird simuliert)
      missing.push(role);
    }
  }

  // Alphabetisch sortieren für konsistente Ausgabe
  active.sort();
  missing.sort();

  return { active, missing };
}
