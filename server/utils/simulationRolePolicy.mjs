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

export function extractRoleFromAnvon(anvon) {
  if (!anvon) return null;
  const candidates = Array.isArray(anvon) ? anvon : [anvon];
  for (const entry of candidates) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    // "Von: EL" oder "An: S2" → "EL" bzw "S2"
    const match = trimmed.match(/^(?:Von|An):\s*(.+)$/i);
    return match ? match[1].trim() : trimmed;
  }
  return null;
}

export function isIncomingProtocol(op) {
  if (!op) return false;
  const direction = String(op.richtung || op.direction || op.ri || "").trim().toLowerCase();
  if (direction) {
    return direction === "ein" || direction === "in";
  }
  if (op.uebermittlungsart && typeof op.uebermittlungsart.ein === "boolean") {
    return op.uebermittlungsart.ein;
  }
  return false;
}

export function isAllowedOperation(op, activeRoles, options = {}) {
  if (!op) return false;
  const { allowedRoles = [], allowExternal = false, operationType = null, log = () => {} } = options;

  const normalizedActive = Array.isArray(activeRoles)
    ? activeRoles.map((role) => normalizeRole(role))
    : [];

  // ============================================================
  // board.create: Keine Absenderrolle erforderlich
  // ============================================================
  if (operationType === "board.create") {
    log("debug", "board.create erkannt - keine Absenderrolle erforderlich");
    return true;
  }

  // ============================================================
  // board.update: Nur S2 darf durchführen (wenn S2 nicht angemeldet)
  // ============================================================
  if (operationType === "board.update") {
    // Wenn S2 angemeldet ist, darf das LLM kein board.update machen
    if (normalizedActive.includes("S2")) {
      log("debug", "board.update abgelehnt: S2 ist angemeldet", { activeRoles });
      return false;
    }
    log("debug", "board.update erlaubt: S2 ist nicht angemeldet");
    return true;
  }

  // ============================================================
  // protokoll.create eingehend: nur aktive Rollen prüfen
  // ============================================================
  if (operationType === "protokoll.create" && isIncomingProtocol(op)) {
    const extractedRole =
      op.ab ||
      op.av ||
      op.von ||
      extractRoleFromAnvon(op.anvon) ||
      op.r ||
      op.assignedBy ||
      op.responsible ||
      op.createdBy ||
      op.originRole ||
      op.fromRole;

    if (!extractedRole) {
      log("debug", "Eingehendes protokoll.create abgelehnt: Keine Absender-Rolle gefunden", {
        op,
        checkedFields: ["ab", "av", "von", "anvon", "r", "assignedBy", "responsible", "createdBy"]
      });
      return false;
    }

    const normalizedExtracted = normalizeRole(extractedRole);
    if (normalizedActive.includes(normalizedExtracted)) {
      log("debug", "Eingehendes protokoll.create abgelehnt: Rolle in activeRoles", {
        extractedRole,
        normalized: normalizedExtracted,
        activeRoles
      });
      return false;
    }

    log("debug", "protokoll.create eingehend - nur Aktivrolle geprüft");
    return true;
  }

  // ============================================================
  // aufgaben.update: Wird im Worker geprüft ob Aufgabe existiert
  // Hier nur die Basis-Validierung (keine zusätzliche Rollenprüfung nötig)
  // ============================================================
  if (operationType === "aufgaben.update") {
    // Die Existenzprüfung erfolgt im Worker nach dieser Funktion
    // Update-Operationen benötigen keine spezielle Absenderrolle
    log("debug", "aufgaben.update erkannt - Existenzprüfung erfolgt im Worker");
    return true;
  }

  // ============================================================
  // Legacy: Update-Operationen (Statuswechsel) brauchen keine Absenderrolle
  // Erkennung: hat "changes" und eine ID (id, incidentId, taskId)
  // ============================================================
  const isUpdateOperation = op.changes && (op.id || op.incidentId || op.taskId);
  if (isUpdateOperation) {
    log("debug", "Update-Operation erkannt - keine Absenderrolle erforderlich", {
      id: op.id || op.incidentId || op.taskId,
      changes: Object.keys(op.changes || {})
    });
    return true; // Updates sind immer erlaubt (stammen vom Bot)
  }

  // ============================================================
  // Standard-Prüfung für alle anderen Operationen
  // ============================================================

  // Rolle aus verschiedenen möglichen Feldern extrahieren
  // Priorität basierend auf Zielstruktur der JSON-Dateien
  // "von" wird als Alias für "av" akzeptiert
  const extractedRole =
    op.ab ||                          // Aufgaben: assignedBy (kurz)
    op.av ||                          // Protokoll: Absender (kurz)
    op.von ||                         // Protokoll: Absender (Alias für av)
    extractRoleFromAnvon(op.anvon) ||    // Protokoll: "Von: EL" → "EL"
    op.r ||                           // Aufgaben: responsible (kurz)
    op.assignedBy ||                  // Aufgaben: assignedBy (lang)
    op.responsible ||                 // Aufgaben: responsible (lang)
    op.createdBy ||                   // Allgemein
    op.originRole ||                  // Legacy (falls noch vorhanden)
    op.fromRole;                      // Legacy (falls noch vorhanden)

  // Wenn keine Rolle gefunden werden kann
  if (!extractedRole) {
    log("debug", "Operation abgelehnt: Keine Absender-Rolle gefunden", {
      op,
      checkedFields: ["ab", "av", "von", "anvon", "r", "assignedBy", "responsible", "createdBy"]
    });
    return false;
  }

  // Meldestelle darf NICHT simuliert werden
  if (isMeldestelle(extractedRole)) {
    log("debug", "Operation abgelehnt: Rolle ist Meldestelle", { extractedRole });
    return false;
  }

  // Rolle darf nicht in activeRoles sein
  const normalizedExtracted = normalizeRole(extractedRole);
  const normalizedAllowed = Array.isArray(allowedRoles)
    ? allowedRoles.map((role) => normalizeRole(role)).filter(Boolean)
    : [];
  const allowedRoleSet = new Set(normalizedAllowed);
  const isAllowedStaffRole = allowedRoleSet.size
    ? allowedRoleSet.has(normalizedExtracted)
    : isStabsstelle(normalizedExtracted);
  const isExternalRole = isExterneStelle(normalizedExtracted);

  if (!isAllowedStaffRole && !(allowExternal && isExternalRole)) {
    log("debug", "Operation abgelehnt: Rolle nicht im Stab", {
      extractedRole,
      normalized: normalizedExtracted,
      allowedRoles: normalizedAllowed,
      allowExternal
    });
    return false;
  }

  if (normalizedActive.includes(normalizedExtracted)) {
    log("debug", "Operation abgelehnt: Rolle in activeRoles", {
      extractedRole,
      normalized: normalizedExtracted,
      activeRoles
    });
    return false;
  }

  return true;
}
