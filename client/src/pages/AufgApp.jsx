import {createLiveRefresh,subscribeOperationalRefresh} from "../utils/liveSocket.js";
import React, { useEffect, useMemo, useState, useCallback, useRef } from "react";
import {
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragOverlay,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";

import AufgDroppableColumn from "../components/AufgDroppableColumn.jsx";
import AufgAddModal from "../components/AufgAddModal.jsx";
import AufgInfoModal from "../components/AufgInfoModal.jsx";
import AufgSortableCard from "../components/AufgSortableCard.jsx";
import TaskProtocolModal from "../components/TaskProtocolModal.jsx";
import SituationAnalysisPanel from "../components/SituationAnalysisPanel.jsx";
import AnalysisStatusProvider from "../context/AnalysisStatusContext.jsx";
import { initRolePolicy, canEditAppForRole, getAllRoles, hasRole } from "../auth/roleUtils.js";
import { playGong } from "../sound"; // gleicher Sound wie im Einsatz-Kanban
import { userIdentifiers, isCreatedByUser, newForeignIds } from "../utils/soundRules.js";
import { fetchBoard } from "../api.js";
import { attachOperationalScope, operationalHeaders, withOperationalRevision, sameOperationalScope } from "../utils/operationalScope.js";
import { forbiddenError, notifyForbidden } from "../../forbidden.js";

// Fehlertext des Servers übernehmen (z. B. „Stab beendet: … Aufgaben sind abgeschlossen …“)
// statt nur „HTTP 409“ anzuzeigen. Fällt auf den Statuscode zurück, wenn kein JSON kommt.
async function responseError(res) {
  const data = await res.json().catch(() => null);
  const message = typeof data?.error === "string" && data.error.trim() ? data.error
    : typeof data?.message === "string" && data.message.trim() ? data.message : `HTTP ${res.status}`;
  const error = new Error(message);
  error.status = res.status;
  return error;
}
import { ensureValidDueOffset, getFallbackDueOffsetMinutes } from "../utils/defaultDueOffset.js";
import CornerHelpLogout from "../components/CornerHelpLogout.jsx";
import { getNavButtons } from "../utils/navTargets.js";
import UnreadProtocolIndicator from "../components/UnreadProtocolIndicator.jsx";
import WeatherAlertIndicator from "../components/WeatherAlertIndicator.jsx"; // Wetter: Warnhinweis
import useOnlineRoles from "../hooks/useOnlineRoles.js";
import useSimulationStatus from "../hooks/useSimulationStatus.js";
import SimulationActiveIcon from "../components/SimulationActiveIcon.jsx";

const STATUS = { NEW: "Neu", IN_PROGRESS: "In Bearbeitung", DONE: "Erledigt" };
const COLS = [STATUS.NEW, STATUS.IN_PROGRESS, STATUS.DONE];
const INCIDENT_STATUS_KEYS = ["neu", "in-bearbeitung", "erledigt"];
const FALLBACK_DUE_OFFSET_MINUTES = getFallbackDueOffsetMinutes();
const PRIMARY_ROLE_SWITCH_IDS = ["LTSTB", "LTSTBSTV"];
const FALLBACK_SWITCH_ROLE_ID = "S3";
const PROTOCOL_PREFILL_SOURCE = "task-card";
// Menü rechts unten: gemeinsame Liste (utils/navTargets.js), damit "@" und "D" auch hier erscheinen


const normalizeDefaultDueOffset = (value) => ensureValidDueOffset(value);

const normalizeProtocolId = (value) => {
  if (value == null) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  if (/^\d+$/.test(raw)) {
    const normalized = String(Number(raw));
    return normalized === "0" ? "0" : normalized;
  }
  return raw;
};

const normalizeProtocolIds = (values) => {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const id = normalizeProtocolId(value);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
};

const sanitizeProtocolEntry = (entry) => {
  if (!entry) return null;
  const nr = normalizeProtocolId(entry.nr ?? entry.id ?? entry.value);
  if (!nr) return null;
  const detail = { nr };
  const assign = (key, sourceKey) => {
    const val = entry[key] ?? (sourceKey ? entry[sourceKey] : undefined);
    if (val == null) return;
    const text = String(val).trim();
    if (text) detail[key] = text;
  };
  assign("title");
  assign("information");
  assign("infoTyp");
  assign("datum");
  assign("zeit");
  assign("anvon");
  return detail;
};

const sanitizeProtocolEntries = (entries) => {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const detail = sanitizeProtocolEntry(entry);
    if (!detail || seen.has(detail.nr)) continue;
    seen.add(detail.nr);
    out.push(detail);
  }
  return out;
};

const createEmptyIncidentIndex = () => ({ options: [], map: new Map() });

function buildIncidentIndex(board) {
  const options = [];
  const map = new Map();
  if (board?.columns && typeof board.columns === "object") {
    const handled = new Set();
    const orderedKeys = [
      ...INCIDENT_STATUS_KEYS,
      ...Object.keys(board.columns).filter((key) => !INCIDENT_STATUS_KEYS.includes(key)),
    ];
    for (const key of orderedKeys) {
      if (!board.columns[key] || handled.has(key)) continue;
      handled.add(key);
      const col = board.columns[key];
      const statusName = col?.name || key;
      const items = Array.isArray(col?.items) ? col.items : [];
      for (const card of items) {
        const id = String(card?.id ?? "").trim();
        if (!id) continue;
        const labelParts = [];
        if (card?.content) labelParts.push(String(card.content));
        if (card?.ort) labelParts.push(String(card.ort));
        const label = labelParts.length ? labelParts.join(" — ") : `#${id}`;
        const info = {
          id,
          label,
          statusKey: key,
          statusName,
          content: card?.content ?? "",
          ort: card?.ort ?? "",
        };
        map.set(id, info);
        options.push(info);
      }
    }
  }
  return { options, map };
}


const norm = (s) =>
  String(s ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const buildProtocolDescription = (item) => {
  if (!item) return "";
  const parts = [];
  const title = String(item.title ?? "").trim();
  const desc = String(item.desc ?? "").trim();
  const responsible = String(item.responsible ?? "").trim();
  if (title) parts.push(title);
  if (desc) parts.push(desc);
  if (responsible) parts.push(`Verantwortlich: ${responsible}`);
  return parts.join("\n\n").trim();
};

function getCurrentUser() {
  try {
    const w = typeof window !== "undefined" ? window : {};
    const ls = w.localStorage;
    const cands = [
      () => w.__APP_AUTH__?.user,
      () => w.__USER__,
      () => (ls && JSON.parse(ls.getItem("auth.user") || "null")) || null,
      () => (ls && JSON.parse(ls.getItem("user") || "null")) || null,
    ];
    for (const f of cands) { const u = f?.(); if (u) return u; }
  } catch {}
  return null;
}

function getPrimaryRoleId(user) {
  if (!user) return null;
  if (typeof user.role === "string") return user.role.trim().toUpperCase();
  if (user.role && typeof user.role.id === "string") return user.role.id.trim().toUpperCase();
  if (Array.isArray(user.roles) && user.roles.length) {
    const r = user.roles[0];
    if (typeof r === "string") return r.trim().toUpperCase();
    if (r && typeof r.id === "string") return r.id.trim().toUpperCase();
  }
  return null;
}

function getUserRoleIds(user) {
  if (!user) return [];
  const ids = new Set();
  const add = (value) => {
    if (!value) return;
    const normalized = String(value).trim().toUpperCase();
    if (normalized) ids.add(normalized);
  };
  if (typeof user.role === "string") {
    add(user.role);
  } else if (user.role && typeof user.role.id === "string") {
    add(user.role.id);
  }
  if (Array.isArray(user.roles)) {
    for (const entry of user.roles) {
      if (typeof entry === "string") add(entry);
      else if (entry && typeof entry.id === "string") add(entry.id);
    }
  }
  return [...ids];
}

const uuid = () => (crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
const roleQuery = (roleId) => (roleId ? `?role=${encodeURIComponent(roleId)}` : "");
const roleHeaders = (roleId) => (roleId ? { "X-Role-Id": roleId } : {});

function nextStatus(s) {
  if (s === STATUS.NEW) return STATUS.IN_PROGRESS;
  if (s === STATUS.IN_PROGRESS) return STATUS.DONE;
  return STATUS.DONE;
}

export default function AufgApp({embeddedRole=null,sharedBoard=null,sharedSimulation=null,sharedOnlineRoles=null}={}) {
  const [items, setItems] = useState([]);
  // Nur manuell aufgeklappte Aufgaben merken; alle anderen sind standardmäßig kompakt.
  const [expandedTaskIds, setExpandedTaskIds] = useState(() => new Set());
  const toggleTaskCollapsed = useCallback((id) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(String(id))) next.delete(String(id));
      else next.add(String(id));
      return next;
    });
  }, []);
  const boardContext = useRef(null);
  const [boardLoadedRole,setBoardLoadedRole] = useState(null);
  const createContext = useRef(null);
  const dragContext = useRef(null);
  const loadSequence = useRef(0);
  const [incidentIndex, setIncidentIndex] = useState(() => createEmptyIncidentIndex());
  const [protocolOptions, setProtocolOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [filterEinsatz, setFilterEinsatz] = useState("");
  const [addOpen, setAddOpen] = useState(false);  // Popup initial auf false setzen
  const [protocolModalOpen, setProtocolModalOpen] = useState(false);
  const [protocolModalMode, setProtocolModalMode] = useState("create");
  const [protocolEditNr, setProtocolEditNr] = useState(null);
  const [protocolEditScope, setProtocolEditScope] = useState(null);
  const [protocolPrefillPayload, setProtocolPrefillPayload] = useState(null);
  const [activeItem, setActiveItem] = useState(null);
  const [aufgabenConfig, setAufgabenConfig] = useState(() => ({
    defaultDueOffsetMinutes: FALLBACK_DUE_OFFSET_MINUTES,
  }));
  const ownSimulation = useSimulationStatus({enabled:!embeddedRole});
  const simulationStatus=sharedSimulation??ownSimulation;
  const simulationActive = simulationStatus.running || simulationStatus.paused;


  const user = getCurrentUser();
  const primaryRoleId = useMemo(() => getPrimaryRoleId(user), [user]);
  const userRoleIds = useMemo(() => getUserRoleIds(user), [user]);
  const userRoleIdSet = useMemo(() => new Set(userRoleIds), [userRoleIds]);
  const [roleId, setRoleId] = useState(() => embeddedRole || primaryRoleId || "");
  const currentRole = useRef(roleId);currentRole.current=roleId;
  const roleSelectionManualRef = useRef(false);
  const prevPrimaryRoleRef = useRef(primaryRoleId);
  const [roleOptions, setRoleOptions] = useState([]);
  // Kein verzögertes Edit-Flag beim Rollenwechsel: dieselbe Rolle wie in den API-Aufrufen.
  const allowEdit = roleOptions.some(opt => opt.id === roleId) &&
    canEditAppForRole("aufgabenboard", roleId, user);
  // Opening a new command requires a snapshot for this exact role. The role
  // policy can arrive before the board response; never capture a null scope.
  const canCreate = allowEdit && boardLoadedRole === roleId;
  const { roles: ownOnlineRoles } = useOnlineRoles({enabled:!embeddedRole});
  const onlineRoles=sharedOnlineRoles??ownOnlineRoles;
  const ltStbOnline = useMemo(
    () => onlineRoles.some((roleId) => roleId === "LTSTB" || roleId === "LTSTBSTV"),
    [onlineRoles]
  );
  // Match the server's pre-existing read-only override for the primary leader
  // or S3 when the leaders are offline. Foreign boards never gain edit rights.
  const canReadForeignBoards = !embeddedRole && (PRIMARY_ROLE_SWITCH_IDS.includes(primaryRoleId) || (primaryRoleId === FALLBACK_SWITCH_ROLE_ID && !ltStbOnline));
  const hasMultipleRoles = userRoleIds.length > 1;
  const canSwitchRoles = useMemo(() => {
    if (embeddedRole) return false;
    if (hasMultipleRoles) return true;
    if (PRIMARY_ROLE_SWITCH_IDS.some((id) => hasRole(id, user))) return true;
    if (!ltStbOnline && hasRole(FALLBACK_SWITCH_ROLE_ID, user)) return true;
    return false;
  }, [user, ltStbOnline, hasMultipleRoles,embeddedRole]);
  const roleSelectOptions = roleOptions;
  const [freshIds, setFreshIds] = useState(new Set());
  const prevIdsRef = useRef(new Set());
  const myCreatedIdsRef = useRef(new Set());

  const mapTaskItem = useCallback((src) => {
    if (!src) return null;
    const statusInput = src.status;
    const status = [STATUS.NEW, STATUS.IN_PROGRESS, STATUS.DONE].includes(statusInput)
      ? statusInput
      : (() => {
          const str = typeof statusInput === "string" ? statusInput.toLowerCase() : "";
          if (str.startsWith("in")) return STATUS.IN_PROGRESS;
          if (str.startsWith("erled")) return STATUS.DONE;
          return STATUS.NEW;
        })();
    const linkedProtocols = sanitizeProtocolEntries(src.linkedProtocols ?? src.meta?.linkedProtocols ?? []);
    const linkedProtocolNrs = normalizeProtocolIds(
      src.linkedProtocolNrs ?? src.meta?.linkedProtocolNrs ?? linkedProtocols.map((entry) => entry.nr)
    );
    const incidentId = src.relatedIncidentId != null && src.relatedIncidentId !== ""
      ? String(src.relatedIncidentId)
      : null;
    return {
      id: src.id ?? src._id ?? src.key ?? uuid(),
      revision: src.revision,
      operationalScope: src.operationalScope,
      boardRole: src.boardRole,
      clientId: src.clientId ?? null,
      title: src.title ?? src.name ?? "Aufgabe",
      type: src.type ?? src.category ?? "",
      status,
      responsible: src.responsible ?? src.verantwortlich ?? "",
      desc: src.desc ?? src.beschreibung ?? "",
      dueAt: src.dueAt ?? src.due_at ?? src.deadline ?? src.frist ?? null,
      createdAt: src.createdAt ?? null,
      updatedAt: src.updatedAt ?? null,
      meta: src.meta ?? {},
      originProtocolNr: src.originProtocolNr ?? null,
      createdBy: src.createdBy ?? null,
      relatedIncidentId: incidentId,
      incidentTitle: src.incidentTitle ?? null,
      linkedProtocolNrs,
      linkedProtocols,
    };
  }, []);

  const loadIncidents = useCallback(async (signal = null) => {
    if (signal?.aborted || embeddedRole) return;
    try {
      const data = await fetchBoard();
      if (signal?.aborted) return;
      setIncidentIndex(buildIncidentIndex(data));
    } catch (_e) {
      if (signal?.aborted) return;
      // Bei Fehler Index beibehalten – Board ist optional für Aufgabenverwaltung
    }
  }, [embeddedRole]);
  useEffect(()=>{if(embeddedRole) setIncidentIndex(buildIncidentIndex(sharedBoard));},[embeddedRole,sharedBoard]);

  const loadProtocols = useCallback(async (signal = null) => {
    if (!roleId) {
      setProtocolOptions([]);
      return;
    }
    try {
      const res = await fetch(`/api/aufgaben/protocols${roleQuery(roleId)}`, {
        cache: "no-store",
        headers: { ...roleHeaders(roleId) },
        signal,
      });
      if (!res.ok) {
        if (res.status === 403) {
          notifyForbidden();
          setProtocolOptions([]);
          return;
        }
        throw await responseError(res);
      }
      const data = await res.json();
      if (signal?.aborted) return;
      const rawItems = Array.isArray(data?.items) ? data.items : [];
      const seen = new Set();
      const normalized = [];
      for (const entry of rawItems) {
        const detail = sanitizeProtocolEntry(entry) || {};
        const nr = detail.nr || normalizeProtocolId(entry?.nr ?? entry?.id ?? entry?.value);
        if (!nr || seen.has(nr)) continue;
        seen.add(nr);
        normalized.push({
          nr,
          title: detail.title ?? entry?.title ?? null,
          infoTyp: detail.infoTyp ?? entry?.infoTyp ?? null,
          datum: detail.datum ?? entry?.datum ?? null,
          zeit: detail.zeit ?? entry?.zeit ?? null,
          anvon: detail.anvon ?? entry?.anvon ?? null,
          information: detail.information ?? entry?.information ?? null,
        });
      }
      normalized.sort((a, b) => {
        const aNum = Number(a.nr);
        const bNum = Number(b.nr);
        if (Number.isFinite(aNum) && Number.isFinite(bNum)) return bNum - aNum;
        return String(b.nr).localeCompare(String(a.nr), "de", { numeric: true });
      });
      setProtocolOptions(normalized);
    } catch (err) {
      if (signal?.aborted || err?.name === "AbortError") return;
      setProtocolOptions([]);
    }
  }, [roleId]);

  // Rollen-Policy laden und zulässige Rollen bestimmen
  useEffect(() => {
    let alive = true;
    (async () => {
      await initRolePolicy();
      if (!alive) return;
      const opts = getAllRoles();
      const filtered = (opts || [])
        .filter((opt) => (userRoleIdSet.has(opt.id)||canReadForeignBoards)&&(!embeddedRole||opt.id===embeddedRole))
        .filter((opt) => {
          const level = String(opt?.apps?.aufgabenboard || "").toLowerCase();
          return level === "edit" || level === "view";
        })
        .map((opt) => ({ id: opt.id, label: opt.label || opt.id }));
      const sorted = [...filtered].sort((a, b) =>
        String(a?.label || a?.id || "").localeCompare(String(b?.label || b?.id || ""), "de", {
          sensitivity: "base",
        })
      );
      setRoleOptions(sorted);
    })();
    return () => { alive = false; };
  }, [user, userRoleIdSet,embeddedRole,canReadForeignBoards]);

  useEffect(() => {
    if (prevPrimaryRoleRef.current !== primaryRoleId) {
      prevPrimaryRoleRef.current = primaryRoleId;
      roleSelectionManualRef.current = false;
    }
    if (!roleSelectionManualRef.current) {
      setRoleId(embeddedRole || primaryRoleId || "");
    }
  }, [primaryRoleId,embeddedRole]);

  useEffect(() => {
    if (!roleOptions.length) {
      if (roleId) {
        roleSelectionManualRef.current = false;
        setRoleId("");
      }
      return;
    }
    const exists = roleOptions.some((opt) => opt.id === roleId);
    if (!exists) {
      roleSelectionManualRef.current = false;
      const preferred = embeddedRole || primaryRoleId;
      setRoleId(roleOptions.find(opt => opt.id === preferred)?.id || roleOptions[0].id);
    }
  }, [roleOptions, roleId, primaryRoleId, embeddedRole]);

  const handleRoleChange = useCallback((event) => {
    if (!canSwitchRoles) {
      event?.preventDefault?.();
      return;
    }
    const value = String(event.target.value || "").trim().toUpperCase();
    roleSelectionManualRef.current = true;
    setRoleId(value);
  }, [canSwitchRoles]);

  useEffect(() => {
    if (!roleId) return undefined;
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/aufgaben/config${roleQuery(roleId)}`, {
          cache: "no-store",
          headers: roleHeaders(roleId),
        });
        if (!res.ok) {
          if (res.status === 403) throw forbiddenError();
          throw await responseError(res);
        }
        const data = await res.json();
        if (!active) return;
        setAufgabenConfig({
          defaultDueOffsetMinutes: normalizeDefaultDueOffset(data?.defaultDueOffsetMinutes),
        });
      } catch {
        if (!active) return;
        setAufgabenConfig((prev) => ({
          defaultDueOffsetMinutes: normalizeDefaultDueOffset(prev?.defaultDueOffsetMinutes),
        }));
      }
    })();
    return () => {
      active = false;
    };
  }, [roleId,addOpen]);



 useEffect(() => {
    const controller = new AbortController();
    void loadIncidents(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadIncidents]);

  useEffect(() => {
    if (!roleId) {
      setProtocolOptions([]);
      return;
    }
    const controller = new AbortController();
    void loadProtocols(controller.signal);
    return () => controller.abort();
  }, [roleId, loadProtocols]);

  useEffect(() => {
    if (!activeItem) return;
    const controller = new AbortController();
    void loadProtocols(controller.signal);
    return () => controller.abort();
  }, [activeItem?.id, loadProtocols]);

  // Zentraler Timer-Tick für DueState-Berechnung in Karten (1 Timer statt n Timer)
  const [dueTick, setDueTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setDueTick(c => c + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  // DnD
  const [draggingItem, setDraggingItem] = useState(null);
  const [overColId, setOverColId] = useState(null);
  const originColRef = useRef(null);
  const lastOverRef = useRef(null);
  const dragTimestampRef = useRef(0); // Polling-Sperre nach Drag
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } })
  );

  // ---- Laden (rollen-spezifisch)
  const initialLoadRef = useRef(true);

  async function load() {
    if(roleId!==currentRole.current)return;
    if (!roleId) { setError("Keine Rolle gefunden – bitte anmelden."); setItems([]); return; }
    const seq = ++loadSequence.current;
    setLoading(true); setError("");
    try {
      const res = await fetch(`/api/aufgaben${roleQuery(roleId)}`, { cache: "no-store", headers: roleHeaders(roleId) });
      if (!res.ok) {
        if (res.status === 403) throw forbiddenError();
        throw await responseError(res);
      }
      const data = attachOperationalScope(await res.json(), res.headers);
      if(seq!==loadSequence.current||roleId!==currentRole.current)return;
      boardContext.current = {operationalScope:data.operationalScope,boardRole:roleId};
      setBoardLoadedRole(roleId);
      const arr = Array.isArray(data?.items) ? data.items : [];
      const mapped = arr
        .map((x) => mapTaskItem({...x,boardRole:roleId}))
        .filter((item) => item);
      setItems(mapped);

      try {
        const ids = new Set(mapped.map((x) => String(x.id)));
        // Ton/Markierung nur für neue Aufgaben, die nicht der angemeldete Benutzer angelegt hat
        // (in diesem Tab: myCreatedIdsRef; in anderen Tabs/Geräten: createdBy). Erstes Laden: nie.
        const myIds = userIdentifiers(user);
        const toPulse = newForeignIds(
          initialLoadRef.current ? null : prevIdsRef.current,
          mapped,
          (x) => x.id,
          (x) => myCreatedIdsRef.current.has(String(x.id)) || isCreatedByUser(x.createdBy, myIds)
        );

        if (toPulse.length) {
          setFreshIds(new Set(toPulse));
          try { await playGong(); } catch {}
          setTimeout(() => setFreshIds(new Set()), 9000);
        }

        prevIdsRef.current = ids;
        initialLoadRef.current = false;
      } catch {}
    } catch (e) { setError(String(e?.message || e)); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    loadSequence.current++;
    boardContext.current = null;
    setBoardLoadedRole(null);
    setItems([]);setActiveItem(null);setAddOpen(false);
    prevIdsRef.current = new Set();
    initialLoadRef.current = true;
    setFreshIds(new Set());
    void load();
  }, [roleId]);
  
  // Role-board refreshes are serialized; the event carries no role data.
  // Server-side authorization still applies to every refreshed snapshot.
  const liveLoadRef=useRef(load),liveLoadingRef=useRef(loading);
  liveLoadRef.current=load;liveLoadingRef.current=loading;
  useEffect(()=>{
    if(!roleId)return;
    const controller=new AbortController();
    const refresh=createLiveRefresh(async()=>{
      if(controller.signal.aborted)return;
      await Promise.all([liveLoadRef.current(),loadIncidents(controller.signal),loadProtocols(controller.signal)]);
    },{defer:()=>Math.max(liveLoadingRef.current?250:0,5000-(Date.now()-dragTimestampRef.current))});
    const unsubscribe=subscribeOperationalRefresh(()=>refresh.request());
    const timer=setInterval(()=>refresh.request(),30_000);
    return()=>{controller.abort();refresh.close();unsubscribe();clearInterval(timer);};
  },[roleId,loadIncidents,loadProtocols]);

  const updateItemOnServer = useCallback(async (patch, context) => {
    if(context?.boardRole!==roleId)throw new Error("Rollenboard wurde gewechselt.");
    const res = await fetch(`/api/aufgaben/${encodeURIComponent(patch.id)}/edit${roleQuery(roleId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...roleHeaders(roleId), ...operationalHeaders(context) },
      credentials: "include",
      body: JSON.stringify(withOperationalRevision(patch,context)),
    });
    if (!res.ok) {
      if (res.status === 403) throw forbiddenError();
      throw await responseError(res);
    }
    const j = attachOperationalScope(await res.json(),res.headers);
    if (j?.item) return mapTaskItem({...j.item,boardRole:roleId});
    return null;
  }, [roleId, mapTaskItem]);

  const saveItemDetails = useCallback(async (patch) => {
    if (!allowEdit) throw forbiddenError();
    try {
      const updated = await updateItemOnServer(patch,activeItem);
      let normalizedResult = updated;
      setItems((prev) => {
        if(roleId!==currentRole.current||!sameOperationalScope(activeItem,boardContext.current))return prev;
        const existing = prev.find((x) => x.id === patch.id);
        const nextItem = normalizedResult || mapTaskItem({ ...(existing || {}), ...patch });
        if (!nextItem) return prev;
        normalizedResult = nextItem;
        return prev.map((x) => (x.id === nextItem.id ? nextItem : x));
      });
      setActiveItem((prev) => {
        if (!prev || prev.id !== patch.id) return prev;
        return normalizedResult || prev;
      });
    } catch (e) {
      setError(String(e?.message || e));
      throw e;
    }
  }, [updateItemOnServer, mapTaskItem, allowEdit, activeItem, roleId]);

  const stopRepeat=async item=>{
    if(item?.boardRole!==roleId||!sameOperationalScope(item,boardContext.current))throw Error("Rollenboard wurde gewechselt.");
    const res=await fetch(`/api/aufgaben/${encodeURIComponent(item.id)}/stop-repeat${roleQuery(roleId)}`,{
      method:"POST",credentials:"include",headers:{"Content-Type":"application/json",...roleHeaders(roleId),...operationalHeaders(item)},
      body:JSON.stringify(withOperationalRevision({},item))
    });
    if(!res.ok)throw await responseError(res);
    const data=attachOperationalScope(await res.json(),res.headers);
    if(roleId===currentRole.current&&sameOperationalScope(item,boardContext.current)){
      const updated=mapTaskItem({...data.item,operationalScope:data.operationalScope??item.operationalScope,boardRole:roleId});
      setItems(prev=>prev.map(x=>x.id===updated.id?updated:x));
      setActiveItem(prev=>prev?.id===updated.id?updated:prev);
    }
  };

  // ---- Persist-Helper: Reorder (DnD) & Status (Pfeil)
  async function persistReorder({ id, toStatus, beforeId, context }) {
    if(context?.boardRole!==roleId)return false;
    try {
      const r = await fetch(`/api/aufgaben/reorder${roleQuery(roleId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...roleHeaders(roleId), ...operationalHeaders(context) },
        body: JSON.stringify(withOperationalRevision({ id, toStatus, beforeId, role: roleId },context)),
      });
      if (r.status === 403) { notifyForbidden(); return false; }
      return r.ok;
    } catch { return false; }
  }
  async function persistStatus({ id, toStatus, context }) {
    if(context?.boardRole!==roleId)return false;
    try {
      const r = await fetch(`/api/aufgaben/${encodeURIComponent(id)}/status${roleQuery(roleId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...roleHeaders(roleId), ...operationalHeaders(context) },
        body: JSON.stringify(withOperationalRevision({ toStatus, role: roleId },context)),
      });
      if (r.status === 403) { notifyForbidden(); return false; }
      return r.ok;
    } catch { return false; }
  }

  // ---- EINZIGER Create-POST (Modal postet nicht selbst)
  async function createItemOnServer(payload) {
    const context = createContext.current;
    if(context?.boardRole!==roleId)throw new Error("Rollenboard wurde gewechselt.");
    const clientId = uuid();
    const incidentIdRaw = payload?.relatedIncidentId != null ? String(payload.relatedIncidentId).trim() : "";
    const incidentId = incidentIdRaw || null;
    const incidentInfo = incidentId ? incidentIndex.map.get?.(String(incidentId)) : null;
    const incidentTitle = (() => {
      const fromPayload = payload?.incidentTitle != null ? String(payload.incidentTitle).trim() : "";
      if (fromPayload) return fromPayload;
      if (incidentInfo?.label) return incidentInfo.label;
      return null;
    })();
    const body = {
      title: payload?.title ?? "Aufgabe",
      type: payload?.type ?? "",
      responsible: payload?.responsible ?? "",
      desc: payload?.desc ?? "",
      dueAt: payload?.dueAt ?? null,
      useDefaultDueAt:payload?.useDefaultDueAt===true,
      relatedIncidentId: incidentId,
      incidentTitle,
      status: STATUS.NEW,
      role: roleId,
      clientId,
    };
    const res = await fetch(`/api/aufgaben${roleQuery(roleId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...roleHeaders(roleId), ...operationalHeaders(context) },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      if (res.status === 403) throw forbiddenError();
      throw await responseError(res);
    }
    const json = attachOperationalScope(await res.json(),res.headers);
    const rawItem = json?.item || body;
    const normalized = mapTaskItem({...rawItem,boardRole:roleId});
    if (normalized?.id) myCreatedIdsRef.current.add(String(normalized.id));
    return normalized;
  }

  // ---- Filter + Spalten (wie _old)
  const protocolLookup = useMemo(() => {
    const map = new Map();
    for (const entry of protocolOptions) {
      const nr = normalizeProtocolId(entry?.nr ?? entry?.id ?? entry?.value);
      if (!nr) continue;
      map.set(nr, { ...entry, nr });
    }
    return map;
  }, [protocolOptions]);

  const filtered = useMemo(() => {
    const q = norm(filter);
    const incidentFilter = filterEinsatz ? String(filterEinsatz) : "";
    return items.filter((x) => {
      if (incidentFilter && String(x?.relatedIncidentId ?? "") !== incidentFilter) return false;
      if (!q) return true;
      const haystack = [x.title, x.type, x.responsible, x.desc, x.incidentTitle]
        .filter(Boolean)
        .map((s) => norm(s));
      return haystack.some((s) => s.includes(q));
    });
  }, [items, filter, filterEinsatz]);

  const lists = useMemo(() => ({
    [STATUS.NEW]:         filtered.filter(x => (x.status || STATUS.NEW) === STATUS.NEW),
    [STATUS.IN_PROGRESS]: filtered.filter(x => x.status === STATUS.IN_PROGRESS),
    [STATUS.DONE]:        filtered.filter(x => x.status === STATUS.DONE),
  }), [filtered]);

  const incidentFilterOptions = useMemo(() => {
    const base = (incidentIndex.options || []).map((opt) => ({
      id: String(opt.id),
      label: opt.label || `#${opt.id}`,
      statusName: opt.statusName || opt.statusLabel || "",
    }));
    const seen = new Set(base.map((opt) => opt.id));
    const extras = [];
    for (const it of items) {
      const id = it?.relatedIncidentId ? String(it.relatedIncidentId) : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      extras.push({
        id,
        label: it.incidentTitle || `#${id}`,
        statusName: "",
      });
    }
    return [...base, ...extras].sort((a, b) =>
      a.label.localeCompare(b.label, "de", { sensitivity: "base" })
    );
  }, [incidentIndex.options, items]);

  useEffect(() => {
    if (!activeItem) return;
    const updated = items.find((x) => x.id === activeItem.id);
    if (updated && updated !== activeItem) {
      setActiveItem(updated);
    }
  }, [items, activeItem]);

  const listIds = useMemo(() => ({
    [STATUS.NEW]:         lists[STATUS.NEW].map(x => x.id),
    [STATUS.IN_PROGRESS]: lists[STATUS.IN_PROGRESS].map(x => x.id),
    [STATUS.DONE]:        lists[STATUS.DONE].map(x => x.id),
  }), [lists]);

  const getColByItemId = useCallback((id) => {
    if (!id) return null;
    if (listIds[STATUS.NEW].includes(id)) return STATUS.NEW;
    if (listIds[STATUS.IN_PROGRESS].includes(id)) return STATUS.IN_PROGRESS;
    if (listIds[STATUS.DONE].includes(id)) return STATUS.DONE;
    return null;
  }, [listIds]);

  const confirmDoneTransition = useCallback(() => window.confirm("Sind sie sicher?"), []);

  const handleAddOpen = () => {
    if (!canCreate || boardContext.current?.boardRole!==roleId) return;
    createContext.current = boardContext.current;
    setAddOpen(true); // Öffnet das "Neu"-Modal
  };
  const handleModalClose = () => {
    setAddOpen(false); // Schließt das „Neu“-Modal
  };
  useEffect(() => {
    if (!allowEdit && addOpen) {
      setAddOpen(false);
    }
  }, [allowEdit, addOpen]);
  const handleShowInfo = useCallback((item) => {
    if (!item) return;
    const found = items.find((x) => x.id === item.id);
    setActiveItem(found || item);
  }, [items]);
  const handleCreateProtocol = useCallback((item) => {
    if (!item) return;
    // Collect all linked protocol nrs (origin + linkedProtocolNrs)
    const allLinked = new Set();
    const originNr = normalizeProtocolId(item?.originProtocolNr);
    if (originNr) allLinked.add(originNr);
    for (const n of normalizeProtocolIds(item?.linkedProtocolNrs ?? [])) {
      if (n) allLinked.add(n);
    }
    // If exactly 1 linked protocol, auto-set originProtocolNr for the "zu" field
    const linkedArray = [...allLinked];
    const autoOriginNr = linkedArray.length === 1 ? linkedArray[0] : null;
    const payload = {
      source: PROTOCOL_PREFILL_SOURCE,
      description: buildProtocolDescription(item),
      title: String(item?.title ?? "").trim() || null,
      taskId: item?.id ?? null,
      createdAt: item?.createdAt ?? null,
      originProtocolNr: autoOriginNr || null,
      creatorRoleId: roleId || null,
      operationalScope: item.operationalScope,
    };
    setProtocolModalMode("create");
    setProtocolEditNr(null);
    setProtocolPrefillPayload(payload);
    setProtocolModalOpen(true);
  }, [roleId]);

  const handleOpenProtocol = useCallback((nr) => {
    const normalized = normalizeProtocolId(nr);
    if (!normalized) return;
    setActiveItem(null);
    setProtocolModalMode("edit");
    setProtocolEditScope(boardContext.current?.operationalScope??null);
    setProtocolEditNr(normalized);
    setProtocolPrefillPayload(null);
    setProtocolModalOpen(true);
  }, []);

  // ---- Task-Delete mit 409-Handling ----
  const handleDeleteTask = useCallback(async (item) => {
    if (!item?.id || !roleId) return;
    if (!window.confirm(`Aufgabe "${item.title || "Aufgabe"}" wirklich loeschen?`)) return;
    try {
      const res = await fetch(
        `/api/aufgaben/${encodeURIComponent(roleId)}/${encodeURIComponent(item.id)}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { "Content-Type":"application/json", ...roleHeaders(roleId), ...operationalHeaders(item) },
          body: JSON.stringify(withOperationalRevision({},item)),
        }
      );
      if (res.status === 409) {
        const data = await res.json().catch(() => null);
        const status = data?.status;
        window.alert(status ? `Loeschen nur bei Status "Neu" moeglich (aktuell: ${status}).` : data?.error || "Aufgabe wurde bereits geändert.");
        return;
      }
      if (!res.ok) {
        if (res.status === 403) { notifyForbidden(); return; }
        throw await responseError(res);
      }
      if(roleId!==currentRole.current||!sameOperationalScope(item,boardContext.current))return;
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setActiveItem(null);
    } catch (e) {
      setError(String(e?.message || e));
    }
  }, [roleId]);
  // ---- Pfeil „Weiter→“ → jetzt dedizierter Status-Endpunkt
  const advance = useCallback((item) => {
     if (!allowEdit) return;     // read-only blocken
        const to = nextStatus(item?.status || STATUS.NEW);
    if (to === item?.status) return;
    if (to === STATUS.DONE && item?.status !== STATUS.DONE && !confirmDoneTransition()) {
      return;
    }
    setItems(prev => prev.map(x => x.id === item.id ? { ...x, status: to } : x));
    void persistStatus({ id: item.id, toStatus: to, context:item }).then(()=>load());
   }, [allowEdit, confirmDoneTransition, roleId]);

  // ---- DnD (wie _old)
  const onDragStart = useCallback(({ active }) => {
	if (!allowEdit) return;
    const id = active?.id;
    originColRef.current = getColByItemId(id);
    dragContext.current = items.find(x => x.id === id) || null;
    setDraggingItem(dragContext.current);
  }, [items, getColByItemId, allowEdit]);

  const onDragOver = useCallback(({ over }) => {
    if (!over) { setOverColId(null); return; }
    lastOverRef.current = over.id;
    const oid = over.id;
    const toCol = COLS.includes(oid) ? oid : getColByItemId(oid);
    setOverColId(toCol || null);
  }, [getColByItemId]);

  const onDragEnd = useCallback(({ active, over }) => {
    if (!allowEdit) return;
        setDraggingItem(null); setOverColId(null);
    const dropId = over?.id ?? lastOverRef.current; if (!dropId) return;

    const activeId = active.id;
    const context = dragContext.current;dragContext.current=null;
    if(!sameOperationalScope(context,boardContext.current)||context?.boardRole!==roleId)return;
    const fromCol = originColRef.current || getColByItemId(activeId);
    let toCol = COLS.includes(dropId) ? dropId : getColByItemId(dropId) || fromCol;
    if (!fromCol || !toCol) return;

    if (fromCol !== toCol) {
      if (toCol === STATUS.DONE && fromCol !== STATUS.DONE && !confirmDoneTransition()) {
        originColRef.current = null; lastOverRef.current = null; return;
      }
      const beforeId = COLS.includes(dropId) ? null : dropId;
      setItems(prev => prev.map(x => x.id === activeId ? { ...x, status: toCol } : x));
      dragTimestampRef.current = Date.now();
      void persistReorder({ id: activeId, toStatus: toCol, beforeId, context }).then(()=>load());
      originColRef.current = null; lastOverRef.current = null; return;
    }

    const curList = lists[toCol];
    const oldIndex = curList.findIndex(x => x.id === activeId);
    let newIndex, beforeId = null;
    if (COLS.includes(dropId)) newIndex = curList.length - 1;
    else {
      const overIndex = curList.findIndex(x => x.id === dropId);
      newIndex = overIndex < 0 ? curList.length - 1 : overIndex;
      beforeId = curList[newIndex]?.id ?? null;
    }

    if (oldIndex !== -1 && newIndex !== -1 && oldIndex !== newIndex) {
      const reordered = arrayMove(curList, oldIndex, newIndex);
      setItems(prev => {
        const others = prev.filter(x => x.status !== toCol);
        return [...others, ...reordered];
      });
      dragTimestampRef.current = Date.now();
      void persistReorder({ id: activeId, toStatus: toCol, beforeId, context }).then(()=>load());
    }
    originColRef.current = null; lastOverRef.current = null;
  }, [getColByItemId, lists, allowEdit, confirmDoneTransition, roleId]);

  return (
    <div className={embeddedRole?"flex flex-col flex-1 min-h-0 p-2":"p-5 floating-actions-safe-area"}>
      {!embeddedRole&&<CornerHelpLogout
        helpHref="/Hilfe_Aufgabenboard.pdf"
        helpTitle="Hilfe – Aufgabenboard"
        onAdd={allowEdit ? handleAddOpen : undefined}
        addDisabled={!canCreate}
        addTitle={allowEdit ? "Aufgabe anlegen" : "Keine Berechtigung"}
        navButtons={getNavButtons("aufgaben", hasRole("Admin", user))}
      />}
      <header className={embeddedRole?"aufg-header mb-2 flex flex-col gap-1 shrink-0":"aufg-header mb-5 flex flex-col gap-3"}>
        <div className="flex flex-wrap items-center gap-4 w-full">
          <div className="flex items-center gap-4">
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
              {simulationActive && <SimulationActiveIcon className="h-5 w-5" />}
              <span>Aufgaben</span>
            </h1>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">Rolle</span>
              <select
                value={roleId}
                onChange={handleRoleChange}
                className="role-selector"
                disabled={!roleSelectOptions.length || !canSwitchRoles}
                aria-label="Rolle auswaehlen"
                title={
                  !canSwitchRoles
                    ? ltStbOnline
                      ? "Nur LtStb oder LtStbStv duerfen Rollen wechseln"
                      : "Nur LtStb oder LtStbStv duerfen Rollen wechseln – S3 nur, wenn LtStb abgemeldet"
                    : roleId
                      ? `Rolle ${roleId}`
                      : "Rolle auswaehlen"
                }
              >
                {roleSelectOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label || opt.id}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto md:ml-auto md:justify-end">
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Suche Titel / Typ / Verantwortlich..."
              className="search-input w-full sm:w-64 md:w-72 lg:w-80 max-w-full"
            />
            {!embeddedRole&&<UnreadProtocolIndicator roleId={roleId} />}
            {/* Wetter: Warnungen als Hinweis/Ton im Stab */}
            {!embeddedRole&&<WeatherAlertIndicator />}
            {allowEdit && <button
              onClick={handleAddOpen}
              className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={!canCreate}
              title={!allowEdit ? "Keine Berechtigung (Aufgabenboard)" : !canCreate ? "Aufgabenboard wird geladen" : undefined}
            >
              + Neu
            </button>}
            {allowEdit && (
              <AufgAddModal
                open={addOpen}
                onClose={handleModalClose}
                incidentOptions={incidentIndex.options}
                defaultDueOffsetMinutes={aufgabenConfig.defaultDueOffsetMinutes}
                initialResponsible={roleId}
                onAdded={async (created) => {
                  try {
                    const saved = await createItemOnServer(created);
                    if (saved) {
                      myCreatedIdsRef.current.add(String(saved.id));
                      setItems((prev) => saved.boardRole===currentRole.current&&sameOperationalScope(saved,boardContext.current)?[saved,...prev]:prev);
                    }
                  } catch (e) {
                    setError(String(e?.message || e));
                  }
                }}
              />
            )}
            <button
              onClick={() => { void load(); void loadIncidents(); }}
              className="btn-secondary"
              disabled={loading}
            >
              {loading ? "Laedt..." : "Aktualisieren"}
            </button>
          </div>
        </div>
      </header>

      {error && (
        <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {error}
        </div>
      )}

      <DndContext
        sensors={allowEdit ? sensors : []}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={()=>{setDraggingItem(null);setOverColId(null);dragContext.current=null;originColRef.current=null;lastOverRef.current=null;}}
      >
        <div className={embeddedRole?"kanban-grid watermark-layer flex-1 min-h-0 grid-cols-3 gap-2":"kanban-grid watermark-layer"}>
          <div className={(embeddedRole?"min-h-0 flex flex-col ":"")+(overColId === STATUS.NEW ? "drag-over" : "")}>
            <AufgDroppableColumn
              id={STATUS.NEW}
              embedded={!!embeddedRole}
              title="Neu"
              count={lists[STATUS.NEW].length}
              itemIds={lists[STATUS.NEW].map(x=>x.id)}
            >
              {lists[STATUS.NEW].map((it) => (
                <AufgSortableCard
                  key={it.id}
                  item={it}
                  onAdvance={allowEdit ? advance : undefined}
                  onShowInfo={handleShowInfo}
                  isNew={freshIds.has(String(it.id))}
                  incidentLookup={incidentIndex.map}
                  onCreateProtocol={allowEdit ? handleCreateProtocol : undefined}
                  onOpenProtocol={handleOpenProtocol}
                  tick={dueTick}
                  collapsed={!expandedTaskIds.has(String(it.id))}
                  dragging={!!draggingItem}
                  onToggleCollapsed={toggleTaskCollapsed}
                />
              ))}
            </AufgDroppableColumn>
          </div>

          <div className={(embeddedRole?"min-h-0 flex flex-col ":"")+(overColId === STATUS.IN_PROGRESS ? "drag-over" : "")}>
            <AufgDroppableColumn
              id={STATUS.IN_PROGRESS}
              embedded={!!embeddedRole}
              title="In Bearbeitung"
              count={lists[STATUS.IN_PROGRESS].length}
              itemIds={lists[STATUS.IN_PROGRESS].map(x=>x.id)}
            >
              {lists[STATUS.IN_PROGRESS].map((it) => (
                <AufgSortableCard
                  key={it.id}
                  item={it}
                  onAdvance={allowEdit ? advance : undefined}
                  onShowInfo={handleShowInfo}
                  isNew={freshIds.has(String(it.id))}
                  incidentLookup={incidentIndex.map}
                  onCreateProtocol={allowEdit ? handleCreateProtocol : undefined}
                  onOpenProtocol={handleOpenProtocol}
                  tick={dueTick}
                  collapsed={!expandedTaskIds.has(String(it.id))}
                  dragging={!!draggingItem}
                  onToggleCollapsed={toggleTaskCollapsed}
                />
              ))}
            </AufgDroppableColumn>
          </div>

          <div className={(embeddedRole?"min-h-0 flex flex-col ":"")+(overColId === STATUS.DONE ? "drag-over" : "")}>
            <AufgDroppableColumn
              id={STATUS.DONE}
              embedded={!!embeddedRole}
              title="Erledigt"
              count={lists[STATUS.DONE].length}
              itemIds={lists[STATUS.DONE].map(x=>x.id)}
            >
              {lists[STATUS.DONE].map((it) => (
                <AufgSortableCard
                  key={it.id}
                  item={it}
                  onAdvance={allowEdit ? advance : undefined}
                  onShowInfo={handleShowInfo}
                  isNew={freshIds.has(String(it.id))}
                  incidentLookup={incidentIndex.map}
                  onCreateProtocol={allowEdit ? handleCreateProtocol : undefined}
                  onOpenProtocol={handleOpenProtocol}
                  tick={dueTick}
                  collapsed={!expandedTaskIds.has(String(it.id))}
                  dragging={!!draggingItem}
                  onToggleCollapsed={toggleTaskCollapsed}
                />
              ))}
            </AufgDroppableColumn>
          </div>
        </div>
        <DragOverlay dropAnimation={embeddedRole?null:undefined} style={embeddedRole?{pointerEvents:"none"}:undefined}>
          {draggingItem ? (
            <div className="drag-overlay rounded-2xl bg-white p-4 w-[300px]">
              {expandedTaskIds.has(String(draggingItem.id)) && <div className="text-[10px] text-slate-400 leading-4 font-medium mb-1">
                {draggingItem.createdAt ? new Date(draggingItem.createdAt).toLocaleString("de-AT", { timeZone: "Europe/Vienna", hour12: false }) : "\u2013"}
              </div>}
              <div className="font-bold text-sm text-slate-900 truncate">{draggingItem.title}</div>
              {expandedTaskIds.has(String(draggingItem.id)) && draggingItem.type && <span className="card-type-badge">{draggingItem.type}</span>}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      {activeItem ? (
        <AufgInfoModal
          open={!!activeItem}
          item={activeItem}
          onClose={() => setActiveItem(null)}
          onSave={saveItemDetails}
          canEdit={allowEdit}
          onStopRepeat={allowEdit||hasRole("LTSTB",user)||hasRole("LTSTBSTV",user)?stopRepeat:undefined}
          roleId={roleId}
          incidentOptions={incidentIndex.options}
          incidentLookup={incidentIndex.map}
          protocolOptions={protocolOptions}
          protocolLookup={protocolLookup}
          onCreateProtocol={allowEdit ? handleCreateProtocol : undefined}
          onOpenProtocol={handleOpenProtocol}
          onDelete={allowEdit ? handleDeleteTask : undefined}
        />
      ) : null}
      <TaskProtocolModal
        open={protocolModalOpen}
        mode={protocolModalMode}
        editNr={protocolEditNr}
        operationalInitialScope={protocolEditScope}
        payload={protocolPrefillPayload}
        onClose={() => {
          setProtocolModalOpen(false);
          setProtocolModalMode("create");
          setProtocolEditNr(null);
          setProtocolPrefillPayload(null);
        }}
      />
      {/* KI-Situationsanalyse Panel – AnalysisStatusProvider liefert globalen Status */}
      <AnalysisStatusProvider role={roleId} enabled={true}>
        <SituationAnalysisPanel
          currentRole={roleId}
          conversationScope={JSON.stringify([
            user?.id ?? user?.username ?? user?.name ?? "",
            boardContext.current?.operationalScope?.id ?? null,
            boardContext.current?.operationalScope?.generation ?? null
          ])}
          enabled={true}
        />
      </AnalysisStatusProvider>
    </div>
  );
}
