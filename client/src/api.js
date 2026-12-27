import { buildApiUrl, createNetworkError } from "./utils/http.js";

import { attachOperationalScope, operationalHeaders, withOperationalRevision } from "./utils/operationalScope.js";

async function j(method, url, body, signal, context){
  const targetUrl = buildApiUrl(url);
  let res;
  try {
    res = await fetch(targetUrl,{
      method,
      signal,
      headers:{ "Content-Type":"application/json", ...operationalHeaders(context) },
      body: body===undefined?undefined:JSON.stringify(body),
      cache:"no-store",
       credentials:"include",      // sendet Cookies in jedem Fall mit
    });
  } catch (error) {
    throw createNetworkError(error);
  }
  if(!res.ok){ throw new Error(`HTTP ${res.status} ${await res.text().catch(()=>res.statusText)}`); }
  const ct = res.headers.get("content-type")||"";
  return ct.includes("application/json") ? attachOperationalScope(await res.json(), res.headers) : res.text();
}

// 🔐 Master-Unlock
export async function unlock(master) {
  const url = buildApiUrl("/api/ff/unlock");
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",           // Cookie setzen/mitnehmen
      body: JSON.stringify({ master }),
    });
  } catch (error) {
    throw createNetworkError(error);
  }

  // Optional: Fehlermeldung nach vorne durchreichen
  if (!res.ok) {
    let msg = "Falsches Master-Passwort";
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {}
    throw new Error(msg);             // Wichtig: Fehler werfen => Modal zeigt Fehler & bleibt offen
  }
  return true;                        // Nur bei 200 zurückgeben
}

// Prüfen, ob Session aktiv
export async function checkUnlocked() {
  try {
    const url = buildApiUrl("/api/ff/status");
    const res = await fetch(url, { credentials: "include", cache: "no-store" });
    if (!res.ok) return false;
    const j = await res.json().catch(() => null);
    return !!(j && j.unlocked === true);  // Streng nur boolean unlocked
  } catch {
    return false;
  }
}

export async function fetchBoard(){ return j("GET","/api/board"); }
export async function fetchVehicles(){ return j("GET","/api/vehicles"); }
export async function fetchGroupAvailability(){ return j("GET", "/api/groups/availability"); }
export async function fetchGroupAlerted(){ return j("GET", "/api/groups/alerted"); }
export async function updateVehicleAvailability(id, available, until, context, reason){
  const body = { available };
  if (available === false) body.reason = reason;
  if (available === false && typeof until !== "undefined" && until !== null && String(until).trim() !== "") {
    body.until = until;
  }
  return j("PATCH", `/api/vehicles/${encodeURIComponent(id)}/availability`, body, undefined, context);
}
export async function updateBrigadeCrew(name,total,expectedTotal,context){
  return j("PATCH", `/api/groups/${encodeURIComponent(name)}/crew`,{total,expectedTotal},undefined,context);
}
export async function updateGroupAvailability(name, available, until, context, reason){
  const body = { available };
  if (available === false) body.reason = reason;
  if (available === false && typeof until !== "undefined" && until !== null && String(until).trim() !== "") {
    body.until = until;
  }
  return j("PATCH", `/api/groups/${encodeURIComponent(name)}/availability`, body, undefined, context);
}
export async function fetchTypes(){ try{ return await j("GET","/api/types"); }catch{ return []; } }

export async function fetchAufgabenBoard(roleId = "", { signal } = {}) {
  const qs = roleId ? `?role=${encodeURIComponent(roleId)}` : "";
  const headers = roleId ? { "X-Role-Id": roleId } : {};
  const init = {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers,
  };
  if (signal) init.signal = signal;

  let res;
  try {
    res = await fetch(buildApiUrl(`/api/aufgaben${qs}`), init);
  } catch (error) {
    throw createNetworkError(error);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }

  try {
    return attachOperationalScope(await res.json(), res.headers);
  } catch {
    return {};
  }
}

export async function fetchOnlineRoles() {
  const data = await j("GET", "/api/user/online-roles");
  if (Array.isArray(data?.roles)) return data.roles;
  if (Array.isArray(data)) return data;
  return [];
}

/**
 * createCard – akzeptiert zusätzliche Felder in `extra`
 * (latitude/longitude/location/description/timestamp oder lat/lng)
 */
export async function createCard(title,columnId="neu",toIndex=0,ort="",typ="",extra={},context){
  const payload = { title, columnId, toIndex, ort, typ };
  if (extra && typeof extra === "object") {
    const { lat, lng, latitude, longitude, ...rest } = extra;
    if (Number.isFinite(latitude))  payload.latitude  = Number(latitude);
    if (Number.isFinite(longitude)) payload.longitude = Number(longitude);
    if (Number.isFinite(lat))       payload.latitude  = Number(lat);
    if (Number.isFinite(lng))       payload.longitude = Number(lng);
    Object.assign(payload, rest);
  }
  return j("POST","/api/cards", payload, undefined, context);
}

// Lagekarte-Verknüpfung: bestehende Kachel mit einer gezeichneten Geometrie verknüpfen bzw. aufheben.
export async function linkLagekarteObject({ incidentId, revision, lid, geometry, style }, context){
  return j("POST", "/api/lagekarte/links", { incidentId, revision, lid, geometry, style }, undefined, context);
}
export async function unlinkLagekarteObject(lid, context){
  return j("DELETE", `/api/lagekarte/links/${encodeURIComponent(lid)}`, undefined, undefined, context);
}
// Flächen von Abschnitten und freien Bereichen in der ESAS-Karte (gleiche Daten wie in der Lagekarte).
export async function fetchMapAreas(){ return j("GET", "/api/lagekarte/links"); }
export async function updateMapArea(lid, { mapRevision, geometry }, context){
  return j("PATCH", `/api/lagekarte/links/${encodeURIComponent(lid)}`, { mapRevision, geometry }, undefined, context);
}
export async function removeMapArea(lid, context){
  return j("DELETE", `/api/lagekarte/links/${encodeURIComponent(lid)}`, { removeDrawing: true }, undefined, context);
}

export async function updateCard(cardId, updates, context){
  return j("PATCH", `/api/cards/${encodeURIComponent(cardId)}`, withOperationalRevision(updates, context), undefined, context);
}

export async function updateCardResponsible(cardId, responsible, context){
  return j("PATCH", `/api/cards/${encodeURIComponent(cardId)}/responsible`, withOperationalRevision({responsible}, context), undefined, context);
}

export async function transitionCard({cardId,from,to,toIndex=0}, context){
  return j("POST",`/api/cards/${encodeURIComponent(cardId)}/move`,withOperationalRevision({ from,to,toIndex },context),undefined,context);
}

export async function assignVehicle(cardId,vehicleId,expectedSources = {}, context){
  return j("POST",`/api/cards/${encodeURIComponent(cardId)}/assign`,withOperationalRevision({ vehicleId, expectedSources },context),undefined,context);
}

export async function assignFireBrigade(cardId, groupName, expectedSources = {}, context) {
  return j("POST", `/api/cards/${encodeURIComponent(cardId)}/assign-fire-brigade`, withOperationalRevision({ groupName, expectedSources },context),undefined,context);
}

export async function unassignVehicle(cardId,vehicleId,context){
  return j("POST",`/api/cards/${encodeURIComponent(cardId)}/unassign`,withOperationalRevision({ vehicleId },context),undefined,context);
}

export async function setCardPersonnel(cardId,manualPersonnel,context){
  return j("PATCH",`/api/cards/${encodeURIComponent(cardId)}/personnel`,withOperationalRevision({ manualPersonnel },context),undefined,context);
}

export async function resetBoard(context){ return j("POST","/api/reset",{},undefined,context); }
// Alle Karten in "Erledigt" löschen
export async function purgeErledigtCards(context) {
  return j("DELETE", "/api/cards/erledigt",undefined,undefined,context);
}

// ---- Import (Button + Auto) ----
export async function triggerImport(context){ return j("POST","/api/import/trigger",{},undefined,context); }
export async function getAutoImportConfig(){ return j("GET","/api/import/auto-config"); }
export async function setAutoImportConfig({enabled,intervalSec}){
  return j("POST","/api/import/auto-config",{ enabled, intervalSec });
}

// ---- PDF URL helper ----
export function pdfExportUrl(){ return buildApiUrl("/api/export/pdf"); }

// ---- NEU: Umkreissuche (Near)
export async function fetchNearby(cardId, radiusKm){
  const base = `cardId=${encodeURIComponent(cardId)}`;
  const has = Number.isFinite(Number(radiusKm)) && Number(radiusKm) > 0;
  const qs = has ? `${base}&radiusKm=${encodeURIComponent(radiusKm)}` : base;
  let r;
  try {
    r = await fetch(buildApiUrl(`/api/nearby?${qs}`), { credentials:"include", cache:"no-store" });
  } catch (error) {
    throw createNetworkError(error);
  }
  let data = null;
  try {
    data = await r.json();
  } catch {
    data = null;
  }
  if (!r.ok) {
    if (r.status === 400 || r.status === 404) {
      return {
        ok: false,
        error: data?.error || "card has no coordinates",
        center: data?.center ?? null,
        radiusKm: data?.radiusKm ?? null,
        units: Array.isArray(data?.units) ? data.units : [],
      };
    }
    const err = new Error("fetchNearby failed");
    if (data) err.response = data;
    throw err;
  }
  return data;
}
export async function setVehiclePosition(id, lat, lng, incidentId=null, source="manual",context){
  return j("PATCH", `/api/vehicles/${encodeURIComponent(id)}/position`, { lat:Number(lat), lng:Number(lng), incidentId, source },undefined,context);
}
export async function resetVehiclePosition(id,context){
  return j("DELETE", `/api/vehicles/${encodeURIComponent(id)}/position`,undefined,undefined,context);
}

// ---- NEU: LLM Action-History ----
export async function fetchLlmActionHistory({ limit = 100, offset = 0, category = null } = {}) {
  let url = `/api/llm/action-history?limit=${limit}&offset=${offset}`;
  if (category) {
    url += `&category=${encodeURIComponent(category)}`;
  }
  return j("GET", url);
}


export async function contactsList({ q = "", activeOnly = true, filterFunction = "", filterOrganization = "", limit, offset, signal } = {}) {
  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  qs.set("activeOnly", activeOnly ? "true" : "false");
  if (filterFunction) qs.set("filterFunction", filterFunction);
  if (filterOrganization) qs.set("filterOrganization", filterOrganization);
  if (limit != null) qs.set("limit", String(limit));
  if (offset != null) qs.set("offset", String(offset));
  return j("GET", `/api/contacts?${qs.toString()}`, undefined, signal);
}

export async function contactsFieldOptions() {
  return j("GET", "/api/contacts/meta/options");
}

export async function contactsDetail(id) {
  return j("GET", `/api/contacts/${encodeURIComponent(id)}`);
}

export async function contactsCreate(payload) {
  return j("POST", "/api/contacts", payload);
}

export async function contactsUpdate(id, payload) {
  return j("POST", `/api/contacts/${encodeURIComponent(id)}`, payload);
}

export async function contactsSetActive(id, isActive) {
  return j("POST", `/api/contacts/${encodeURIComponent(id)}/active`, { is_active: !!isActive });
}

export async function contactsDelete(id) {
  return j("DELETE", `/api/contacts/${encodeURIComponent(id)}`);
}

/** Export-URL (Download über Link/Navigation, Cookie-Auth) – format: "csv" | "json" */
export function contactsExportUrl(format = "csv") {
  return buildApiUrl(`/api/contacts/export?format=${format === "json" ? "json" : "csv"}`);
}

/** Import (nur Admin): content = Dateiinhalt als Text; mode "upsert" (aktualisieren) | "skip" (vorhandene überspringen) */
export async function contactsImport({ content, fileName = "", mode = "upsert", dryRun = false }) {
  return j("POST", "/api/contacts/import", { content, fileName, mode, dryRun });
}

export async function createVehicle(payload, context) { return j("POST","/api/vehicles",payload,undefined,context); }
