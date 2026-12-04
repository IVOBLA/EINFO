// chatbot/server/simulation_helpers.js
// ============================================================
// Hilfsfunktionen für die EINFO Simulation
//
// REFACTORED:
// - Verwendet SIMULATION_DEFAULTS statt Magic Numbers
// - Input-Validierung für kritische Funktionen
//
// Reine Rollen-/Operationsregeln, keine operative Dateiablage.
// ============================================================

import {
  isExterneStelle,
  isMeldestelle,
  isStabsstelle,
  normalizeRole
} from "./field_mapper.js";

// Einfacher Logger
const log = (level, msg, data) => {
  const timestamp = new Date().toISOString();
  const dataStr = data ? ` ${JSON.stringify(data)}` : "";
  console.log(`[${timestamp}] [${level}] [sim_helpers] ${msg}${dataStr}`);
};

// ============================================================
// 0. Hilfsfunktion: Rolle aus anvon-Feld extrahieren
// ============================================================

/**
 * Extrahiert Rolle aus "Von: EL" oder "An: S2" Format
 * @param {string} anvon - z.B. "Von: EL" oder "EL"
 * @returns {string|null}
 */
import {extractRoleFromAnvon,isIncomingProtocol} from "../../server/utils/simulationRolePolicy.mjs";
import {isAllowedOperation as checkAllowedOperation} from "../../server/utils/simulationRolePolicy.mjs";
export function isAllowedOperation(op,activeRoles,options={}){
  return checkAllowedOperation(op,activeRoles,{...options,log});
}

// ============================================================
// Feuerwehr-Standorte im Bezirk Feldkirchen
// ============================================================

const FEUERWEHR_STANDORTE = {
  "FF Feldkirchen": { lat: 46.7233, lon: 14.0954 },
  "FF Poitschach": { lat: 46.6720, lon: 13.9973 },
  "FF Gnesau": { lat: 46.7650, lon: 13.9420 },
  "FF Sirnitz": { lat: 46.8249, lon: 14.0538 },
  "FF Tschwarzen": { lat: 46.6890, lon: 14.0120 },
  "FF St.Ulrich": { lat: 46.7180, lon: 14.1050 },
  "FF Albeck": { lat: 46.8200, lon: 14.0600 },
  "FF Himmelberg": { lat: 46.7550, lon: 14.0200 },
  "FF Steuerberg": { lat: 46.7800, lon: 14.1200 },
  "FF Waiern": { lat: 46.7100, lon: 14.0800 },
  "FF Ossiach": { lat: 46.6750, lon: 14.0950 },
  "FF Glanegg": { lat: 46.7400, lon: 14.0700 },
  "FF Radweg": { lat: 46.7000, lon: 14.0500 },
  "FF Sittich": { lat: 46.7300, lon: 14.0300 }
};

// ============================================================
// Pure distance helper.
function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Erdradius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** Explain why a proposed operation is rejected. */
export function explainOperationRejection(op, activeRoles, options = {}) {
  const { allowedRoles = [], allowExternal = false, operationType = null } = options;
  if (!op) {
    return "Operation ist leer/undefined.";
  }

  const normalizedActive = Array.isArray(activeRoles)
    ? activeRoles.map((role) => normalizeRole(role))
    : [];

  // board.create sollte nie abgelehnt werden
  if (operationType === "board.create") {
    return "board.create - sollte nicht abgelehnt werden (keine Absenderrolle erforderlich).";
  }

  // board.update: Nur S2 darf (wenn nicht angemeldet)
  if (operationType === "board.update") {
    if (normalizedActive.includes("S2")) {
      return "board.update abgelehnt: S2 ist angemeldet und führt Updates selbst durch.";
    }
    return "board.update - sollte nicht abgelehnt werden (S2 nicht angemeldet).";
  }

  // protokoll.create eingehend: nur aktive Rollen prüfen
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
      return `Keine Absender-Rolle gefunden. Geprüfte Felder: ab, av, von, anvon, r, assignedBy, responsible, createdBy. Operation: ${JSON.stringify(op).slice(0, 200)}`;
    }

    if (normalizedActive.includes(normalizeRole(extractedRole))) {
      return `Rolle "${extractedRole}" ist in activeRoles [${activeRoles.join(", ")}] und darf nicht simuliert werden.`;
    }

    return "protokoll.create eingehend - sollte nicht abgelehnt werden (nur Aktivrolle prüfen).";
  }

  // aufgaben.update: Prüfung ob Aufgabe existiert erfolgt im Worker
  if (operationType === "aufgaben.update") {
    return "aufgaben.update - Existenzprüfung erfolgt im Worker.";
  }

  // Update-Operationen sollten nie abgelehnt werden
  const isUpdateOperation = op.changes && (op.id || op.incidentId || op.taskId);
  if (isUpdateOperation) {
    return "Update-Operation - sollte nicht abgelehnt werden (keine Absenderrolle erforderlich).";
  }

  // Rolle extrahieren (gleiche Logik wie isAllowedOperation)
  // "von" wird als Alias für "av" akzeptiert
  const extractedRole =
    op.ab ||
    op.av ||
    op.von ||                         // Alias für av
    extractRoleFromAnvon(op.anvon) ||
    op.r ||
    op.assignedBy ||
    op.responsible ||
    op.createdBy ||
    op.originRole ||
    op.fromRole;

  if (!extractedRole) {
    return `Keine Absender-Rolle gefunden. Geprüfte Felder: ab, av, von, anvon, r, assignedBy, responsible, createdBy. Operation: ${JSON.stringify(op).slice(0, 200)}`;
  }

  if (isMeldestelle(extractedRole)) {
    return `Rolle "${extractedRole}" ist Meldestelle - wird nicht simuliert.`;
  }

  if (normalizedActive.includes(normalizeRole(extractedRole))) {
    return `Rolle "${extractedRole}" ist in activeRoles [${activeRoles.join(", ")}] und darf nicht simuliert werden.`;
  }

  const normalizedAllowed = Array.isArray(allowedRoles)
    ? allowedRoles.map((role) => normalizeRole(role)).filter(Boolean)
    : [];
  const allowedRoleSet = new Set(normalizedAllowed);
  const normalizedExtracted = normalizeRole(extractedRole);
  const isAllowedStaffRole = allowedRoleSet.size
    ? allowedRoleSet.has(normalizedExtracted)
    : isStabsstelle(normalizedExtracted);
  const isExternalRole = isExterneStelle(normalizedExtracted);
  if (!isAllowedStaffRole && !(allowExternal && isExternalRole)) {
    return `Rolle "${extractedRole}" ist keine Stabsrolle${allowExternal ? " oder externe Rolle" : ""}.`;
  }

  return "Unbekannter Grund.";
}
// ============================================================
// Export
// ============================================================

export {
  FEUERWEHR_STANDORTE,
  haversineDistance
};
