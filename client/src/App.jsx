import {personnelDropAllowed} from "./utils/personnelDropPolicy.js";
import {MODULE_CATALOG,preferredWorkplaceModule} from "../../server/utils/workplaceCatalog.mjs";
import {preferredWorkplace,loginTarget,WORKPLACE_MEDIA_QUERY} from "./utils/workplaceLogin.mjs";
import S6ContactOverview from "./components/S6ContactOverview.jsx";
import EinsatztagebuchPanel from "./pages/EinsatztagebuchPanel.jsx";
import {changesBoard,createLiveRefresh,subscribeOperationalRefresh} from "./utils/liveSocket.js";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useDraggable,
  useSensors,
  rectIntersection,
  pointerWithin,
  closestCenter,
  closestCorners,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy, arrayMove } from "@dnd-kit/sortable";
import { SortableCard } from "./components/SortableCard";
import { sectionResourceTotals, sectionDirectPersonnel, totalsForColumn } from "./utils/sectionResourceTotals.js";
import { DraggableVehicle } from "./components/DraggableVehicle";
import { MapModal } from "./components/MapModal";
import NewVehicleModal from "./components/NewVehicleModal";
import AddIncidentModal from "./components/AddIncidentModal";
import DroppableColumn from "./components/DroppableColumn.jsx";
import IncidentInfoModal from "./components/IncidentInfoModal";
import { initSound, playGong } from "./sound";
import { userIdentifiers, isCreatedByUser } from "./utils/soundRules.js";
import { readBoardViewMode, saveBoardViewMode, selectDisplayedCards, boardViewModeApplies } from "./utils/boardViewMode.js";
import WorkplaceLayout from "./components/WorkplaceLayout.jsx";
import PersonnelOverview from "./components/PersonnelOverview.jsx";
import AufgApp from "./pages/AufgApp.jsx";
import TaskProtocolModal from "./components/TaskProtocolModal.jsx";
import {useDemoMode} from "./components/DemoModeProvider.jsx";
import {personnelOverview} from "./utils/personnelOverview.js";
import {personnelArea,personnelAssignmentTarget} from "../../server/utils/personnelAreas.mjs";
import ProtokollOverview from "./pages/ProtokollOverview.jsx";
import ProtokollPage from "./pages/ProtokollPage.jsx";
import ScanInboxPage, { ScanInboxButton } from "./components/scan/ScanInboxPage.jsx";
import User_Contacts from "./pages/User_Contacts.jsx";
import MailboxPage from "./pages/MailboxPage.jsx";
import FilesPage from "./pages/FilesPage.jsx";
import JournalDownloadsPage from "./pages/JournalDownloadsPage.jsx";
import { getNavButtons } from "./utils/navTargets.js";
import { useUserAuth } from "./components/User_AuthProvider.jsx";
import useOnlineRoles from "./hooks/useOnlineRoles.js";
import useSimulationStatus from "./hooks/useSimulationStatus.js";

// Start/Stop + Import (Icon & Button)
import FFFetchControl from "./components/FFFetchControl.jsx";
import { initRolePolicy, canEditApp, canEditPersonnel, canEditTileContact, isS6ContactOnly, hasRole } from "./auth/roleUtils";
import StatusPage from "./StatusPage.jsx";
import CornerHelpLogout from "./components/CornerHelpLogout.jsx";
import SimulationActiveIcon from "./components/SimulationActiveIcon.jsx";
import UnreadProtocolIndicator from "./components/UnreadProtocolIndicator.jsx";
import WeatherAlertIndicator from "./components/WeatherAlertIndicator.jsx"; // Wetter: Warnhinweis

import {
  fetchBoard,
  fetchVehicles,
  createVehicle,
  fetchTypes,
  createCard,
  assignVehicle,
  assignFireBrigade,
  transitionCard,
  unassignVehicle,
  resetBoard,
  purgeErledigtCards,
  setCardPersonnel,
  pdfExportUrl,
  getAutoImportConfig,
  fetchNearby,
  fetchAufgabenBoard,
  resetVehiclePosition,
  updateCard,
  updateCardResponsible,
  fetchGroupAvailability,
  fetchGroupAlerted,
  updateVehicleAvailability,
  updateGroupAvailability,
  updateBrigadeCrew,
  linkLagekarteObject,
  unlinkLagekarteObject,
} from "./api";
import { sameOperationalScope, parseOperationalScope, operationalHeaders } from "./utils/operationalScope.js";
import LagekarteLinkModal from "./components/LagekarteLinkModal.jsx";
import { lagekarteRequestIdFromUrl, takeLagekarteRequest, replyToLagekarte, showInLagekarte } from "./utils/lagekarteBridge.js";


import { loadGmapsPlacesIfNeeded, getPlacesKey } from "./utils/places";

function BrigadeDragHandle({ name, disabled, count }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `brigade:${name}`, data: {type: "brigade", name}, disabled
  });
  return <button type="button" ref={setNodeRef} {...attributes} {...listeners}
    disabled={disabled} title={`Gesamte Feuerwehr ${name} zuordnen`}
    aria-label={`Gesamte Feuerwehr ${name} zuordnen`}
    className={count==null?"cursor-grab touch-none disabled:cursor-not-allowed disabled:opacity-40 px-1":"flex w-full min-h-8 items-center justify-center gap-1 rounded-md border border-blue-500 bg-blue-50 text-blue-900 font-bold cursor-grab active:cursor-grabbing touch-none hover:bg-blue-100 disabled:cursor-not-allowed disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-500"}
    style={{opacity: isDragging ? 0.4 : undefined}}>{count==null?"👥":<><span aria-hidden="true" className="text-base leading-none">⠿</span><span>{count} Fzg.</span></>}</button>;
}

const TICKER_ROLE_ID = "S2";
const TICKER_REFRESH_INTERVAL_MS = 30_000;
const TICKER_PREFIX = " - *** - NEUE LAGEMELDUNG: ";
const TICKER_SUFFIX = " - *** -";
const TICKER_SEPARATOR = "\u00a0".repeat(30);

/** Skaliert die UI kompakt – unverändert */
function useCompactScale() {
  const [scale] = useState(0.9);
  return scale;
}
const CID = (id) => `card:${id}`;
const unlocked = true;
const DEFAULT_AREA_COLOR = "#2563eb";
const INITIAL_PULSE_SUPPRESS_MS = 20_000;

// Menü rechts unten: gemeinsame Liste für alle Seiten (utils/navTargets.js)

function parseDurationToMs(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const colonMatch = trimmed.match(/^(\d+):(\d{1,2})$/);
  if (colonMatch) {
    const hours = Number(colonMatch[1]);
    const minutes = Number(colonMatch[2]);
    if (Number.isFinite(hours) && Number.isFinite(minutes)) {
      return (hours * 60 + minutes) * 60_000;
    }
  }
  const normalized = trimmed.replace(",", ".").toLowerCase();
  const match = normalized.match(/^([0-9]+(?:\.[0-9]+)?)([a-zäöü]*)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2];
  if (!unit || unit === "m" || unit === "min" || unit === "mins" || unit === "minute" || unit === "minuten") {
    return amount * 60_000;
  }
  if (unit === "h" || unit === "st" || unit === "std" || unit === "stunde" || unit === "stunden") {
    return amount * 3_600_000;
  }
  if (unit === "s" || unit === "sek" || unit === "sekunde" || unit === "sekunden") {
    return amount * 1_000;
  }
  if (unit === "d" || unit === "tag" || unit === "tage" || unit === "day" || unit === "days") {
    return amount * 86_400_000;
  }
  return null;
}

function getGroupVisualClasses({ available, alerted, assigned }) {
  if (!available) {
    return {
      container: "border-gray-300 bg-gray-50",
      label: "text-gray-400",
    };
  }
  if (assigned) {
    return {
      container: "border-red-400 bg-white",
      label: "text-gray-700",
    };
  }
  if (alerted) {
    return {
      container: "border-blue-500 bg-blue-50",
      label: "text-blue-900",
    };
  }
  return {
    container: "border-green-400 bg-white",
    label: "text-gray-700",
  };
}

export default function App() {
  const scale = useCompactScale();
  if (typeof window !== "undefined" && window.location.pathname === "/status") {
  return <StatusPage />;
}
  const simulationStatus = useSimulationStatus();
  const simulationActive = simulationStatus.running || simulationStatus.paused;

  // role gating
const [policyReady, setPolicyReady] = useState(false);
useEffect(() => { initRolePolicy().then(() => setPolicyReady(true)); }, []);
const canEdit  = policyReady && canEditApp("einsatzboard");
const canEditContact = policyReady && canEditTileContact();
const canManageFreeUnits = canEdit || (policyReady && canEditPersonnel());
const readOnly = !canEdit;
  // === State =================================================
  const [board, setBoard] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [types, setTypes] = useState([]);
  const [groupAvailability, setGroupAvailability] = useState(new Map());
  const [groupAlerted, setGroupAlerted] = useState(new Map());
  const vehicleAvailabilityTimersRef = useRef(new Map());
  const vehicleUnavailableUntilRef = useRef(new Map());
  const groupAvailabilityTimersRef = useRef(new Map());
  const groupUnavailableUntilRef = useRef(new Map());

  const askDuration = useCallback((label) => {
    if (typeof window === "undefined") {
      return { cancelled: true };
    }
    const message = `Bitte Dauer der Nicht-Verfügbarkeit für ${label} angeben (z.\u202fB. 30, 2h oder 1:30). Leer lassen für unbegrenzt.`;
    const input = window.prompt(message, "");
    if (input === null) {
      return { cancelled: true };
    }
    const trimmed = input.trim();
    const durationMs = trimmed ? parseDurationToMs(trimmed) : null;
    if (trimmed && (!Number.isFinite(durationMs) || durationMs <= 0)) {
      window.alert("Ungültige Dauer. Bitte z.\u202fB. 30, 2h oder 1:30 eingeben.");
      return { cancelled: true };
    }
    const reason = window.prompt(`Bitte Grund der Nicht-Verfügbarkeit für ${label} angeben (Pflichtfeld).`, "");
    if (reason === null) return { cancelled: true };
    if (!reason.trim() || reason.trim().length > 500) {
      window.alert("Bitte einen Grund angeben (max. 500 Zeichen).");
      return { cancelled: true };
    }
    const untilMs = durationMs == null ? null : Date.now() + durationMs;
    return { cancelled: false, reason: reason.trim(), untilMs, untilIso: untilMs == null ? null : new Date(untilMs).toISOString() };
  }, []);

  const refreshVehicles = useCallback(async () => {
    try {
      const next = await fetchVehicles();
      setVehicles(next);
    } catch (error) {
      console.error(error);
    }
  }, [setVehicles]);

  const scheduleVehicleAutoEnable = useCallback(
    (idStr, untilIso, context) => {
      if (!idStr || !untilIso) return;
      const untilMs = Date.parse(untilIso);
      if (!Number.isFinite(untilMs)) return;
      const timers = vehicleAvailabilityTimersRef.current;
      const existing = timers.get(idStr);
      if (existing && existing.untilIso === untilIso && sameOperationalScope(existing.context, context)) {
        return;
      }
      if (existing) {
        clearTimeout(existing.timeout);
        timers.delete(idStr);
      }
      const delay = untilMs - Date.now();
      const run = async () => {
        vehicleAvailabilityTimersRef.current.delete(idStr);
        vehicleUnavailableUntilRef.current.delete(idStr);
        try {
          if (!context?.operationalScope) await updateVehicleAvailability(idStr, true);
        } catch (error) {
          console.error(error);
        }
        await refreshVehicles();
      };
      if (delay <= 0) {
        run();
        return;
      }
      const timeout = setTimeout(run, delay);
      timers.set(idStr, { timeout, untilIso, context });
    },
    [refreshVehicles]
  );

  const scheduleGroupAutoEnable = useCallback(
    (groupName, untilIso, context) => {
      if (!groupName || !untilIso) return;
      const untilMs = Date.parse(untilIso);
      if (!Number.isFinite(untilMs)) return;
      const timers = groupAvailabilityTimersRef.current;
      const existing = timers.get(groupName);
      if (existing && existing.untilIso === untilIso && sameOperationalScope(existing.context, context)) {
        return;
      }
      if (existing) {
        clearTimeout(existing.timeout);
        timers.delete(groupName);
      }
      const delay = untilMs - Date.now();
      const run = async () => {
        groupAvailabilityTimersRef.current.delete(groupName);
        groupUnavailableUntilRef.current.delete(groupName);
        try {
          if (!context?.operationalScope) await updateGroupAvailability(groupName, true);
        } catch (error) {
          console.error(error);
        }
        await refreshVehicles();
        setGroupAvailability((prev) => {
          const next = new Map(prev);
          next.set(groupName, true);
          return next;
        });
      };
      if (delay <= 0) {
        run();
        return;
      }
      const timeout = setTimeout(run, delay);
      timers.set(groupName, { timeout, untilIso, context });
    },
    [refreshVehicles, setGroupAvailability]
  );

  useEffect(() => {
    const timers = vehicleAvailabilityTimersRef.current;
    const seen = new Set();
    for (const vehicle of vehicles) {
      if (!vehicle) continue;
      const idStr = String(vehicle.id ?? "").trim();
      if (!idStr) continue;
      seen.add(idStr);
      const effectiveAvailable = (vehicle.available !== false) && (vehicle.groupAvailable !== false);
      const rawUntil = vehicle.unavailableUntil || vehicleUnavailableUntilRef.current.get(idStr) || null;
      const parsed = rawUntil ? Date.parse(rawUntil) : NaN;
      const normalized = Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
      const groupName = String(vehicle.ort ?? "").trim();
      const groupAvailable = groupAvailability.has(groupName)
        ? groupAvailability.get(groupName)
        : true;
      if (groupAvailable === false) {
        if (normalized) {
          vehicleUnavailableUntilRef.current.set(idStr, normalized);
        } else {
          vehicleUnavailableUntilRef.current.delete(idStr);
        }
        const entry = timers.get(idStr);
        if (entry) {
          clearTimeout(entry.timeout);
          timers.delete(idStr);
        }
        continue;
      }
      if (effectiveAvailable || !normalized) {
        const entry = timers.get(idStr);
        if (entry) {
          clearTimeout(entry.timeout);
          timers.delete(idStr);
        }
        vehicleUnavailableUntilRef.current.delete(idStr);
        continue;
      }
      vehicleUnavailableUntilRef.current.set(idStr, normalized);
      scheduleVehicleAutoEnable(idStr, normalized, vehicle);
    }
    for (const [id, entry] of Array.from(timers.entries())) {
      if (!seen.has(id)) {
        clearTimeout(entry.timeout);
        timers.delete(id);
        vehicleUnavailableUntilRef.current.delete(id);
      }
    }
  }, [vehicles, groupAvailability, scheduleVehicleAutoEnable]);

  useEffect(() => {
    const timers = groupAvailabilityTimersRef.current;
    const seen = new Set();
    for (const [name, available] of groupAvailability.entries()) {
      const groupName = String(name || "").trim();
      if (!groupName) continue;
      seen.add(groupName);
      if (available !== false) {
        const entry = timers.get(groupName);
        if (entry) {
          clearTimeout(entry.timeout);
          timers.delete(groupName);
        }
        groupUnavailableUntilRef.current.delete(groupName);
        continue;
      }
      const rawUntil = groupUnavailableUntilRef.current.get(groupName) || null;
      const parsed = rawUntil ? Date.parse(rawUntil) : NaN;
      if (!Number.isFinite(parsed)) {
        const entry = timers.get(groupName);
        if (entry) {
          clearTimeout(entry.timeout);
          timers.delete(groupName);
        }
        groupUnavailableUntilRef.current.delete(groupName);
        continue;
      }
      const normalized = new Date(parsed).toISOString();
      groupUnavailableUntilRef.current.set(groupName, normalized);
      scheduleGroupAutoEnable(groupName, normalized, vehicles.find(v => v.ort === groupName));
    }
    for (const [name, entry] of Array.from(timers.entries())) {
      if (!seen.has(name)) {
        clearTimeout(entry.timeout);
        timers.delete(name);
        groupUnavailableUntilRef.current.delete(name);
      }
    }
  }, [groupAvailability, vehicles, scheduleGroupAutoEnable]);

  useEffect(() => () => {
    for (const { timeout } of vehicleAvailabilityTimersRef.current.values()) {
      clearTimeout(timeout);
    }
    vehicleAvailabilityTimersRef.current.clear();
    vehicleUnavailableUntilRef.current.clear();
    for (const { timeout } of groupAvailabilityTimersRef.current.values()) {
      clearTimeout(timeout);
    }
    groupAvailabilityTimersRef.current.clear();
    groupUnavailableUntilRef.current.clear();
  }, []);

  const syncGroupAvailabilityFromVehicles = useCallback((list) => {
    if (!Array.isArray(list)) return;
    setGroupAvailability((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const veh of list) {
        if (!veh || !veh.ort) continue;
        const ort = String(veh.ort);
        const available = veh.groupAvailable !== false;
        if (!next.has(ort) || next.get(ort) !== available) {
          next.set(ort, available);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    syncGroupAvailabilityFromVehicles(vehicles);
  }, [vehicles, syncGroupAvailabilityFromVehicles]);

  const applyGroupAvailabilityResponse = useCallback((payload) => {
    const entries = Object.entries(payload?.availability || {});
    const availabilityPairs = [];
    const untilMap = new Map();
    for (const [name, value] of entries) {
      const isUnavailable =
        value === false ||
        (value && typeof value === "object" && value.available === false);
      const available = !isUnavailable;
      let untilIso = null;
      if (!available) {
        const rawUntil = value && typeof value === "object" ? value.until : null;
        if (typeof rawUntil === "string" && rawUntil.trim()) {
          const parsed = Date.parse(rawUntil);
          if (!Number.isNaN(parsed) && parsed > Date.now()) {
            untilIso = new Date(parsed).toISOString();
          }
        }
      }
      availabilityPairs.push([name, available]);
      if (!available && untilIso) {
        untilMap.set(name, untilIso);
      }
    }
    groupUnavailableUntilRef.current = untilMap;
    setGroupAvailability(new Map(availabilityPairs));
  }, []);
  const applyGroupAlertedResponse = useCallback((payload) => {
    const entries = Object.entries(payload?.alerted || {});
    setGroupAlerted(new Map(entries.map(([name, value]) => [name, value === true])));
  }, []);
  const [boardViewMode, setBoardViewMode] = useState(() => readBoardViewMode());
  const [areaFilter, setAreaFilter] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [protocolSearch, setProtocolSearch] = useState("");
  const [protocolRoleFilter, setProtocolRoleFilter] = useState(null);
  const { user, workspaceState } = useUserAuth() || {};
  const { roles: onlineRoles } = useOnlineRoles();
  const ltStbOnline = useMemo(
    () => onlineRoles.some((roleId) => roleId === "LTSTB" || roleId === "LTSTBSTV"),
    [onlineRoles]
  );
  const [protocolCanEdit, setProtocolCanEdit] = useState(false);
  const [protocolS3Blocked, setProtocolS3Blocked] = useState(false);
  const [filterPulseActive, setFilterPulseActive] = useState(false);
  const [mapCtx, setMapCtx] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editingValue, setEditingValue] = useState("");
  const [loadingReset, setLoadingReset] = useState(false);

  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoInterval, setAutoInterval] = useState(30);
  const [demoMode, setDemoMode] = useState(false);
  const [importInfo, setImportInfo] = useState({ lastLoadedIso: null, file: "list_filtered.json" });

  const [showVehModal, setShowVehModal] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const createIncidentContext = useRef(null);
  const createVehicleContext = useRef(null);
  const dragBoardContext = useRef(null);
  const openAddModal = () => { createIncidentContext.current = board; setShowAddModal(true); };
  const openVehicleModal = () => { createVehicleContext.current = board; setShowVehModal(true); };

  const [infoOpen, setInfoOpen] = useState(false);
  const [infoCard, setInfoCard] = useState(null);
  const [infoForceEdit, setInfoForceEdit] = useState(false);
  const [infoContactOnly, setInfoContactOnly] = useState(false);
  const onEditContact = useCallback((card) => { setInfoCard(card); setInfoContactOnly(true); setInfoForceEdit(true); setInfoOpen(true); }, []);
  const onShowContactInfo = useCallback((card) => { setInfoCard(card); setInfoContactOnly(true); setInfoForceEdit(false); setInfoOpen(true); }, []);
  const onShowInfo = useCallback((card) => { setInfoCard(card); setInfoContactOnly(false); setInfoForceEdit(false); setInfoOpen(true); }, []);
  const tickerRequestRef = useRef(null);
  const [tickerMessages, setTickerMessages] = useState([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await initRolePolicy();
        if (cancelled) return;
        const baseCanEdit = canEditApp("protokoll", user);
        const s3Fallback = !ltStbOnline && hasRole("S3", user);
        setProtocolCanEdit(baseCanEdit || s3Fallback);
        setProtocolS3Blocked(hasRole("S3", user) && ltStbOnline);
      } catch {
        if (cancelled) return;
        setProtocolCanEdit(false);
        setProtocolS3Blocked(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ltStbOnline, user, workspaceState]);
  // --- Mini-Routing über Hash (stabil) ---
const [hash, setHash] = useState(window.location.hash);
useEffect(() => {
  const onHashChange = () => setHash(window.location.hash);
  window.addEventListener("hashchange", onHashChange);
  return () => window.removeEventListener("hashchange", onHashChange);
}, []);
const route = hash.replace(/^#/, "");
const workplaces=workspaceState?.workplaces??[];
const [desktop,setDesktop]=useState(()=>window.matchMedia(WORKPLACE_MEDIA_QUERY).matches);
const [workplaceMessage,setWorkplaceMessage]=useState(null);
const [workplaceEtb,setWorkplaceEtb]=useState(false);
const [workplaceEtbRevision,setWorkplaceEtbRevision]=useState(0);
const {state:operationalStatus,statusError:operationalStatusError}=useDemoMode();
useEffect(()=>{
  const media=window.matchMedia(WORKPLACE_MEDIA_QUERY);
  const change=()=>setDesktop(media.matches);
  media.addEventListener("change",change);
  return()=>media.removeEventListener("change",change);
},[]);
useEffect(()=>{
  if(!workspaceState?.ready)return;
  if(route==="/start"){
    const target=loginTarget(user,workplaces,desktop);
    window.location.replace(target);
  }else if(window.location.pathname==="/"&&!window.location.search&&desktop&&route===""&&workplaces.length){
    const preferred=preferredWorkplace(user,workplaces);
    if(preferred)window.location.hash="/arbeitsplatz/"+preferred.id;
  }else if(route.startsWith("/arbeitsplatz/")&&(!desktop||!workplaces.some(w=>route==="/arbeitsplatz/"+w.id))){
    window.location.hash="/gesamt";
  }
},[workspaceState,route,desktop,user]);
const workplace=desktop&&policyReady?workplaces.find(w=>route==="/arbeitsplatz/"+w.id&&hasRole(w.id,user)):undefined;
const incidentContactOnly=infoContactOnly||isS6ContactOnly(user,workplace?.id);
const workplaceKey=workplace?String(user?.id)+":"+workplace.id:null;
const [layoutConfigKey,setLayoutConfigKey]=useState(null);
const [workplacePanelVisibility,setWorkplacePanelVisibility]=useState(null);
const reportWorkplacePanelVisibility=useCallback((boardVisible,modeVisible)=>{
  setWorkplacePanelVisibility(old=>old?.key===workplaceKey&&old.boardVisible===boardVisible&&old.modeVisible===modeVisible?old:{key:workplaceKey,boardVisible,modeVisible});
},[workplaceKey]);
const currentPanelVisibility=workplacePanelVisibility?.key===workplaceKey?workplacePanelVisibility:null;
const showBoardFilters=!workplace||(currentPanelVisibility?.boardVisible??workplace.modules.includes("board"));
const showBoardViewMode=!workplace||(currentPanelVisibility?.modeVisible??boardViewModeApplies(workplace.modules));
const layoutConfigOpen=workplaceKey!==null&&layoutConfigKey===workplaceKey;
useEffect(()=>{setLayoutConfigKey(null);},[workplaceKey]);
const personnelWorkspace=!!workplace&&(workplace.modules.includes("forces")||workplace.modules.includes("sections"))&&!workplace.modules.includes("board");
const canManageWorkplacePersonnel=policyReady&&(canEditPersonnel(user)||canEdit);


// Parse search/role params from hash for protocol overview
useEffect(() => {
  const [base, qs] = route.split("?");
  if (base === "/protokoll" && qs) {
    const params = new URLSearchParams(qs);
    if (params.has("search")) {
      setProtocolSearch(params.get("search") || "");
      setProtocolRoleFilter(null);
    }
    const role = params.get("role");
    const scope = params.get("scope");
    if (role && scope === "role") {
      setProtocolRoleFilter({ roleId: role, scope: "role" });
      setProtocolSearch("");
    } else if (!params.has("search")) {
      setProtocolRoleFilter(null);
    }
  } else if (base === "/protokoll") {
    setProtocolRoleFilter(null);
  }
}, [route]);

const primaryRoleId = useMemo(() => {
  const r =
    (typeof user?.role === "string" && user.role) ||
    (typeof user?.role?.id === "string" && user.role.id) ||
    (Array.isArray(user?.roles) && (typeof user.roles[0] === "string" ? user.roles[0] : user.roles[0]?.id)) ||
    "";
  return String(r || "").toUpperCase() || "";
}, [user]);

  // Proximity
  const [nearBySet, setNearBySet] = useState(() => new Set());
  const [pulseUntilMs, setPulseUntilMs] = useState(0);
  const pulseTimerRef = useRef(null);
  const filterPulseTimerRef = useRef(null);
  const suppressSoundUntilRef = useRef(0);      // bis wann kein Ton
  const suppressPulseIdsRef  = useRef(new Set()); // IDs, für die kein Pulse erlaubt ist
  const initialPulseSuppressUntilRef = useRef(0); // Start-Sperre nach Laden
  const lastPulseTriggerRef = useRef(0);        // Zeitpunkt des letzten fremden Neu-Pulses
  const soundPendingRef = useRef(false);        // Ton nur für NEUE, nicht selbst angelegte Einsätze
  const knownCardIdsRef = useRef(new Set());    // jemals bekannte Einsatz-IDs (wird nie geleert)
  const prevBoardRef = useRef(null);            // Merker für letzte Board-Struktur
  const dragTimestampRef = useRef(0);             // Zeitpunkt des letzten Drag-Drops (Polling-Sperre)



useEffect(() => {
  document.title = "Einsatzstellen-Übersicht-Feuerwehr";
  initSound();       // einmalig Tonfreischaltung aktivieren
}, []);

  useEffect(() => () => {
    if (filterPulseTimerRef.current) {
      clearTimeout(filterPulseTimerRef.current);
      filterPulseTimerRef.current = null;
    }
    if (pulseTimerRef.current) {
      clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }
  }, []);


  // Google Maps / Places einmalig beim Start laden,
  // damit MapModal sofort die Fahrzeuge anzeigen kann
  useEffect(() => {
    (async () => {
      try {
        await loadGmapsPlacesIfNeeded(getPlacesKey());
      } catch {
        // Fehler ignorieren – MapModal fällt dann auf iframe-Fallback zurück
      }
    })();
  }, []);



  useEffect(() => {
    if (areaFilter) return;
    if (filterPulseTimerRef.current) {
      clearTimeout(filterPulseTimerRef.current);
      filterPulseTimerRef.current = null;
    }
    if (filterPulseActive) setFilterPulseActive(false);
 }, [areaFilter, filterPulseActive]);
  // --- Logout ---

  // Places-Autocomplete (AT)
  useEffect(() => { document.title = "Einsatzstellen-Übersicht-Feuerwehr"; }, []);

  // Initial data
  useEffect(() => {
    if (!unlocked) return;
    (async () => {
      const [b, v, t, g, ga] = await Promise.all([
        fetchBoard(),
        fetchVehicles(),
        fetchTypes(),
        fetchGroupAvailability().catch(() => ({ availability: {} })),
        fetchGroupAlerted().catch(() => ({ alerted: {} })),
      ]);
      setBoard(b); setVehicles(v); setTypes(Array.isArray(t) ? t : []);
      applyGroupAvailabilityResponse(g);
      applyGroupAlertedResponse(ga);
      rememberBoardSnapshot(b);
      initialPulseSuppressUntilRef.current = Date.now() + INITIAL_PULSE_SUPPRESS_MS;
      try {
        const cfg = await getAutoImportConfig();
        setAutoEnabled(!!cfg.enabled);
        setAutoInterval(Number(cfg.intervalSec) || 30);
        setDemoMode(!!cfg.demoMode);
      } catch {}
    })();
  }, [unlocked]);

  // Fetcher nur bei aktivem Auto-Import automatisch (re)starten

useEffect(() => {
  if (!unlocked) return;
  if (!autoEnabled) return; // <== unbedingt separat!
  (async () => {
    try {
      const st = await fetch("/api/ff/status", { credentials: "include", cache: "no-store" })
        .then(r => r.json())
        .catch(() => ({ running: false }));
      if (!st.running) {
        await fetch("/api/ff/start", { method: "POST", credentials: "include" });
      }
    } catch {}
  })();
}, [unlocked, autoEnabled, autoInterval]);

  // The existing polling fallback and authenticated invalidation events
  // share a single refresh scheduler. An active drag is never overwritten.
  useEffect(() => {
    if (!unlocked) return undefined;
    let cancelled=false;
    const period=Math.max(5,Math.min(60,autoEnabled?8:15));
    const refresh=createLiveRefresh(async()=>{
      const oldIds=new Set(prevIdsRef.current),oldBoard=prevBoardRef.current;
      const nb=await fetchBoard();
      if(cancelled||Date.now()-dragTimestampRef.current<5000)return;
      if(nb.operationalScope){
        // Each independently authorized read must still match the board's
        // displayed scope; a lifecycle change can happen between requests.
        const [v,g,ga]=await Promise.all([fetchVehicles(),fetchGroupAvailability(),fetchGroupAlerted()]);
        if(cancelled||Date.now()-dragTimestampRef.current<5000)return;
        if(![v,g,ga].every(x=>sameOperationalScope(nb,x))){refresh.request();return;}
        setVehicles(v);
        applyGroupAvailabilityResponse(g);
        applyGroupAlertedResponse(ga);
      }else{
        try{const ga=await fetchGroupAlerted();if(!cancelled)applyGroupAlertedResponse(ga);}catch{}
      }
      if(cancelled||Date.now()-dragTimestampRef.current<5000)return;
      setBoard(nb);
      updatePulseForNewBoard({oldIds,oldBoard,newBoard:nb,pulseMs:8000});
    },{defer:()=>Math.max(0,5000-(Date.now()-dragTimestampRef.current))});
    const unsubscribe=subscribeOperationalRefresh(()=>refresh.request(),{relevant:changesBoard});
    const timer=setInterval(()=>refresh.request(),period*1000);
    return()=>{cancelled=true;refresh.close();unsubscribe();clearInterval(timer);};
  }, [unlocked, autoEnabled]);

  // Hotkey Alt+E
  useEffect(() => {
    if (!unlocked || !canEdit) return;
    const onKey = (e) => {
      if (e.altKey && (e.key === "e" || e.key === "E")) {
        e.preventDefault();
        openAddModal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [unlocked, board, canEdit]);

  const searchNeedle = useMemo(() => searchTerm.trim().toLowerCase(), [searchTerm]);
  const hasSearch = searchNeedle.length > 0;

  const safeBoard = board ?? {
    columns: { neu: { items: [] }, "in-bearbeitung": { items: [] }, erledigt: { items: [] } },
  };

  const tickerText = useMemo(() => {
    if (!tickerMessages.length) return "";
    const entries = tickerMessages.map((message) => `${TICKER_PREFIX}${message}${TICKER_SUFFIX}`);
    return `${entries.join(TICKER_SEPARATOR)}${TICKER_SEPARATOR}`;
  }, [tickerMessages]);

  const loadTickerMessages = useCallback(async () => {
    if (tickerRequestRef.current) {
      tickerRequestRef.current.abort();
    }
    const controller = new AbortController();
    tickerRequestRef.current = controller;

    try {
      const data = await fetchAufgabenBoard(TICKER_ROLE_ID, { signal: controller.signal });
      const items = Array.isArray(data?.items) ? data.items : [];

      const nextMessages = items
        .filter((item) => String(item?.status ?? "").trim().toLowerCase() === "neu")
        .filter((item) => String(item?.type ?? "").trim().toLowerCase() === "lagemeldung")
        .map((item) => (typeof item?.desc === "string" ? item.desc : ""))
        .map((desc) => desc.replace(/\s+/g, " ").trim())
        .filter(Boolean);

      if (!controller.signal.aborted) {
        setTickerMessages(nextMessages);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setTickerMessages([]);
      }
    } finally {
      if (tickerRequestRef.current === controller) {
        tickerRequestRef.current = null;
      }
    }
  }, [setTickerMessages]);

  useEffect(() => {
    if (!policyReady) return undefined;

    const run = () => {
      loadTickerMessages().catch(() => {});
    };

    run();
    const interval = setInterval(run, TICKER_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      if (tickerRequestRef.current) {
        tickerRequestRef.current.abort();
      }
    };
  }, [loadTickerMessages, policyReady]);

  const visibleBoard = useMemo(() => {
    const hasArea = !!areaFilter;
    if (!hasArea && !hasSearch) return safeBoard;
    const areaId = String(areaFilter);
    const nextColumns = {};
    for (const [key, col] of Object.entries(safeBoard?.columns || {})) {
      let items = col?.items || [];
      if (hasArea) {
        items = items.filter((card) => cardMatchesAreaFilter(card, areaId));
      }
      if (hasSearch) {
        items = items.filter((card) => cardMatchesSearch(card, searchNeedle));
      }
      nextColumns[key] = {
        ...col,
        items,
      };
    }
    return { ...safeBoard, columns: nextColumns };
  }, [safeBoard, areaFilter, hasSearch, searchNeedle]);


const ensureAreaHumanId = (value, isArea = false) => {
  const raw = String(value || "");
  if (!isArea || !raw) return raw;
  if (/^B/i.test(raw)) return `B${raw.slice(1)}`;
  if (/^[A-Za-z]/.test(raw)) return `B${raw.slice(1)}`;
  return `B${raw}`;
};


const toAreaLabel = (c) => {
   if (!c) return "";
  const idPartRaw = c.humanId ? String(c.humanId) : "";
  const idPart = ensureAreaHumanId(idPartRaw, !!c.isArea);
  const titlePart = c.content ? String(c.content) : "";
  const joined = [idPart, titlePart].filter(Boolean).join(" – ");
  return joined || idPart || titlePart || "";
};

  const areaCards = useMemo(() => {
    const cols = safeBoard?.columns || {};
    const result = [];
    for (const key of Object.keys(cols)) {
      for (const card of cols[key]?.items || []) {
        if (card?.isArea && card.cardKind !== "area") result.push(card);
      }
    }
    return result;
  }, [safeBoard]);

  const areaLabelById = useMemo(() => {
    const map = new Map();
    areaCards.forEach((c) => {
      if (!c?.id) return;
     const key = String(c.id);
      map.set(key, toAreaLabel(c));
    });
    return map;
  }, [areaCards]);

const areaColorById = useMemo(() => {
    const map = new Map();
    areaCards.forEach((c) => {
      if (!c?.id) return;
      map.set(String(c.id), c.areaColor || null);
    });
    return map;
  }, [areaCards]);


  const areaOptions = useMemo(
    () =>
      areaCards.map((c) => ({
id: String(c.id),
        label: areaLabelById.get(String(c.id)) || toAreaLabel(c),
        color: areaColorById.get(String(c.id)) || null,
      })),
    [areaCards, areaLabelById, areaColorById]
  );

useEffect(() => {
    if (!areaFilter) return;
    const exists = areaOptions.some((opt) => String(opt.id) === areaFilter);
    if (!exists) setAreaFilter("");
  }, [areaFilter, areaOptions]);

 const areaFilterLabel = useMemo(() => {
    if (!areaFilter) return "";
    const key = String(areaFilter);
    return areaLabelById.get(key) || areaOptions.find((opt) => String(opt.id) === key)?.label || "";
  }, [areaFilter, areaLabelById, areaOptions]);

  const syncBoardAndInfo = (updatedCard, nextBoard) => {
    if (updatedCard?.id) {
      markLocalChange(updatedCard.id);
    }
    if (nextBoard) {
      setBoard(nextBoard);
      rememberBoardSnapshot(nextBoard);
      if (updatedCard?.id && infoCard?.id === updatedCard.id) {
        const fresh = getCardById(nextBoard, updatedCard.id);
        setInfoCard(fresh || updatedCard);
      }
      return;
    }
    if (updatedCard) {
      setBoard((prev) => {
        if (!prev || !sameOperationalScope(prev, updatedCard)) return prev;
        const b = structuredClone(prev);
        for (const key of Object.keys(b.columns || {})) {
          const arr = b.columns[key]?.items || [];
          const idx = arr.findIndex((c) => c?.id === updatedCard.id);
          if (idx >= 0) {
            arr[idx] = { ...arr[idx], ...updatedCard };
            break;
          }
        }
        rememberBoardSnapshot(b);
        return b;
      });
      if (infoCard?.id === updatedCard.id) {
        setInfoCard((prev) => (prev ? { ...prev, ...updatedCard } : updatedCard));
      }
    }
  };
  

  
// --- Auto-Density -------------------------------------------------------
const DENSE_THRESHOLD = 10;
function needsDense(boardLike) {
  try {
    const cols = boardLike?.columns || {};
    const counts = [
      (cols["neu"]?.items || []).length,
      (cols["in-bearbeitung"]?.items || []).length,
      (cols["erledigt"]?.items || []).length,
    ];
    return counts.some(n => n >= DENSE_THRESHOLD);
  } catch { return false; }
}

// Aktiviere/Deaktiviere die kompakte Ansicht automatisch je nach Kartenanzahl
useEffect(() => {
  const wantDense = needsDense(safeBoard);
  document.documentElement.classList.toggle("ui-dense", wantDense);
}, [safeBoard]);

// Neu-import-Puls
const [newlyImportedIds, setNewlyImportedIds] = useState(new Set());
const prevIdsRef = useRef(new Set());  // Merker der zuletzt bekannten Karten-IDs (alle Spalten)
const rememberBoardSnapshot = (boardLike) => {
  prevBoardRef.current = boardLike;
  prevIdsRef.current = getAllCardIds(boardLike);
  // Alle je gesehenen IDs merken: ein Polling, das VOR einem Sofort-Import gestartet wurde,
  // vergleicht sonst mit einem veralteten Stand und meldet bereits importierte Einsätze als neu.
  for (const id of prevIdsRef.current) knownCardIdsRef.current.add(id);
};

const markLocalChange = (...cardIds) => {
  cardIds
    .map((id) => String(id ?? "").trim())
    .filter(Boolean)
    .forEach((id) => suppressPulseIdsRef.current.add(id));
};

// Nach X Sekunden die Markierungen automatisch löschen (optional)
useEffect(() => {
  if (!newlyImportedIds.size) return;
  const t = setTimeout(() => setNewlyImportedIds(new Set()), 9000);
  return () => clearTimeout(t);
}, [newlyImportedIds]);

function getAllCardIds(b) {
  const out = new Set();
  if (!b?.columns) return out;
  for (const k of Object.keys(b.columns)) {
    for (const c of (b.columns[k].items || [])) out.add(String(c.id));
  }
  return out;
}

function stableNormalize(value) {
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableNormalize(value[key])])
    );
  }
  return value;
}

function normalizeCardForDiff(card, { ignoreUpdatedAt = false } = {}) {
  if (!card || typeof card !== "object") return card;
  const { columnId, status, updatedAt, column, ...rest } = card;
  const base = { ...rest };
  if (!ignoreUpdatedAt && typeof updatedAt !== "undefined") {
    base.updatedAt = updatedAt;
  }
  return stableNormalize(base);
}

function mapCardsWithColumn(boardData) {
  const map = new Map();
  if (!boardData?.columns) return map;
  for (const [colId, col] of Object.entries(boardData.columns)) {
    for (const card of col?.items || []) {
      if (!card || typeof card.id === "undefined" || card.id === null) continue;
      map.set(String(card.id), { card, columnId: colId });
    }
  }
  return map;
}

function cardMatchesAreaFilter(card, targetAreaId) {
  if (!card) return false;
  if (!targetAreaId) return true;
  if (card.isArea && card.cardKind !== "area") return String(card.id) === targetAreaId;
  if (!card.areaCardId) return false;
  return String(card.areaCardId) === targetAreaId;
}

function cardMatchesSearch(card, needle) {
  if (!needle) return true;
  if (!card) return false;
  try {
    return JSON.stringify(card).toLowerCase().includes(needle);
  } catch {
    return false;
  }
}

function vehicleMatchesSearch(vehicle, needle) {
  if (!needle) return true;
  if (!vehicle) return false;
  try {
    return JSON.stringify(vehicle).toLowerCase().includes(needle);
  } catch {
    return false;
  }
}

function getCardById(boardData, cardId) {
  if (!boardData?.columns) return null;
  const lookupId = String(cardId);
  for (const col of Object.values(boardData.columns)) {
    for (const entry of col?.items || []) {
      if (String(entry?.id) === lookupId) {
        return entry;
      }
    }
  }
  return null;
}

const triggerFilterPulse = (durationMs = 8000) => {
  setFilterPulseActive(true);
  if (filterPulseTimerRef.current) {
    clearTimeout(filterPulseTimerRef.current);
  }
  filterPulseTimerRef.current = setTimeout(() => {
    setFilterPulseActive(false);
    filterPulseTimerRef.current = null;
  }, durationMs);
};

function updatePulseForNewBoard({ oldIds, oldBoard, newBoard, pulseMs = 8000 }) {
  const now = Date.now();
  const previousBoard = oldBoard ?? prevBoardRef.current;
  const previousIds = oldIds ?? getAllCardIds(previousBoard);
  const newIds = getAllCardIds(newBoard);
  const added = new Set();
  for (const id of newIds) if (!previousIds.has(id)) added.add(id);

  const suppressed = suppressPulseIdsRef.current;

  const filteredAdded = new Set(
    [...added].filter((id) => !suppressed.has(String(id)))
  );

  const changedIds = new Set();
  if (previousBoard && newBoard) {
    const prevMap = mapCardsWithColumn(previousBoard);
    const nextMap = mapCardsWithColumn(newBoard);

    for (const [id, nextEntry] of nextMap.entries()) {
      if (!prevMap.has(id)) continue;
      if (suppressed.has(String(id))) continue;
      const prevEntry = prevMap.get(id);
      const prevNorm = normalizeCardForDiff(prevEntry.card);
      const nextNorm = normalizeCardForDiff(nextEntry.card);
      const isSame = JSON.stringify(prevNorm) === JSON.stringify(nextNorm);
      if (isSame) continue;

      if (prevEntry.columnId !== nextEntry.columnId) {
        const prevNoUpdated = normalizeCardForDiff(prevEntry.card, { ignoreUpdatedAt: true });
        const nextNoUpdated = normalizeCardForDiff(nextEntry.card, { ignoreUpdatedAt: true });
        const statusOnly = JSON.stringify(prevNoUpdated) === JSON.stringify(nextNoUpdated);
        if (statusOnly) continue;
      }

      changedIds.add(id);
    }
  }

  const eligible = new Set([...filteredAdded, ...changedIds]);

  // Ton: nur neu hinzugekommene Einsätze, die nicht der angemeldete Benutzer angelegt hat
  // (lokal angelegte sind schon über `suppressed` ausgeschlossen, createdBy deckt andere
  // Tabs/Geräte desselben Benutzers ab). Geänderte Einsätze markieren nur optisch.
  const myIds = userIdentifiers(user);
  const soundIds = [...filteredAdded].filter((id) => {
    if (knownCardIdsRef.current.has(String(id))) return false;   // schon einmal im Board gewesen
    const card = getCardById(newBoard, id);
    return !isCreatedByUser(card?.createdBy, myIds);
  });

  if (eligible.size > 0) {
    if (now < initialPulseSuppressUntilRef.current) {
      rememberBoardSnapshot(newBoard);
      suppressed.clear();
      return;
    }

    soundPendingRef.current = soundIds.length > 0;
    setNewlyImportedIds(eligible);
    lastPulseTriggerRef.current = now;
    setPulseUntilMs(now + pulseMs);

    if (areaFilter) {
      const filterId = String(areaFilter);
      const hiddenByFilter = [...eligible].some((id) => {
        const card = getCardById(newBoard, id);
        if (!card) return false;
        return !cardMatchesAreaFilter(card, filterId);
      });
      if (hiddenByFilter) {
        triggerFilterPulse(pulseMs);
      }
    }

  }

  rememberBoardSnapshot(newBoard);
  suppressed.clear();
}

useEffect(() => {
  if (!newlyImportedIds.size) return;
  const triggeredAt = lastPulseTriggerRef.current;
  if (!triggeredAt) return;
  if (!soundPendingRef.current) return;          // nur Änderungen / eigene Einsätze -> kein Ton
  soundPendingRef.current = false;
  if (Date.now() < suppressSoundUntilRef.current) return;

  let raf = requestAnimationFrame(() => {
    try { playGong(); } catch {}
  });

  return () => cancelAnimationFrame(raf);
}, [newlyImportedIds]);

  // Sofort-Import
  const [importBusy, setImportBusy] = useState(false);
  const doManualImport = async () => {
    if (importBusy) return;
    setImportBusy(true);
try {
  const oldIds = new Set(prevIdsRef.current);
  const oldBoard = prevBoardRef.current;

  const res = await fetch("/api/import/trigger", { method: "POST", credentials: "include", headers:operationalHeaders(oldBoard) });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Import fehlgeschlagen (HTTP ${res.status}) ${txt}`);
  }

  const result = await res.json().catch(() => ({}));
  const newBoard = await fetchBoard();
  setBoard(newBoard);
  // Sofort-Import hat der angemeldete Benutzer selbst ausgelöst: NUR die von diesem Import
  // angelegten Einsätze gelten als bekannt (kein Ton, auch nicht für ein laufendes Polling).
  // Einsätze, die ein anderer Benutzer währenddessen angelegt hat, lösen weiterhin den Ton aus.
  for (const id of (Array.isArray(result?.createdIds) ? result.createdIds : [])) {
    knownCardIdsRef.current.add(String(id));
  }
  updatePulseForNewBoard({ oldIds, oldBoard, newBoard, pulseMs: 8000 });
} catch (e) {
  alert(e.message || "Import fehlgeschlagen.");
} finally { setImportBusy(false); }

  };

  const openLagekarte = async () => {
    try {
      const res = await fetch("/api/admin/assetproxy/config", {
        credentials: "include",
        cache: "no-store",
      });
      const data = res.ok ? await res.json() : {};
      const url = data?.config?.lagekartUrl
        || "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info";
      const w = window.open(url, "_blank", "noopener,noreferrer");
      if (w) w.opener = null;
    } catch {
      const w = window.open(
        "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info",
        "_blank",
        "noopener,noreferrer"
      );
      if (w) w.opener = null;
    }
  };

  // Clone-Funktionen Fahrzeuge
  const [cloneBusy, setCloneBusy] = useState(false);
  async function cloneVehicleById(vehicleId, assignToCardId) {
    if (cloneBusy) return;
    const v = vehiclesById.get(vehicleId);
    if (!v) return;
    const baseId = String(v.id || "");
    const previousCloneIds = new Set(
      vehicles
        .filter((x) => String(x?.cloneOf || "").trim() === baseId)
        .map((x) => String(x?.id))
    );
    setCloneBusy(true);
    try {
      const cloneLabel = v.label || v.id;
      const targetCard = assignToCardId ? getCardById(safeBoard, assignToCardId) : null;
      if (targetCard && !sameOperationalScope(v, targetCard)) throw new Error("Arbeitsbereich wurde gewechselt.");
      const js = await createVehicle({ ort: v.ort || "", label: cloneLabel, mannschaft: 0, cloneOf: v.id }, v);
      if (js?.error) throw new Error(js.error);
      const vList = await fetchVehicles();
      setVehicles(vList);

      let newId = js?.vehicle?.id;
      if (!newId) {
        const hit = vList.find((x) => {
          if (!x) return false;
          const idStr = String(x.id || "");
          if (!idStr || previousCloneIds.has(idStr)) return false;
          if (String(x.ort || "") !== String(v.ort || "")) return false;
          const target = String(x.cloneOf || "").trim();
          return target === baseId;
        });
        newId = hit?.id;
      }
      if (assignToCardId && newId) { await assignVehicle(assignToCardId, newId, {}, targetCard); markLocalChange(assignToCardId); }
      const nextBoard = await fetchBoard();
      setBoard(nextBoard);
      rememberBoardSnapshot(nextBoard);
    } catch (e) {
      alert(e.message || "Clone fehlgeschlagen");
    } finally { setCloneBusy(false); }
  }

  const vehiclesById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);

  async function handleVehicleAvailabilityChange(vehicle, nextAvailable) {
    if (!canManageFreeUnits) return;
    if (!vehicle) return;
    const idStr = String(vehicle.id ?? "").trim();
    if (!idStr) return;
    const target = nextAvailable === true;
    const prevValue = vehicle.available !== false;
    if (prevValue === target) return;

    let untilIso = null, reason = null;
    if (!target) {
      const label = typeof vehicle.label === "string" && vehicle.label.trim()
        ? `Einheit ${vehicle.label.trim()}`
        : "die Einheit";
      const result = askDuration(label);
      if (result.cancelled) {
        return;
      }
      untilIso = result.untilIso;
      reason = result.reason;
    }

    const prevUntilIso = vehicleUnavailableUntilRef.current.get(idStr) || null;
    const existingTimer = vehicleAvailabilityTimersRef.current.get(idStr);
    if (existingTimer) {
      clearTimeout(existingTimer.timeout);
      vehicleAvailabilityTimersRef.current.delete(idStr);
    }

    if (target) {
      vehicleUnavailableUntilRef.current.delete(idStr);
    } else if (untilIso) {
      vehicleUnavailableUntilRef.current.set(idStr, untilIso);
    } else {
      vehicleUnavailableUntilRef.current.delete(idStr);
    }

    setVehicles((prev) =>
      prev.map((item) =>
        String(item?.id ?? "") === idStr
          ? { ...item, available: target, unavailableUntil: untilIso || null, unavailableReason: reason }
          : item
      )
    );
    try {
      const response = await updateVehicleAvailability(idStr, target, untilIso, vehicle, reason);
      if (target) {
        vehicleUnavailableUntilRef.current.delete(idStr);
        setVehicles((prev) =>
          prev.map((item) =>
            String(item?.id ?? "") === idStr ? { ...item, unavailableUntil: null } : item
          )
        );
        return;
      }
      const rawServerUntil = response && typeof response.until === "string" ? response.until : null;
      const parsed = rawServerUntil ? Date.parse(rawServerUntil) : NaN;
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        const normalized = new Date(parsed).toISOString();
        vehicleUnavailableUntilRef.current.set(idStr, normalized);
        setVehicles((prev) =>
          prev.map((item) =>
            String(item?.id ?? "") === idStr ? { ...item, unavailableUntil: normalized } : item
          )
        );
        scheduleVehicleAutoEnable(idStr, normalized, vehicle);
      } else {
        vehicleUnavailableUntilRef.current.delete(idStr);
        setVehicles((prev) =>
          prev.map((item) =>
            String(item?.id ?? "") === idStr ? { ...item, unavailableUntil: null } : item
          )
        );
      }
    } catch (error) {
      console.error(error);
      if (prevUntilIso) {
        vehicleUnavailableUntilRef.current.set(idStr, prevUntilIso);
        scheduleVehicleAutoEnable(idStr, prevUntilIso, vehicle);
      } else {
        vehicleUnavailableUntilRef.current.delete(idStr);
      }
      setVehicles((prev) =>
        prev.map((item) =>
          String(item?.id ?? "") === idStr
            ? { ...item, available: prevValue, unavailableUntil: prevUntilIso || null, unavailableReason: vehicle.unavailableReason }
            : item
        )
      );
      alert(error?.message || "Verfügbarkeit der Einheit konnte nicht gespeichert werden.");
    }
  }

  async function handleGroupAvailabilityChange(name, nextAvailable) {
    if (!canManageFreeUnits) return;
    const groupName = String(name ?? "").trim();
    if (!groupName) return;
    const target = nextAvailable === true;
    const prevValue = groupAvailability.get(groupName) ?? true;
    const prevVehicleAvailability = new Map();
    for (const item of vehicles) {
      if (String(item?.ort ?? "") === groupName) {
        const idStr = String(item?.id ?? "");
        if (idStr) {
          prevVehicleAvailability.set(idStr, {
            available: item?.available !== false,
            unavailableReason: item.unavailableReason, groupUnavailableReason: item.groupUnavailableReason,
            unavailableUntil:
              typeof item?.unavailableUntil === "string" && item.unavailableUntil.trim()
                ? item.unavailableUntil
                : null,
          });
        }
      }
    }
    if (prevValue === target) return;

    let untilIso = null, reason = null;
    if (!target) {
      const result = askDuration(`Gruppe ${groupName}`);
      if (result.cancelled) {
        return;
      }
      untilIso = result.untilIso;
      reason = result.reason;
    }

    const prevGroupUntil = groupUnavailableUntilRef.current.get(groupName) || null;
    const existingTimer = groupAvailabilityTimersRef.current.get(groupName);
    if (existingTimer) {
      clearTimeout(existingTimer.timeout);
      groupAvailabilityTimersRef.current.delete(groupName);
    }

    if (target) {
      groupUnavailableUntilRef.current.delete(groupName);
      for (const [idStr, prevEntry] of prevVehicleAvailability.entries()) {
        const prevUntil = prevEntry?.unavailableUntil || null;
        if (prevUntil) {
          vehicleUnavailableUntilRef.current.set(idStr, prevUntil);
        } else {
          vehicleUnavailableUntilRef.current.delete(idStr);
        }
      }
    } else {
      if (untilIso) {
        groupUnavailableUntilRef.current.set(groupName, untilIso);
      } else {
        groupUnavailableUntilRef.current.delete(groupName);
      }
      for (const idStr of prevVehicleAvailability.keys()) {
        if (untilIso) {
          vehicleUnavailableUntilRef.current.set(idStr, untilIso);
        } else {
          vehicleUnavailableUntilRef.current.delete(idStr);
        }
      }
    }

    setGroupAvailability((prev) => {
      const next = new Map(prev);
      next.set(groupName, target);
      return next;
    });

    setVehicles((prev) =>
      prev.map((item) => {
        if (String(item?.ort ?? "") !== groupName) return item;
        const idStr = String(item?.id ?? "");
        if (!idStr) return item;
        if (target) {
          const prevEntry = prevVehicleAvailability.get(idStr);
          const prevAvailable = prevEntry?.available ?? true;
          const prevUntil = prevEntry?.unavailableUntil || null;
          return {
            ...item,
            groupAvailable: true,
            unavailableReason: null, groupUnavailableReason: null,
            available: prevAvailable,
            unavailableUntil: prevUntil,
          };
        }
        return {
          ...item,
          groupAvailable: false,
          unavailableReason: reason, groupUnavailableReason: reason,
          available: false,
          unavailableUntil: untilIso || null,
        };
      })
    );

    try {
      const response = await updateGroupAvailability(groupName, target, untilIso, vehicles.find(v => v.ort === groupName), reason);
      if (target) {
        groupUnavailableUntilRef.current.delete(groupName);
        return;
      }
      const rawServerUntil = response && typeof response.until === "string" ? response.until : null;
      const parsed = rawServerUntil ? Date.parse(rawServerUntil) : NaN;
      if (Number.isFinite(parsed) && parsed > Date.now()) {
        const normalized = new Date(parsed).toISOString();
        groupUnavailableUntilRef.current.set(groupName, normalized);
        for (const idStr of prevVehicleAvailability.keys()) {
          vehicleUnavailableUntilRef.current.set(idStr, normalized);
        }
        setVehicles((prev) =>
          prev.map((item) =>
            String(item?.ort ?? "") === groupName
              ? { ...item, unavailableUntil: normalized, groupAvailable: false, available: false }
              : item
          )
        );
        scheduleGroupAutoEnable(groupName, normalized, vehicles.find(v => v.ort === groupName));
      } else {
        groupUnavailableUntilRef.current.delete(groupName);
        setVehicles((prev) =>
          prev.map((item) =>
            String(item?.ort ?? "") === groupName
              ? { ...item, unavailableUntil: null, groupAvailable: false, available: false }
              : item
          )
        );
      }
    } catch (error) {
      console.error(error);
      if (prevGroupUntil) {
        groupUnavailableUntilRef.current.set(groupName, prevGroupUntil);
        scheduleGroupAutoEnable(groupName, prevGroupUntil, vehicles.find(v => v.ort === groupName));
      } else {
        groupUnavailableUntilRef.current.delete(groupName);
      }
      setGroupAvailability((prev) => {
        const next = new Map(prev);
        next.set(groupName, prevValue);
        return next;
      });
      setVehicles((prev) =>
        prev.map((item) => {
          if (String(item?.ort ?? "") !== groupName) return item;
          const idStr = String(item?.id ?? "");
          if (!idStr) return item;
          const prevEntry = prevVehicleAvailability.get(idStr);
          const prevAvailable = prevEntry?.available ?? true;
          const prevUntil = prevEntry?.unavailableUntil || null;
          if (prevUntil) {
            vehicleUnavailableUntilRef.current.set(idStr, prevUntil);
          } else {
            vehicleUnavailableUntilRef.current.delete(idStr);
          }
          return {
            ...item,
            groupAvailable: prevValue,
            unavailableReason: prevEntry?.unavailableReason, groupUnavailableReason: prevEntry?.groupUnavailableReason,
            available: prevValue ? prevAvailable : false,
            unavailableUntil: prevValue ? prevUntil : null,
          };
        })
      );
      alert(error?.message || "Verfügbarkeit der Gruppe konnte nicht gespeichert werden.");
    }
  }

  const cloneIdSet = useMemo(() => {
    const clones = new Set();
    const isCloneMarker = (value) =>
      value === true || (typeof value === "string" && value.trim().toLowerCase() === "clone");
    for (const veh of vehicles) {
      if (!veh || typeof veh.id === "undefined") continue;
      const idStr = String(veh.id);
      if (!idStr) continue;
      const cloneTag = typeof veh.cloneOf === "string" ? veh.cloneOf.trim() : "";
      if (cloneTag) {
        clones.add(idStr);
        continue;
      }
      if (veh.isClone === true || isCloneMarker(veh.clone)) {
        clones.add(idStr);
      }
    }
    return clones;
  }, [vehicles]);
  const isCloneId = (id) => cloneIdSet.has(String(id));
  // Always aggregate from the unfiltered board, even in Stab view or search.
  const sectionTotalsById = useMemo(
    () => sectionResourceTotals(safeBoard, vehiclesById, cloneIdSet),
    [safeBoard, vehiclesById, cloneIdSet]
  );

  const personnel=useMemo(()=>workplace?personnelOverview(safeBoard,vehicles,cloneIdSet,groupAvailability):null,[workplace,safeBoard,vehicles,cloneIdSet,groupAvailability]);
  const assignedBrigades=useMemo(()=>{
    const ids=new Set(Object.entries(safeBoard.columns??{}).flatMap(([colId,col])=>colId==="erledigt"?[]:(col.items??[]).filter(c=>!c.archived).flatMap(c=>c.assignedVehicles??[])).map(String));
    return new Set(vehicles.filter(v=>ids.has(String(v.id))).map(v=>v.ort));
  },[safeBoard,vehicles]);
  async function refreshBrigadeCrew(name){
    if(workplace?.id!=="S1"||!canEditPersonnel({role:"S1"})||assignedBrigades.has(name))throw Error("Mannschaftsstärke derzeit nicht bearbeitbar");
    const context=vehicles.find(v=>v.ort===name);
    const next=await fetchVehicles();
    if(!context||!sameOperationalScope(context,next))throw Error("Einsatz wurde gewechselt. Bitte Mannschaftsstärke erneut prüfen.");
    const members=next.filter(v=>v.ort===name);
    if(!members.length||members.some(v=>!Number.isSafeInteger(v.mannschaft)||v.mannschaft<0))throw Error("Mannschaftsstärke unvollständig");
    setVehicles(next);
    return members.reduce((sum,v)=>sum+v.mannschaft,0);
  }
  async function handleBrigadeCrew(name,total,expectedTotal){
    if(workplace?.id!=="S1"||!canEditPersonnel({role:"S1"})||assignedBrigades.has(name))throw Error("Mannschaftsstärke derzeit nicht bearbeitbar");
    const context=vehicles.find(v=>v.ort===name);
    await updateBrigadeCrew(name,total,expectedTotal,context);
    const next=await fetchVehicles();
    if(!sameOperationalScope(context,next))throw Error("Einsatz wurde gewechselt. Bitte Mannschaftsstärke erneut prüfen.");
    setVehicles(next);
  }


  const [nearbyDistById, setNearbyDistById] = useState(new Map()); // unitId -> distanceKm|null
  const vehiclesByIdObj = useMemo(() => {
    const o = {}; for (const [k, v] of vehiclesById.entries()) o[k] = v; return o;
  }, [vehiclesById]);

  const assignedIds = useMemo(() => {
    const s = new Set(); const cols = safeBoard?.columns || {};
    for (const k of Object.keys(cols))
      for (const c of cols[k].items || [])
        for (const vid of c.assignedVehicles || []) s.add(vid);
    return s;
  }, [safeBoard]);

  const assignedGroups = useMemo(() => {
    const set = new Set();
    for (const id of assignedIds) {
      const vehicle = vehiclesById.get(id);
      const ort = typeof vehicle?.ort === "string" ? vehicle.ort : "";
      if (ort) set.add(ort);
    }
    return set;
  }, [assignedIds, vehiclesById]);

  const freeVehicles = useMemo(
    () =>
      vehicles.filter(
        (v) =>
          v &&
          typeof v.id !== "undefined" &&
          !assignedIds.has(v.id) &&
          !cloneIdSet.has(String(v.id))
      ),
    [vehicles, assignedIds, cloneIdSet]
  );

  const freeByOrt = useMemo(() => {
    const map = {};
    for (const v of freeVehicles) {
      const k = v.ort || "Unbekannt";
      (map[k] ??= []).push(v);
    }
    for (const k of Object.keys(map))
      map[k].sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id));
    return Object.entries(map).sort((a, b) => a[0].localeCompare(b[0]));
  }, [freeVehicles]);

  const visibleFreeByOrt = useMemo(() => {
    const groups = new Map(freeByOrt);
    // A brigade remains draggable even if all its vehicles are already assigned.
    for (const v of vehicles) {
      if (v?.ort && !cloneIdSet.has(String(v.id)) && !groups.has(v.ort)) groups.set(v.ort, []);
    }
    return [...groups].filter(([ort, list]) => !hasSearch ||
      vehicleMatchesSearch({ort}, searchNeedle) || list.some(v => vehicleMatchesSearch(v, searchNeedle)))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([ort, list]) => [ort, hasSearch ? list.filter(v => vehicleMatchesSearch(v, searchNeedle)) : list]);
  }, [freeByOrt, hasSearch, searchNeedle, vehicles, cloneIdSet]);

  // Gruppen Collapse-Init
  useEffect(() => {
    if (!unlocked) return;
    const raw = localStorage.getItem("ff_collapsed_groups");
    if (raw) return;
    if (!freeByOrt.length) return;
    const all = freeByOrt.map(([ort]) => ort);
    setCollapsedGroups(new Set(all));
    localStorage.setItem("ff_collapsed_groups", JSON.stringify(all));
  }, [unlocked, freeByOrt]);

useEffect(() => {
  if (!unlocked) return;
  let t = setInterval(async () => {
    try {
      const s = await fetch("/api/activity/status", { cache: "no-store", credentials: "include" }).then(r => r.json());
      if (typeof s?.auto?.enabled === "boolean" && s.auto.enabled !== autoEnabled) {
        setAutoEnabled(!!s.auto.enabled);
      }
      if (typeof s?.auto?.demoMode === "boolean" && s.auto.demoMode !== demoMode) {
        setDemoMode(!!s.auto.demoMode);
      }
    } catch {}
  }, 3000);
  return () => clearInterval(t);
}, [unlocked, autoEnabled, demoMode]);

  // Optimistisches lokales Verschieben einer Karte zwischen Spalten
  function moveCardLocally(b, cardId, from, to) {
    if (!b || !b.columns || from === to) return b;
    const card = (b.columns[from]?.items || []).find((c) => c?.id === cardId);
    if (!card) return b;
    return {
      ...b,
      columns: {
        ...b.columns,
        [from]: { ...b.columns[from], items: b.columns[from].items.filter((c) => c?.id !== cardId) },
        [to]: { ...b.columns[to], items: [card, ...(b.columns[to]?.items || [])] },
      },
    };
  }

  // Optimistisches lokales Umsortieren innerhalb einer Spalte
  function reorderCardLocally(b, colId, oldIndex, newIndex) {
    if (!b || !b.columns || oldIndex === newIndex) return b;
    const items = b.columns[colId]?.items || [];
    if (oldIndex < 0 || oldIndex >= items.length) return b;
    const reordered = arrayMove(items, oldIndex, newIndex);
    return {
      ...b,
      columns: {
        ...b.columns,
        [colId]: { ...b.columns[colId], items: reordered },
      },
    };
  }

  function getCardCol(b, id) {
    for (const k of ["neu", "in-bearbeitung", "erledigt"])
      if ((b.columns[k].items || []).some((c) => c?.id === id)) return k;
    return null;
  }
  function getCardById(b, id) {
    for (const k of ["neu", "in-bearbeitung", "erledigt"]) {
      const hit = (b.columns[k].items || []).find((c) => c?.id === id);
      if (hit) return hit;
    }
    return null;
  }
  const totalsNeu = totalsForColumn(visibleBoard, "neu", vehiclesById, cloneIdSet);
  const totalsWip = totalsForColumn(visibleBoard, "in-bearbeitung", vehiclesById, cloneIdSet);
  const totalsDone = totalsForColumn(visibleBoard, "erledigt", vehiclesById, cloneIdSet);
  const parseAlertedTokens = (s) =>
    String(s || "").split(/[;,\n]/).map(x => x.trim()).filter(Boolean);
  const norm = (s) => String(s || "")
    .normalize?.("NFD").replace?.(/\p{Diacritic}/gu, "")
    .replace(/^\s*FF\s+/i, "").replace(/[._\-\/]+/g, " ")
    .replace(/\s+/g, " ").toLowerCase().trim();

  function addAllAlertedMatches(card, vehicles, idsSet, distMap) {
    const toks = parseAlertedTokens(card?.alerted).map(norm);
    if (!toks.length) return;
    for (const v of vehicles) {
      const ortOk   = toks.some(t => norm(v?.ort)   === t);
      const labelOk = toks.some(t => norm(v?.label) === t);
      if (ortOk || labelOk) {
        const vid = String(v.id);
        idsSet.add(vid);
        if (!distMap.has(vid)) distMap.set(vid, null);
      }
    }
  }

  // === PROXIMITY: Klick auf 🚒 in Karte (nur „Neu“) ===
  async function onVehiclesIconClick(card, colId) {
    if (colId !== "neu" || !card?.id) return;
    try {
      const r = await fetchNearby(card.id);
      if (!r?.ok) {
        alert(r?.error || "Für diesen Einsatz sind keine Koordinaten hinterlegt.");
      }
      const ids = new Set((r?.units || []).map(u => String(u.unitId)));
      if (card?.alerted) {
        const alertedTokens = parseAlertedTokens(card.alerted).map(norm);
        for (const v of freeVehicles) {
          const matchOrt   = alertedTokens.some(t => norm(v.ort)   === norm(t));
          const matchLabel = alertedTokens.some(t => norm(v.label) === norm(t));
          if (matchOrt || matchLabel) ids.add(String(v.id));
        }
      }
      setNearBySet(ids);
      setPulseUntilMs(Date.now() + 3000);

      const m = new Map();
      for (const u of (r?.units || [])) {
        const val = Number(u?.distanceKm);
        m.set(String(u.unitId), Number.isFinite(val) ? val : null);
      }
      if (ids.size === 0 && card?.alerted) addAllAlertedMatches(card, freeVehicles, ids, m);
      setNearbyDistById(m);

      const freeIds = new Set((r?.units || []).filter(u => !u.assigned).map(u => String(u.unitId)));
      const freeUniverse = new Set(freeVehicles.map(v => String(v.id)));
      const expandIds = new Set([...freeIds, ...[...ids].filter(id => freeUniverse.has(id))]);

      const alertedTokens = parseAlertedTokens(card?.alerted).map(norm);
      const alertedOrte = new Set();
      if (alertedTokens.length && freeVehicles.length > 0) {
        for (const [ort, list] of freeByOrt) {
          if (list.length === 0) continue;
          const match = alertedTokens.some(t => norm(ort) === norm(t));
          if (match) alertedOrte.add(ort);
        }
      }

      const openOrte = [];
      for (const [ort, list] of freeByOrt) {
        const hasNearby = list.some(v => expandIds.has(String(v.id)));
        if (hasNearby || alertedOrte.has(ort)) openOrte.push(ort);
      }
      setCollapsedOnly(openOrte);

      clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = setTimeout(() => {
        setNearBySet(new Set());
        setPulseUntilMs(0);
        setNearbyDistById(new Map());
      }, 3200);
    } catch (e) {
      console.error("fetchNearby failed:", e);
    }
  }

  const [collapsedGroups, setCollapsedGroups] = useState(() => {
    try {
      const raw = localStorage.getItem("ff_collapsed_groups");
      return new Set(raw ? JSON.parse(raw) : []);
    } catch { return new Set(); }
  });
  const isCollapsed = (ort) => collapsedGroups.has(ort);
  const setCollapsed = (ort, collapsed) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (collapsed) next.add(ort); else next.delete(ort);
      localStorage.setItem("ff_collapsed_groups", JSON.stringify([...next]));
      return next;
    });
  };

  const setCollapsedOnly = (openOrte = []) => {
    setCollapsedGroups(() => {
      const allOrte = freeByOrt.map(([o]) => o);
      const next = new Set(allOrte);
      for (const o of openOrte) next.delete(o);
      localStorage.setItem("ff_collapsed_groups", JSON.stringify([...next]));
      return next;
    });
  };
  const setCollapsedAll = (collapse = true) => {
    setCollapsedGroups(() => {
      const allOrte = freeByOrt.map(([o]) => o);
      const next = collapse ? new Set(allOrte) : new Set();
      localStorage.setItem("ff_collapsed_groups", JSON.stringify([...next]));
      return next;
    });
  };
  const toggleAllFreeGroups = () => {
    const allOrte = freeByOrt.map(([o]) => o);
    const areAllCollapsed = allOrte.length > 0 && allOrte.every(o => collapsedGroups.has(o));
    setCollapsedAll(!areAllCollapsed);
  };

  // === DND ===
  const [activeDrag, setActiveDrag] = useState(null);
  const [overColId, setOverColId] = useState(null); // (7) Hover-Spalte
  const lastOverRef = useRef(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } })
  );

  const onDragOver = (e) => {
    const over = e?.over; if (!over) { setOverColId(null); return; }
    const oid = String(over.id || "").replace(/^personnel-target:/,"card:");
    lastOverRef.current = oid;
    if (oid.startsWith("col:")) setOverColId(oid.slice(4));
    else if (oid.startsWith("card:")) {
      const col = getCardCol(safeBoard, oid.slice(5));
      setOverColId(col);
    } else setOverColId(null);
  };

  const confirmDoneTransition = () => window.confirm("Sind sie sicher?");

  const selectPersonnelTarget = async (rows, targetId, groupName) => {
    try {
      if (!targetId) {
        let current=safeBoard;
        for (const {card,vehicle} of rows) if (card) {
          await handleUnassign(card.id,vehicle.id,getCardById(current,card.id));
          current=await fetchBoard();
        }
      } else {
        const card=getCardById(safeBoard,targetId);
        const sources=Object.fromEntries(rows.map(row=>[row.vehicle.id,row.card?.id??null]));
        const result=groupName?await assignFireBrigade(targetId,groupName,sources,card):await assignVehicle(targetId,rows[0].vehicle.id,sources,card);
        markLocalChange(...(result?.changedIds??[targetId]));
      }
      const [nextBoard,nextVehicles]=await Promise.all([fetchBoard(),fetchVehicles()]);
      setBoard(nextBoard);setVehicles(nextVehicles);rememberBoardSnapshot(nextBoard);
    } catch(error){alert(error.message);}
  };
  const onDragEnd = async (e,personnelContext=personnelWorkspace) => {
    const personnelOnly=personnelContext||readOnly;
    if (personnelOnly && !canManageWorkplacePersonnel) { setOverColId(null); setActiveDrag(null); lastOverRef.current = null; return; }
    setOverColId(null);
    const { active, over } = e;
    const startBoard = dragBoardContext.current;
    dragBoardContext.current = null;
    if (!sameOperationalScope(startBoard, safeBoard)) { setActiveDrag(null); lastOverRef.current = null; return; }
    const dragCard = id => getCardById(startBoard || safeBoard, id);
    setActiveDrag(null);
    // Fallback: use last known over target if over is null (e.g. pointer left droppable area)
    const resolvedOver = over || (!personnelOnly&&lastOverRef.current ? { id: lastOverRef.current } : null);
    lastOverRef.current = null;
    if (!active || !resolvedOver) return;
    const aid = String(active.id || "");
    const oid = String(resolvedOver.id || "").replace(/^personnel-target:/,"card:");
    if(personnelOnly&&!personnelDropAllowed({activeId:aid,overId:oid,getCard:dragCard}))return;

    if (aid.startsWith("brigade:") && oid.startsWith("card:")) {
      const name = aid.slice("brigade:".length);
      const targetId = oid.slice(5);
      const group = vehicles.filter(v => v?.ort === name && !cloneIdSet.has(String(v.id)));
      if (group.some(v => !sameOperationalScope(v, startBoard))) return;
      const ids = new Set(group.map(v => String(v.id)));
      const expectedSources = Object.create(null);
      for (const col of Object.values(safeBoard.columns)) {
        for (const card of col.items || []) {
          if (card.id === targetId) continue;
          for (const vid of card.assignedVehicles || []) {
            if (ids.has(String(vid))) expectedSources[String(vid)] = card.id;
          }
        }
      }
      const conflicts = Object.keys(expectedSources).length;
      if(personnelOnly&&Object.values(expectedSources).some(id=>!personnelAssignmentTarget(dragCard(id))))return;
      if (conflicts && !window.confirm(`${conflicts} Fahrzeug(e) von ${name} sind bereits anderweitig zugeordnet. Alle Fahrzeuge auf diese Kachel verschieben?`)) return;
      dragTimestampRef.current = Date.now();
      try {
        const result = await assignFireBrigade(targetId, name, expectedSources, dragCard(targetId));
        markLocalChange(...(result.changedIds || [targetId]));
        const [nextBoard, nextVehicles] = await Promise.all([fetchBoard(), fetchVehicles()]);
        setBoard(nextBoard); setVehicles(nextVehicles); rememberBoardSnapshot(nextBoard);
      } catch (error) { alert(`Feuerwehr konnte nicht zugeordnet werden: ${error.message}`); }
      return;
    }

    // Chip von Karte A -> Karte B
    if (aid.startsWith("ass:") && oid.startsWith("card:")) {
      const [, fromCardId, vehicleId] = aid.split(":");
      const toCardId = oid.slice(5);
      if (fromCardId && vehicleId && toCardId && fromCardId !== toCardId) {
        dragTimestampRef.current = Date.now();
        try {
          await assignVehicle(toCardId, vehicleId, { [vehicleId]: fromCardId }, dragCard(toCardId));
          markLocalChange(fromCardId, toCardId);
          const [nextBoard, nextVehicles] = await Promise.all([fetchBoard(), fetchVehicles()]);
          setBoard(nextBoard);
          setVehicles(nextVehicles);
          rememberBoardSnapshot(nextBoard);
        } catch { alert("Einheit konnte nicht umgehängt werden."); }
      }
      return;
    }

    // Freie Einheit -> Karte
    if (aid.startsWith("veh:") && oid.startsWith("card:")) {
      if (!sameOperationalScope(vehiclesById.get(aid.slice(4)), startBoard)) return;
      dragTimestampRef.current = Date.now();
      try {
        await assignVehicle(oid.slice(5), aid.slice(4), {}, dragCard(oid.slice(5)));
        markLocalChange(oid.slice(5));
        const [nextBoard, nextVehicles] = await Promise.all([fetchBoard(), fetchVehicles()]);
        setBoard(nextBoard);
        setVehicles(nextVehicles);
        rememberBoardSnapshot(nextBoard);
      } catch { alert("Einheit konnte nicht zugewiesen werden."); }
      return;
    }

    // Karte -> Spalte / Karte (Statuswechsel)
    if (aid.startsWith("card:")) {
      const cardId = aid.slice(5);
      const from = getCardCol(safeBoard, cardId);
      if (!from) return;

      if (oid.startsWith("col:")) {
        const to = oid.slice(4);
        if (from !== to) {
          if (to === "erledigt" && from !== "erledigt" && !confirmDoneTransition()) {
            return;
          }
          // Optimistisches Update: Karte sofort lokal verschieben
          setBoard(prev => moveCardLocally(prev, cardId, from, to));
          dragTimestampRef.current = Date.now();
          try {
            await transitionCard({ cardId, from, to, toIndex: 0 }, dragCard(cardId));
            markLocalChange(cardId);
            if (to === "erledigt") {
              const [nextBoard, nextVehicles] = await Promise.all([
                fetchBoard(),
                fetchVehicles(),
              ]);
              setBoard(nextBoard);
              setVehicles(nextVehicles);
              rememberBoardSnapshot(nextBoard);
            } else {
              const nextBoard = await fetchBoard();
              setBoard(nextBoard);
              rememberBoardSnapshot(nextBoard);
            }
          } catch {
            // Rollback: Board vom Server holen
            try { const rb = await fetchBoard(); setBoard(rb); rememberBoardSnapshot(rb); } catch {}
            alert("Statuswechsel konnte nicht gespeichert werden.");
          }
        }
        return;
      }

      if (oid.startsWith("card:")) {
        const targetCardId = oid.slice(5);
        const to = getCardCol(safeBoard, targetCardId);
        if (!to) return;

        if (from === to) {
          // Gleiche Spalte: Reihenfolge per DnD ändern
          const items = safeBoard.columns[from]?.items || [];
          const oldIndex = items.findIndex((c) => c?.id === cardId);
          const newIndex = items.findIndex((c) => c?.id === targetCardId);
          if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
          // Optimistisches Update
          setBoard(prev => reorderCardLocally(prev, from, oldIndex, newIndex));
          dragTimestampRef.current = Date.now();
          try {
            await transitionCard({ cardId, from, to: from, toIndex: newIndex }, dragCard(cardId));
            markLocalChange(cardId);
            const nextBoard = await fetchBoard();
            setBoard(nextBoard);
            rememberBoardSnapshot(nextBoard);
          } catch {
            try { const rb = await fetchBoard(); setBoard(rb); rememberBoardSnapshot(rb); } catch {}
          }
        } else {
          if (to === "erledigt" && from !== "erledigt" && !confirmDoneTransition()) {
            return;
          }
          // Optimistisches Update: Karte sofort lokal verschieben
          setBoard(prev => moveCardLocally(prev, cardId, from, to));
          dragTimestampRef.current = Date.now();
          try {
            await transitionCard({ cardId, from, to, toIndex: 0 }, dragCard(cardId));
            markLocalChange(cardId);
            if (to === "erledigt") {
              const [nextBoard, nextVehicles] = await Promise.all([
                fetchBoard(),
                fetchVehicles(),
              ]);
              setBoard(nextBoard);
              setVehicles(nextVehicles);
              rememberBoardSnapshot(nextBoard);
            } else {
              const nextBoard = await fetchBoard();
              setBoard(nextBoard);
              rememberBoardSnapshot(nextBoard);
            }
          } catch {
            // Rollback: Board vom Server holen
            try { const rb = await fetchBoard(); setBoard(rb); rememberBoardSnapshot(rb); } catch {}
            alert("Statuswechsel konnte nicht gespeichert werden.");
          }
        }
      }
    }
  };

  const onReset = async () => {
    if (!confirm("Board wirklich zurücksetzen?")) return;
    setLoadingReset(true);
    try {
      await resetBoard(board);
      const nextBoard = await fetchBoard();
      setBoard(nextBoard);
      rememberBoardSnapshot(nextBoard);
    } catch { alert("Reset fehlgeschlagen."); }
    finally { setLoadingReset(false); }
  };
  const onPurgeErledigt = async () => {
    const erledigtCount = safeBoard?.columns?.["erledigt"]?.items?.length ?? 0;
    if (!erledigtCount) return;
    if (!confirm(
      `Alle ${erledigtCount} erledigten Kacheln löschen?\n\n` +
      "Die Kacheln werden archiviert und aus der Ansicht entfernt."
    )) return;
    try {
      await purgeErledigtCards(safeBoard);
      const nextBoard = await fetchBoard();
      setBoard(nextBoard);
      rememberBoardSnapshot(nextBoard);
    } catch {
      alert("Erledigt leeren fehlgeschlagen.");
    }
  };
  const onPdf = () => window.open(pdfExportUrl(), "_blank", "noopener,noreferrer");


const createIncident = async ({
    title,
    ort,
    typ,
    isArea = false,
    cardKind,
    areaCardId = null,
    areaColor,
    coordinates = null,
    location = "",
    description = "",
    responsible,
    mapLink,
  }) => {
    const finalAreaId = cardKind === "section" ? null : (areaCardId ? String(areaCardId) : null);
    const payload = {
      isArea: !!isArea,
      cardKind,
      areaCardId: finalAreaId,
    };
    if (isArea) {
      payload.areaColor = areaColor || DEFAULT_AREA_COLOR;
    }
    if (coordinates && Number.isFinite(coordinates?.lat) && Number.isFinite(coordinates?.lng)) {
      payload.lat = Number(coordinates.lat);
      payload.lng = Number(coordinates.lng);
    }
    const locationLabel = typeof location === "string" ? location.trim() : "";
    if (locationLabel) {
      payload.location = locationLabel;
    }
    const noteText = typeof description === "string" ? description.trim() : "";
    if (noteText) {
      payload.description = noteText;
    }
    if (responsible) payload.responsible = responsible;
    if (mapLink) payload.mapLink = mapLink;
    const r = await createCard(title, "neu", 0, ort, typ, payload, createIncidentContext.current || board);
        suppressSoundUntilRef.current = Date.now() + 15000;
   if (r?.card?.id != null) markLocalChange(r.card.id);
    setBoard((prev) => {
      if (!prev || !sameOperationalScope(prev, r.card)) return prev;
      const b = structuredClone(prev);
      // Wiederholte Anlage aus der Lagekarte liefert dieselbe Kachel – nicht doppelt einfügen.
      if (Object.values(b.columns).some((c) => c.items.some((i) => i.id === r.card.id))) return prev;
      b.columns["neu"].items.unshift(r.card);
      rememberBoardSnapshot(b);
      return b;
    });
    return r;
  };

const handleAreaChange = useCallback(async (card, rawAreaId) => {
    if (!card?.id) return;
    const nextAreaId = rawAreaId ? String(rawAreaId) : null;
    try {
      const res = await updateCard(card.id, { areaCardId: nextAreaId }, card);
      syncBoardAndInfo(res?.card, res?.board);
    } catch (err) {
      alert(err?.message || "Abschnitt konnte nicht geändert werden.");
    }
  }, [updateCard, syncBoardAndInfo]);

  const handleSaveIncident = async (cardId, payload) => {
    try {
      if (incidentContactOnly && !canEditContact) throw Error("Keine Kontakt-Bearbeitungsberechtigung");
      const res = incidentContactOnly ? await updateCardResponsible(cardId, payload.responsible, infoCard) : await updateCard(cardId, payload, infoCard);
      syncBoardAndInfo(res?.card, res?.board);
      return res;
    } catch (err) {
      throw err;
    }
  };

  const handleUnassign = async (cardId, vehicleId, c) => {
    await unassignVehicle(cardId, vehicleId, c);
    if (!c.operationalScope) { try { await resetVehiclePosition(vehicleId); } catch {} }
    const [nextBoard, nextVehicles] = await Promise.all([
      fetchBoard(),
      fetchVehicles(),
    ]);
    markLocalChange(cardId);
    setBoard(nextBoard);
    setVehicles(nextVehicles);
    rememberBoardSnapshot(nextBoard);
  };
  const handlePersonnelSave = async (cardToSave,id) => {
    const sectionTotal = sectionTotalsById.get(String(cardToSave.id));
    let manualPersonnel;
    try {
      manualPersonnel = sectionTotal && id !== "erledigt"
        ? sectionDirectPersonnel(editingValue, sectionTotal)
        : editingValue === "" ? null : Number(editingValue);
    } catch (error) {
      alert(error.message);
      return;
    }
    try {
      await setCardPersonnel(cardToSave.id, manualPersonnel, editing?.context);
      markLocalChange(cardToSave.id);
      const nextBoard = await fetchBoard();
      setBoard(nextBoard);
      rememberBoardSnapshot(nextBoard);
    } catch (error) { alert(error.message || "Mannschaftsstärke konnte nicht gespeichert werden."); } finally { setEditing(null); setEditingValue(""); }
  };

  // === Lagekarte: Standarddialog im eigenen Fenster (Rückkanal über BroadcastChannel) ===
  // Die Lagekarte öffnet /?lagekarteRequest=<id>. Ergebnis (gespeichert, abgebrochen, Fehler) geht
  // genau einmal an diese Anfrage zurück; danach schließt sich das Dialogfenster.
  const lagekarteRequestId = useMemo(() => lagekarteRequestIdFromUrl(), []);
  const [lagekarteRequest, setLagekarteRequest] = useState(() => takeLagekarteRequest(lagekarteRequestId));
  const [lagekarteNotice, setLagekarteNotice] = useState(() => (lagekarteRequestId && !lagekarteRequest
    ? "Die Anfrage aus der Lagekarte ist nicht mehr gültig. Bitte in der Lagekarte erneut auslösen." : ""));
  const lagekarteReplied = useRef(false);
  const lagekarteOpened = useRef(false);
  const finishLagekarte = useCallback((result) => {
    if (!lagekarteRequestId || lagekarteReplied.current) return;
    lagekarteReplied.current = true;
    replyToLagekarte(lagekarteRequestId, result);
    setLagekarteRequest(null);
    if (result?.ok || result?.cancelled) setTimeout(() => { try { window.close(); } catch { /* vom Benutzer geöffnet */ } }, 200);
  }, [lagekarteRequestId]);
  useEffect(() => {
    if (!lagekarteRequestId) return undefined;
    if (!lagekarteRequest) { finishLagekarte({ ok: false, error: "Anfrage nicht mehr gültig" }); return undefined; }
    const onUnload = () => finishLagekarte({ ok: false, cancelled: true });
    window.addEventListener("pagehide", onUnload);
    return () => window.removeEventListener("pagehide", onUnload);
  }, [lagekarteRequestId, lagekarteRequest, finishLagekarte]);
  useEffect(() => {
    if (!lagekarteRequest || !board || !policyReady || lagekarteOpened.current) return;
    if (lagekarteRequest.op !== "open" && !canEdit) {
      lagekarteOpened.current = true;
      setLagekarteNotice("Keine Berechtigung, im Einsatzboard Kacheln anzulegen oder zu verknüpfen. Die Zeichnung bleibt unverändert.");
      finishLagekarte({ ok: false, error: "Keine Berechtigung" });
      return;
    }
    if (lagekarteRequest.op === "open") {
      const card = getCardById(board, lagekarteRequest.incidentId);
      lagekarteOpened.current = true;
      if (!card) { setLagekarteNotice("Die verknüpfte Kachel ist nicht mehr im Einsatzboard (erledigt geleert, archiviert oder gelöscht)."); finishLagekarte({ ok: false, error: "Kachel nicht gefunden", missing: true }); return; }
      setInfoCard(card);
      setInfoContactOnly(false);
      setInfoForceEdit(Boolean(lagekarteRequest.titleSuggestion) && canEdit);
      setInfoOpen(true);
      return;
    }
    lagekarteOpened.current = true;
    if (lagekarteRequest.op === "create") { createIncidentContext.current = board; setShowAddModal(true); }
  }, [lagekarteRequest, board, policyReady, canEdit, finishLagekarte]);
  const lagekarteLinkResult = (card, link) => ({ ok: true, op: lagekarteRequest?.op, lid: link?.lid, incidentId: card?.id,
    mapRevision: link?.mapRevision ?? 1, title: card?.content, color: card?.areaColor || null, cardKind: card?.cardKind });
  const onLagekarteLink = async (card) => {
    const r = await linkLagekarteObject({ incidentId: card.id, revision: card.revision, lid: lagekarteRequest.lid,
      geometry: lagekarteRequest.geometry, style: lagekarteRequest.style }, board);
    syncBoardAndInfo(r?.card);
    finishLagekarte(lagekarteLinkResult(r.card, r.link));
  };
  const onUnlinkMap = async (card) => {
    try {
      const r = await unlinkLagekarteObject(card.mapLink.lid, board);
      syncBoardAndInfo(r?.card);
      if (r?.card && infoCard?.id === r.card.id) setInfoCard(r.card);
    } catch (err) { alert(err?.message || "Verknüpfung konnte nicht aufgehoben werden."); }
  };
  const lagekarteOpenUrl = "/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info";
  const onShowInLagekarte = (card) => showInLagekarte(card?.mapLink?.lid, lagekarteOpenUrl);




// Do not display another workplace while the authenticated start routing is pending.
if(route==="/start"||(route.startsWith("/arbeitsplatz/")&&(!workspaceState?.ready||!policyReady)))return <div role="status" className="p-6">Arbeitsansicht wird geladen …</div>;

// Edit: #/protokoll/edit/:nr
if (route.startsWith("/protokoll/edit/")) {
  const qIdx = route.indexOf("?");
  const routePath = qIdx >= 0 ? route.slice(0, qIdx) : route;
  const routeQs = qIdx >= 0 ? route.slice(qIdx + 1) : "";
  const nrStr = routePath.split("/")[3];
  const editNr = Number(nrStr);
  const editParams = new URLSearchParams(routeQs);
  const returnToRaw = editParams.get("returnTo");
  const overviewHash = returnToRaw || "/protokoll";

  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">

      <CornerHelpLogout
        helpHref="/Hilfe_Meldestelle.pdf"
        helpTitle="Hilfe – Meldestelle/Protokoll"
        onAdd={protocolCanEdit && !protocolS3Blocked ? () => { window.location.hash = "/protokoll/neu"; } : undefined}
        addTitle="Neuen Eintrag anlegen"
        navButtons={getNavButtons("meldestelle", hasRole("Admin", user))}
      />
      <header className="flex items-center justify-between p-3 border-b bg-white shadow">
        <h1 className="text-xl font-bold">Meldung – Bearbeiten</h1>
        <button
          onClick={() => { window.location.hash = overviewHash; }}
          className="px-3 py-1.5 rounded-md bg-gray-600 hover:bg-gray-700 text-white"
        >
          Zur Übersicht
        </button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        <ProtokollPage key={route} mode="edit" editNr={editNr} scanId={editParams.get("scan")} operationalInitialScope={parseOperationalScope(editParams.get("coreScope"))} onRequestClose={() => { window.location.hash = overviewHash; }} />
      </div>

    </div>
  );
}

// Neu: #/protokoll/neu
if (route.startsWith("/protokoll/neu")) {
  const neuQIdx = route.indexOf("?");
  const neuQs = neuQIdx >= 0 ? route.slice(neuQIdx + 1) : "";
  const neuParams = new URLSearchParams(neuQs);
  const neuReturnTo = neuParams.get("returnTo");
  const neuOverviewHash = neuReturnTo || "/protokoll";
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Meldestelle.pdf"
        helpTitle="Hilfe – Meldestelle/Protokoll"
        onAdd={protocolCanEdit && !protocolS3Blocked ? () => { window.location.hash = "/protokoll/neu"; } : undefined}
        addTitle="Neuen Eintrag anlegen"
        navButtons={getNavButtons("meldestelle", hasRole("Admin", user))}
      />
      <header className="flex items-center justify-between p-3 border-b bg-white shadow">
        <h1 className="text-xl font-bold">Meldung – Eintrag anlegen</h1>
        <button
          onClick={() => { window.location.hash = neuOverviewHash; }}
          className="px-3 py-1.5 rounded-md bg-gray-600 hover:bg-gray-700 text-white"
        >
          Zur Übersicht
        </button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        <ProtokollPage
          key={route}
          mode="create"
          scanId={neuParams.get("scan")}
          onRequestClose={() => { window.location.hash = neuOverviewHash; }}
        />
      </div>
    </div>
  );
}

// Scan-Eingang der Meldestelle: #/protokoll/scan
if (route.startsWith("/protokoll/scan")) {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Meldestelle.pdf"
        helpTitle="Hilfe – Meldestelle/Protokoll"
        navButtons={getNavButtons("meldestelle", hasRole("Admin", user))}
      />
      <header className="flex items-center justify-between p-3 border-b bg-white shadow">
        <h1 className="text-xl font-bold">Scan-Eingang – Meldezettel</h1>
        <button
          onClick={() => { window.location.hash = "/protokoll"; }}
          className="px-3 py-1.5 rounded-md bg-gray-600 hover:bg-gray-700 text-white"
        >
          Zur Übersicht
        </button>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        <ScanInboxPage />
      </div>
    </div>
  );
}

// Postfach: #/postfach
if (route.startsWith("/postfach")) {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Postfach.pdf"
        helpTitle="Hilfe – Postfach (E-Mail)"
        navButtons={getNavButtons("postfach", hasRole("Admin", user))}
      />
      <div className="flex-1 min-h-0 overflow-hidden">
        <MailboxPage />
      </div>
    </div>
  );
}

// Dateiablage: #/dateien
if (route.startsWith("/dateien")) {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Dateiablage.pdf"
        helpTitle="Hilfe – Dateiablage"
        navButtons={getNavButtons("dateien", hasRole("Admin", user))}
      />
      <div className="flex-1 min-h-0 overflow-hidden">
        <FilesPage />
      </div>
    </div>
  );
}

// Übersicht: #/kontakte
if (route.startsWith("/kontakte")) {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Kontakte.pdf"
        helpTitle="Hilfe – Kontakte"
        navButtons={getNavButtons("kontakte", hasRole("Admin", user))}
      />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <User_Contacts />
      </div>
    </div>
  );
}

// Protokolle (Downloads) – vor dem Meldestellen-Prefix prüfen.
if (route.split("?")[0] === "/protokolle") {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Protokolle.pdf"
        helpTitle="Hilfe – Protokolle"
        navButtons={getNavButtons("protokolle", hasRole("Admin", user))}
      />
      <div className="flex-1 min-h-0 overflow-hidden"><JournalDownloadsPage /></div>
    </div>
  );
}

// Übersicht: #/protokoll
if (route.startsWith("/protokoll")) {
  return (
    <div className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area">
      <CornerHelpLogout
        helpHref="/Hilfe_Meldestelle.pdf"
        helpTitle="Hilfe – Meldestelle/Protokoll"
        onAdd={protocolCanEdit && !protocolS3Blocked ? () => { window.location.hash = "/protokoll/neu"; } : undefined}
        addTitle="Neuen Eintrag anlegen"
        navButtons={getNavButtons("meldestelle", hasRole("Admin", user))}
      />
      <header className="flex flex-wrap items-center justify-between gap-3 p-3 border-b bg-white shadow">
        <h1 className="text-xl font-bold flex items-center gap-2">
          {simulationActive && <SimulationActiveIcon className="h-5 w-5" />}
          <span>Meldungsübersicht</span>
        </h1>
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2 min-w-0">
  <input
    id="protocolSearch"
    type="search"
    className="w-full sm:w-64 md:w-72 lg:w-80 max-w-full px-3 py-2 text-sm rounded-xl border"
    placeholder="Suche…"
    value={protocolSearch}
    onChange={(e) => setProtocolSearch(e.target.value)}
    aria-label="Suche Meldungen"
  />
  <div className="flex items-center gap-2">
    <ScanInboxButton />
    {protocolCanEdit && !protocolS3Blocked && <button
      onClick={() => {
        if (!protocolCanEdit || protocolS3Blocked) return;
        const currentHash = window.location.hash.replace(/^#/, "");
        const returnTo = encodeURIComponent(currentHash);
        window.location.hash = `/protokoll/neu?returnTo=${returnTo}`;
      }}
      disabled={!protocolCanEdit || protocolS3Blocked}
      className={`px-3 py-1.5 rounded-md text-white ${
        !protocolCanEdit || protocolS3Blocked
          ? "bg-gray-300 text-gray-600 cursor-not-allowed"
          : "bg-emerald-600 hover:bg-emerald-700"
      }`}
      title={
        !protocolCanEdit
          ? "Keine Berechtigung (Meldestelle)"
          : protocolS3Blocked
            ? "S3 darf nur anlegen, wenn LtStb nicht angemeldet ist"
            : undefined
      }
    >
      + Eintrag anlegen
    </button>}
  </div>
</div>

      </header>
      <div className="flex-1 min-h-0 overflow-y-auto p-3 meldung-overview-wrapper">
        <ProtokollOverview searchTerm={protocolSearch} protocolCanEdit={protocolCanEdit} protocolS3Blocked={protocolS3Blocked} roleFilter={protocolRoleFilter} />
      </div>
    </div>
  );
}


  const tacticalTargets=personnel?.cards.filter(({card})=>!personnelArea(card)&&card.cardKind!=="area")??[];
  const tacticalSelect=(rows,name)=>canEdit&&rows.length>0&&<select aria-label={"Zuweisen an "+name} value="" className="max-w-full border rounded text-xs" onChange={e=>{if(e.target.value)selectPersonnelTarget(rows,e.target.value,name);}}>
    <option value="">Zuweisen an …</option>
    {tacticalTargets.map(({card})=><option key={card.id} value={card.id}>{card.content}</option>)}
  </select>;
  const boardContent = (
        <main className={`einsatz-main ${workplace?"":"watermark-layer"} grid grid-cols-1 md:[grid-template-columns:minmax(180px,220px)_repeat(3,minmax(0,1fr))] gap-2 min-h-0 flex-1 overflow-hidden pr-[var(--fab-safe-margin)]`}>



          {/* Linke Spalte: Einheiten */}
          <div className="flex flex-col gap-2 h-full min-h-0">
          {/* Einheiten (frei) */}
          <section className="bg-white rounded-xl shadow p-3 flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold">
                <button type="button" onClick={toggleAllFreeGroups} title="Alle Gruppen auf/zu klappen"
                        className="underline decoration-dotted hover:opacity-80 focus:outline-none">
                  Einheiten (frei)
                </button>
              </h3>
              {canManageFreeUnits && (
              <button onClick={openVehicleModal} className="px-2 py-1 text-sm rounded bg-emerald-600 text-white">
                + Einheit
              </button>
            )}
            </div>

            <div className="overflow-auto pr-1 flex-1 min-h-0 space-y-3">
              {visibleFreeByOrt.length === 0 && (
                <div className="text-[0.85rem] text-gray-500 italic">
                  {hasSearch ? "Keine Einheiten gefunden." : "— alle Einheiten sind zugewiesen —"}
                </div>
              )}
              {visibleFreeByOrt.map(([ort, list]) => {
                const collapsed = isCollapsed(ort);
                const groupAvailable = groupAvailability.has(ort)
                  ? groupAvailability.get(ort)
                  : true;
                const isAlerted = groupAlerted.get(ort) === true;
                const hasAssigned = assignedGroups.has(ort);
                const brigadeRows=personnel?.rows.filter(r=>r.vehicle.ort===ort)??[];
                const groupVisual = getGroupVisualClasses({
                  available: groupAvailable,
                  alerted: isAlerted,
                  assigned: hasAssigned,
                });
                return (
                  <div
                    key={ort}
                    className={`border rounded-md ${groupVisual.container}`}
                  >
                    <div className="flex items-center justify-between px-2 py-2 gap-2">
                      <BrigadeDragHandle name={ort} disabled={!canEdit || !groupAvailable || ort === "Unbekannt"} />
                      <button
                        type="button"
                        onClick={() => setCollapsed(ort, !collapsed)}
                        className="flex-1 flex items-center justify-between gap-2 text-left"
                        title={collapsed ? "aufklappen" : "zuklappen"}
                      >
                        <span
                          className={`text-xs font-semibold ${groupVisual.label}`}
                        >
                          {ort}{workplace?.id==="S3"&&" · "+brigadeRows.length+" Einh. · "+brigadeRows.reduce((n,r)=>n+(r.vehicle.mannschaft??0),0)+" Mann"}
                        </span>
                      </button>
                      {workplace?.id==="S3"&&tacticalSelect(brigadeRows,ort)}
                      <div className="flex items-center gap-2">
                        <label
                          className="flex items-center gap-1 text-[11px] text-gray-600"
                          title={groupAvailable ? "Gruppe verfügbar" : (list.find(v=>v.groupUnavailableReason)?.groupUnavailableReason || "Gruppe deaktiviert")}
                        >
                          <span className="sr-only">Gruppe verfügbar</span>
                          <input
                            type="checkbox"
                            checked={groupAvailable}
                            onChange={(e) => handleGroupAvailabilityChange(ort, e.target.checked)}
                            disabled={!canManageFreeUnits}
                          />
                        </label>
                        <span className="group-chip">{list.length}</span>
                      </div>
                    </div>

                    {!groupAvailable && list.find(v=>v.groupUnavailableReason)?.groupUnavailableReason && <div className="px-2 pb-1 text-xs text-red-700 break-words">{list.find(v=>v.groupUnavailableReason).groupUnavailableReason}</div>}
                    {!collapsed && (
                      <div className="px-2 pb-2 grid grid-cols-1 gap-1.5">
                        {list.map((v) => {
                          const rawVehicleAvailable = v?.available !== false;
                          const effectiveGroupAvailable = groupAvailability.has(v?.ort || "")
                            ? groupAvailability.get(v?.ort || "")
                            : v?.groupAvailable !== false;
                          const effectiveVehicleAvailable = rawVehicleAvailable && effectiveGroupAvailable;
                          const vehicleForRender =
                            effectiveGroupAvailable === (v?.groupAvailable !== false)
                            && effectiveVehicleAvailable === rawVehicleAvailable
                              ? v
                              : {
                                  ...v,
                                  available: effectiveVehicleAvailable,
                                  groupAvailable: effectiveGroupAvailable,
                                };
                          return (
                            <div key={v.id} className="flex items-center gap-2 justify-between">
                              <DraggableVehicle
                                editable={canEdit && effectiveVehicleAvailable}
                                vehicle={vehicleForRender}
                                pillWidthPx={160}
                                near={nearBySet.has(String(v.id)) && Date.now() < pulseUntilMs}
                                distKm={nearbyDistById.get(String(v.id))}
                              />
                              <label
                                className="flex items-center gap-1 text-[11px] text-gray-600 shrink-0"
                                title={effectiveVehicleAvailable ? "Einheit verfügbar" : "Einheit deaktiviert"}
                              >
                                <span className="sr-only">Einheit verfügbar</span>
                                <input
                                  type="checkbox"
                                  checked={effectiveVehicleAvailable}
                                  onChange={(e) => handleVehicleAvailabilityChange(v, e.target.checked)}
                                  disabled={!canManageFreeUnits || !effectiveGroupAvailable}
                                />
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          </div>

          {/* Spalten */}
          {[
            { id: "neu", title: "Neu", bg: "bg-red-100",          totals: totalsNeu  },
            { id: "in-bearbeitung", title: "In Bearbeitung", bg: "bg-yellow-100", totals: totalsWip  },
            { id: "erledigt", title: "Erledigt", bg: "bg-green-100",   totals: totalsDone },
].map(({ id, title, bg, totals }) => {
            const displayTitle = areaFilterLabel ? `${title}: ${areaFilterLabel}` : title;
            // Display-only filter: totals, allocation, map and board state retain all cards.
            const displayedCards = selectDisplayedCards(visibleBoard.columns[id].items || [], boardViewMode);
            return (
              <div key={id} className={overColId === id ? "drag-over" : ""}>
              <DroppableColumn editable={canEdit}
                colId={id}
                bg={bg}
                title={
                  <>
                    <span className="font-semibold break-words min-w-0">{displayTitle}</span>
                    <span className="flex flex-wrap items-center gap-1.5 justify-end w-full sm:w-auto">
                      <span className="kpi-badge" data-variant="incidents">⬛ {totals.incidents}</span>
                      <span className="kpi-badge" data-variant="areas" title="Abschnitte">🗺️ {totals.areas}</span>
                      <span className="kpi-badge" title="Freie Bereiche">📍 {totals.freeAreas}</span>
                      <span className="kpi-badge" data-variant="units">🚒 {totals.units}</span>
                      <span className="kpi-badge" data-variant="persons">👥 {totals.persons}</span>
                    </span>
                    {canEdit &&
                      id === "erledigt" &&
                      (safeBoard?.columns?.["erledigt"]?.items?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={onPurgeErledigt}
                          className="ml-auto px-2 py-0.5 rounded text-[11px] border border-rose-300 text-rose-700 hover:bg-rose-50 transition-colors shrink-0"
                          title="Alle erledigten Kacheln archivieren (bleiben im JSON erhalten)"
                        >
                          🗑 Leeren
                        </button>
                      )}
                  </>
                }
              >
 <ul
                  className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-2.5 space-y-2.5"
                >
                  <SortableContext
                    items={displayedCards.map((c) => CID(c.id))}
                    strategy={verticalListSortingStrategy}
                  >
                    {displayedCards.map((c) => (
                      <SortableCard editable={canEdit} contactEditable={canEditContact} onEditContact={onEditContact}
                        key={c.id}
                        card={c}
                        colId={id}
                        sectionTotals={sectionTotalsById.get(String(c.id))}
                        vehiclesById={vehiclesById}
						areaOptions={areaOptions}
                        areaLabelById={areaLabelById}
						areaColorById={areaColorById}
                        onAreaChange={canEdit ? handleAreaChange : undefined}
                        onEditCard={canEdit ? (card) => { setInfoCard(card); setInfoContactOnly(false); setInfoForceEdit(true); setInfoOpen(true); } : undefined}
                        distById={nearbyDistById}
                        pillWidthPx={160}
						pulse={newlyImportedIds.has(String(c.id)) && Date.now() < pulseUntilMs}
                        onUnassign={(cardId,vehicleId)=>handleUnassign(cardId,vehicleId,c)}
                        onOpenMap={(_) => setMapCtx({
                          address: c.ort, card: c, board: safeBoard, vehiclesById: vehiclesByIdObj,
                        })}
                        onAdvance={canEdit ? async (card) => {
                        suppressSoundUntilRef.current = Date.now() + 15000;
                        markLocalChange(card.id);
                        if (id === "neu") {
                          await transitionCard({ cardId: card.id, from: "neu", to: "in-bearbeitung", toIndex: 0 }, card);
                          const nextBoard = await fetchBoard();
                          setBoard(nextBoard);
                          rememberBoardSnapshot(nextBoard);
                        } else if (id === "in-bearbeitung") {
                          if (!confirmDoneTransition()) {
                            suppressSoundUntilRef.current = 0;
                            return;
                          }
                          await transitionCard({ cardId: card.id, from: "in-bearbeitung", to: "erledigt", toIndex: 0 }, card);
                          const [nextBoard, nextVehicles] = await Promise.all([
                            fetchBoard(),
                            fetchVehicles(),
                          ]);
                          setBoard(nextBoard);
                          setVehicles(nextVehicles);
                          rememberBoardSnapshot(nextBoard);
                        }
                      } : undefined}
                        onEditPersonnelStart={canEdit ? (card, disp) => { setEditing({ cardId: card.id, context: card }); setEditingValue(disp); } : undefined}
                        editing={editing}
                        editingValue={editingValue}
                        setEditingValue={setEditingValue}
                        onEditPersonnelSave={canEdit ? card=>handlePersonnelSave(card,id) : undefined}
                        onEditPersonnelCancel={canEdit ? () => { setEditing(null); setEditingValue(""); } : undefined}
                        onClone={cloneVehicleById}
                        onVehiclesIconClick={onVehiclesIconClick}
                        nearIds={nearBySet}
                        nearUntilMs={pulseUntilMs}
                        onShowInfo={onShowInfo}
                      />
                    ))}
                  </SortableContext>
                </ul>
              </DroppableColumn>
           </div>
            );
          })}
        </main>);
  return (
    <div
  className="h-screen w-screen bg-gray-100 p-2 md:p-3 overflow-hidden flex flex-col min-h-0 floating-actions-safe-area"
>
      <CornerHelpLogout
        helpHref={workplace?.id==="S6"?"/Hilfe_S6.pdf":workplace?.id==="S3"?"/Hilfe_S3.pdf":workplace?.id==="S1"?"/Hilfe_S1.pdf":"/Hilfe.pdf"}
        helpTitle={workplace?"Hilfe – Arbeitsplatz "+workplace.label:"Hilfe – Einsatzstellen-Übersicht"}
        onAdd={canEdit && showBoardFilters ? openAddModal : undefined}
        addTitle="Einsatz anlegen"
        navButtons={getNavButtons(workplace?"workplace":"einsatz", hasRole("Admin", user))}
      />
      {!board && (
        <div className="fixed inset-0 z-10 bg-black/10 backdrop-blur-sm flex items-center justify-center">
          <div className="px-4 py-2 rounded-lg bg-white shadow">Lade…</div>
        </div>
      )}

      <header className="einsatz-header">
        <div className="flex flex-wrap items-center gap-4">
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
            {simulationActive && <SimulationActiveIcon className="h-5 w-5" />}
            <span>{workplace?"ESAS | "+workplace.label:"Einsatzstellen-Uebersicht"}</span>
          </h1>
          <div
            title={`Quelle: ${importInfo.file || "list_filtered.json"}`}
            className="sync-chip"
          >
            <span>
              Zuletzt geladen: <b>{importInfo.lastLoadedIso
                ? new Date(importInfo.lastLoadedIso).toLocaleTimeString("de-AT", { hour12: false })
                : "\u2013"}</b>
            </span>
          </div>
        </div>

        {tickerText && (
          <div className="flex-1 min-w-[200px] max-w-full sm:min-w-[260px] flex items-center self-center" style={{ height: "var(--ctl-h)" }}>
            <div className="ticker-container w-full h-full flex items-center" aria-live="polite">
              <marquee
                className="ticker-content"
                key={tickerText}
                behavior="scroll"
                direction="left"
                scrollAmount={6}
                onMouseEnter={(event) => {
                  if (typeof event.target.stop === "function") {
                    event.target.stop();
                  }
                }}
                onMouseLeave={(event) => {
                  if (typeof event.target.start === "function") {
                    event.target.start();
                  }
                }}
              >
                <span>{tickerText}</span>
              </marquee>
            </div>
          </div>
        )}

        <div className="toolbar flex flex-wrap items-center gap-2.5 justify-end w-full md:w-auto">

          {personnelWorkspace&&<span className="text-xs">{operationalStatusError||!operationalStatus?"Stabsstatus nicht verfügbar":operationalStatus.active?"Stab aktiv":"Stab inaktiv"}</span>}
          {showBoardViewMode&&<button
            type="button"
            role="switch"
            aria-label="Ansicht Stab / BAWZ"
            aria-checked={boardViewMode === "bawz"}
            title="Stab: nur Abschnitte und freie Bereiche · BAWZ: alle Kacheln"
            onClick={() => {
              const nextMode = boardViewMode === "stab" ? "bawz" : "stab";
              setBoardViewMode(nextMode);
              saveBoardViewMode(nextMode);
            }}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border bg-white px-2.5 py-1.5 text-xs focus-visible:outline-blue-600"
          >
            <span className={boardViewMode === "stab" ? "font-bold text-blue-700" : "text-slate-500"}>Stab</span>
            <span aria-hidden="true" className={`relative h-5 w-9 rounded-full transition-colors ${boardViewMode === "bawz" ? "bg-blue-600" : "bg-slate-400"}`}>
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${boardViewMode === "bawz" ? "translate-x-[18px]" : "translate-x-0.5"} left-0`} />
            </span>
            <span className={boardViewMode === "bawz" ? "font-bold text-blue-700" : "text-slate-500"}>BAWZ</span>
          </button>}
          {showBoardFilters&&<div className={`filter-group ${areaFilter ? "filter-group-active" : ""}`}>
            <span className="filter-group-label">Abschnitt</span>
            <select
              id="areaFilter"
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
            >
              <option value="">Alle anzeigen</option>
              {areaOptions.map((opt) => (
                <option key={opt.id} value={String(opt.id)}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>}

          {showBoardFilters&&<input
            id="boardSearch"
            type="search"
            className="search-input w-full sm:w-48 md:w-56 lg:w-64 max-w-full"
            placeholder="Suche..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            aria-label="Suche Einsaetze"
          />}

          {primaryRoleId ? (
            <UnreadProtocolIndicator roleId={workplace?.id??primaryRoleId} className="mr-1" />
          ) : null}
          {/* Wetter: Warnungen als Hinweis/Ton im Stab */}
          <WeatherAlertIndicator className="mr-1" />
          {!workplace&&<>
          {canEdit&&<button onClick={onPdf} className="header-btn">PDF</button>}


          {canEdit&&<button
            onClick={doManualImport}
            disabled={readOnly || importBusy}
            className="header-btn"
            title="Import sofort ausfuehren"
          >
            {importBusy ? "Import..." : "Import"}
          </button>}

          <button
            onClick={openLagekarte}
            className="header-btn"
            title="Lagekarte in neuem Tab öffnen"
          >
            Lagekarte
          </button>
          </>}

          {workplace&&<button type="button" className="header-btn !px-2 shrink-0" title="Arbeitsansicht konfigurieren"
            aria-label="Arbeitsansicht konfigurieren" aria-expanded={layoutConfigOpen}
            onClick={()=>setLayoutConfigKey(current=>current===workplaceKey?null:workplaceKey)}>
            <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8z"/>
              <path d="m9 3-.6 2.4-2 .9-2.2-1.1-2 3.5 2 1.6v2.4l-2 1.6 2 3.5 2.2-1.1 2 .9.6 2.4h4l.6-2.4 2-.9 2.2 1.1 2-3.5-2-1.6v-2.4l2-1.6-2-3.5-2.2 1.1-2-.9L13 3z"/>
            </svg>
          </button>}

          {/* Feuerwehr-Fetcher Control */}
          <FFFetchControl
            autoEnabled={autoEnabled}
            disabled={readOnly}
            showTimer={false}
            showLastLoaded={false}
            onImportInfo={setImportInfo}
          />

          {demoMode && policyReady && hasRole("Admin",user) && (
            <button
              onClick={onReset}
              disabled={!policyReady || !hasRole("Admin") || loadingReset}
              className="header-btn"
              style={loadingReset ? { opacity: 0.5 } : {}}
            >
              {loadingReset ? "Reset..." : "Reset"}
            </button>
          )}
        </div>
      </header>

<DndContext
  sensors={sensors}
  collisionDetection={(args) =>
    personnelWorkspace ? pointerWithin(args) :
      ["vehicle", "brigade"].includes(args?.active?.data?.current?.type) ? rectIntersection(args) : closestCenter(args)
  }
  onDragStart={(e) => {
    dragBoardContext.current = safeBoard;
    setActiveDrag({ type: e?.active?.data?.current?.type, id: e.active.id, data: e?.active?.data?.current });
  }}
  onDragOver={onDragOver}
  onDragEnd={onDragEnd}
  onDragCancel={()=>{setOverColId(null);setActiveDrag(null);dragBoardContext.current=null;lastOverRef.current=null;}}
>
        {workplace ? <WorkplaceLayout key={workplaceKey} onPanelVisibilityChange={reportWorkplacePanelVisibility} configuring={layoutConfigOpen} onCloseConfiguration={()=>setLayoutConfigKey(current=>current===workplaceKey?null:current)} workplaceId={workplace.id} savedLayout={workplace.layout} modules={workplace.modules} preferredModule={preferredWorkplaceModule(workplace.id)} panels={{
          map:{...MODULE_CATALOG.map,node:<button className="header-btn" onClick={openLagekarte}>Lagekarte öffnen</button>},
          board:{...MODULE_CATALOG.board,node:boardContent},
          mailbox:{...MODULE_CATALOG.mailbox,node:<MailboxPage fixedRole="S5"/>},
          contacts:{...MODULE_CATALOG.contacts,node:<S6ContactOverview board={board} boardViewMode={boardViewMode} canEdit={canEditContact} onEdit={onEditContact} onDetails={onShowContactInfo}/>},
          etb:{...MODULE_CATALOG.etb,node:<EinsatztagebuchPanel embedded refreshRevision={workplaceEtbRevision} onOpen={()=>setWorkplaceEtb(true)}/>},

          forces:{...MODULE_CATALOG.forces,node:React.createElement(personnelWorkspace?React.Fragment:DndContext,personnelWorkspace?null:{sensors,collisionDetection:rectIntersection,onDragStart:()=>{dragBoardContext.current=safeBoard;},onDragEnd:e=>onDragEnd(e,true),onDragCancel:()=>{dragBoardContext.current=null;lastOverRef.current=null;}},<PersonnelOverview overview={personnel} durationThresholds={workspaceState?.durationThresholds} canManage={canManageWorkplacePersonnel} onCrewChange={workplace.id==="S1"&&canEditPersonnel({role:"S1"})?handleBrigadeCrew:undefined} onCrewRefresh={refreshBrigadeCrew} assignedBrigades={assignedBrigades} directTargets={personnelWorkspace&&workplace.modules.includes("sections")}
            onAdd={openVehicleModal} onAvailability={handleVehicleAvailabilityChange} onGroupAvailability={handleGroupAvailabilityChange}
            onUnassign={async(cardId,vehicleId)=>{try{await handleUnassign(cardId,vehicleId,getCardById(safeBoard,cardId));}catch(e){alert(e.message);}}}
            onShowInfo={onShowInfo} BrigadeHandle={BrigadeDragHandle}/>)},
          sections:{...MODULE_CATALOG.sections,node:React.createElement(personnelWorkspace?React.Fragment:DndContext,null,<ul className="space-y-2 p-2">
            {(personnel?.cards??[]).filter(({card})=>selectDisplayedCards([card],boardViewMode).length>0).map(({card,colId})=><SortableCard key={card.id} card={card} colId={colId}
              editable={false} contactEditable={canEditContact} onEditContact={onEditContact} personnelDropTarget={personnelWorkspace&&canManageWorkplacePersonnel&&personnelAssignmentTarget(card)} personnelPanel={personnelWorkspace} personnelEditable={canEdit} vehiclesById={vehiclesById} sectionTotals={sectionTotalsById.get(String(card.id))}
              areaOptions={areaOptions} areaLabelById={areaLabelById} areaColorById={areaColorById}
              onShowInfo={onShowInfo} onOpenMap={()=>setMapCtx({address:card.ort,card,board:safeBoard,vehiclesById:vehiclesByIdObj})}
              editing={editing} editingValue={editingValue} setEditingValue={setEditingValue}
              onEditPersonnelStart={canEdit?(c,disp)=>{setEditing({cardId:c.id,context:c});setEditingValue(disp);}:undefined}
              onEditPersonnelSave={c=>handlePersonnelSave(c,colId)} onEditPersonnelCancel={()=>{setEditing(null);setEditingValue("");}}/>)}
          </ul>)},
          tasks:{...MODULE_CATALOG.tasks,title:workplace.id+"-"+MODULE_CATALOG.tasks.title,node:<AufgApp embeddedRole={workplace.id} sharedBoard={board} sharedSimulation={simulationStatus} sharedOnlineRoles={onlineRoles}/>},
          messages:{...MODULE_CATALOG.messages,title:MODULE_CATALOG.messages.title+" an "+workplace.id,node:<ProtokollOverview protocolCanEdit={protocolCanEdit} protocolS3Blocked={protocolS3Blocked}
            roleFilter={{scope:"role",roleId:workplace.id}} onOpenEntry={setWorkplaceMessage}/>}
        }}/> : boardContent}

        <DragOverlay dropAnimation={{ duration: 180, easing: "ease-out" }}>
          {activeDrag?.type === "brigade" && <div className="bg-white border rounded-lg shadow p-2 font-semibold">👥 {activeDrag.data?.name}</div>}
          {(activeDrag?.type==="vehicle"||(personnelWorkspace&&activeDrag?.type==="assigned")) && (() => {
            const v = vehiclesById.get(activeDrag?.data?.vehicleId);
            if (!v) return null;
            return (
              <div className="pointer-events-none">
                <div style={{ width: 160 }} className="max-w-full select-none border-2 border-red-300 rounded-2xl bg-white px-2 py-1 shadow-lg">
                  <div className="text-[13px] font-semibold leading-5 truncate">{v.label || v.id}</div>
                  <div className="text-[12px] text-gray-600 leading-4 truncate">{(v.ort || "—")} · 👥 {v.mannschaft ?? (personnelWorkspace?"–":0)}</div>
                </div>
              </div>
            );
          })()}

          {activeDrag?.type === "card" && (() => {
            const cardId = String(activeDrag?.id || "").replace(/^card:/, "");
            const c = getCardById(safeBoard, cardId);
            if (!c) return null;
            return (
              <div className="pointer-events-none w-[280px]">
                <div className="rounded-lg bg-white shadow-xl border p-3">
                  <div className="font-semibold text-sm mb-1 truncate">{c.content}</div>
                  <div className="text-xs text-gray-600">
                    {sectionTotalsById.get(String(c.id))?.vehicles ?? (c.assignedVehicles?.length || 0)} Einheiten •{" "}
                    👥 {sectionTotalsById.get(String(c.id))?.persons ?? (Number.isFinite(c?.manualPersonnel)
                      ? c.manualPersonnel
                      : (c.assignedVehicles || []).reduce((p, id) => p + (vehiclesById.get(id)?.mannschaft ?? 0), 0))}
                  </div>
                </div>
              </div>
            );
          })()}
        </DragOverlay>
      </DndContext>

      {workplaceEtb&&<EinsatztagebuchPanel onSaved={()=>setWorkplaceEtbRevision(n=>n+1)} onClose={()=>setWorkplaceEtb(false)}/>}
      {workplaceMessage&&<TaskProtocolModal open mode="edit" editNr={workplaceMessage.nr} operationalInitialScope={workplaceMessage.operationalScope} onClose={()=>setWorkplaceMessage(null)}/>}
      {showVehModal && (
        <NewVehicleModal
          personnel={personnelWorkspace} brigades={[...new Set(vehicles.map(v=>v.ort).filter(Boolean))]}
          onClose={() => setShowVehModal(false)}
          onCreate={async (payload) => {
            await createVehicle(payload, createVehicleContext.current);
            setVehicles(await fetchVehicles());
          }}
        />
      )}

      {showAddModal && (
        <AddIncidentModal
          onClose={() => { setShowAddModal(false); if (lagekarteRequest?.op === "create") finishLagekarte({ ok: false, cancelled: true }); }}
          onCreate={lagekarteRequest?.op === "create" ? async (payload) => {
            const r = await createIncident(payload);
            finishLagekarte(lagekarteLinkResult(r?.card, r?.link));
            return r;
          } : createIncident}
          types={types}
          areaOptions={areaOptions}
          prefill={lagekarteRequest?.op === "create" ? {
            title: lagekarteRequest.label || "", cardKind: lagekarteRequest.kind, allowedKinds: lagekarteRequest.allowedKinds,
            areaColor: lagekarteRequest.style?.color,
            mapLink: { lid: lagekarteRequest.lid, geometry: lagekarteRequest.geometry, style: lagekarteRequest.style || {} },
          } : null}
        />
      )}
      {lagekarteRequest?.op === "link" && board && canEdit && (
        <LagekarteLinkModal board={board} geometryType={lagekarteRequest.geometry?.type} label={lagekarteRequest.label}
          onLink={onLagekarteLink} onClose={() => finishLagekarte({ ok: false, cancelled: true })} />
      )}
      {lagekarteNotice && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" role="alertdialog">
          <div className="bg-white rounded-xl shadow-lg w-[440px] max-w-full p-4 space-y-3">
            <h3 className="text-lg font-semibold">Lagekarte</h3>
            <p className="text-sm">{lagekarteNotice}</p>
            <div className="flex justify-end"><button type="button" className="px-3 py-1 rounded border" onClick={() => { setLagekarteNotice(""); try { if (lagekarteRequestId) window.close(); } catch {} }}>Schließen</button></div>
          </div>
        </div>
      )}

      {mapCtx && <MapModal context={mapCtx} canEdit={canEdit} onCardPositionSaved={(card) => syncBoardAndInfo(card)} onClose={() => setMapCtx(null)} />}
      <IncidentInfoModal
        open={infoOpen}
        info={infoCard || {}}
        onClose={() => { setInfoOpen(false); setInfoCard(null); setInfoForceEdit(false); if (lagekarteRequest?.op === "open") finishLagekarte({ ok: true, op: "open" }); }}
        canEdit={canEdit && !incidentContactOnly}
        contactOnly={incidentContactOnly}
        canEditContact={canEditContact}
        onSave={handleSaveIncident}
        onShowInLagekarte={lagekarteRequest || incidentContactOnly ? undefined : onShowInLagekarte}
        onUnlinkMap={incidentContactOnly ? undefined : onUnlinkMap}
        titleSuggestion={lagekarteRequest?.op === "open" ? lagekarteRequest.titleSuggestion || "" : ""}
        areaOptions={areaOptions}
        areaLabelById={areaLabelById}
        forceEdit={infoForceEdit}
        types={types}
      />
    </div>
  );
}
