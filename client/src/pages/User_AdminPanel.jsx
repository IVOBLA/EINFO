import AiGeoMemoryAdminPanel from "../components/AiGeoMemoryAdminPanel.jsx";
import AiFeedbackAdminPanel from "../components/AiFeedbackAdminPanel.jsx";
import AiMemoryAdminPanel from "../components/AiMemoryAdminPanel.jsx";
import AiActionsAdminPanel from "../components/AiActionsAdminPanel.jsx";
import {useDemoMode} from "../components/DemoModeProvider.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import CornerHelpLogout from "../components/CornerHelpLogout.jsx";
import { getAdminNavButtons } from "../utils/navTargets.js";
import { requestBlankFormPdf } from "../utils/blankFormPrint.js";
import { printPdf } from "../utils/pdfPrint.js";
import { FORBIDDEN_MESSAGE, notifyForbidden } from "../../forbidden.js";
import {attachOperationalScope,operationalHeaders,newLifecycleRequestId} from "../utils/operationalScope.js";
import { resetBoard, fetchBoard } from "../api.js";
import ScenarioTemplateAdminPanel from "../components/ScenarioTemplateAdminPanel.jsx";
import ExperimentalScenarioAdminPanel from "../components/ExperimentalScenarioAdminPanel.jsx";
import LLMModelManager from "../components/LLMModelManager.jsx";
import ChatbotBehaviorAdminPanel from "../components/ChatbotBehaviorAdminPanel.jsx";
import BenchmarkAdminPanel, {BenchmarkModuleSwitch} from "../components/BenchmarkAdminPanel.jsx";
import {benchmarkAdminState} from "../components/benchmarkCaseDraft.js";
import WebSearchAdminPanel from "../components/WebSearchAdminPanel.jsx";
import FilteringRulesPanel from "../components/FilteringRulesPanel.jsx";
import BackupPanel from "../components/BackupPanel.jsx";
import SpeechAdminPanel from "../components/SpeechAdminPanel.jsx";
import ScannerAdminPanel from "../components/ScannerAdminPanel.jsx";
import TextInputAdminPanel from "../components/TextInputAdminPanel.jsx";
import ThesaurusAdminPanel from "../components/ThesaurusAdminPanel.jsx";
import EtbRulesAdminPanel from "../components/EtbRulesAdminPanel.jsx";
import PrintCopiesAdminPanel from "../components/PrintCopiesAdminPanel.jsx";
import SessionPolicyAdminPanel from "../components/SessionPolicyAdminPanel.jsx";
import MailboxAdminPanel from "../components/MailboxAdminPanel.jsx";
import User_Contacts from "./User_Contacts.jsx";
import ConfigCatalogAdminPanel from "../components/ConfigCatalogAdminPanel.jsx";
import WorkplaceAdminPanel from "../components/WorkplaceAdminPanel.jsx";
import OperationalPolicyAdminPanel from "../components/OperationalPolicyAdminPanel.jsx";
import MailInboxAdminPanel from "../components/MailInboxAdminPanel.jsx";
import WeatherAdminPanel from "../components/WeatherAdminPanel.jsx"; // Wetter: Gebiet
import WeatherSettingsAdminPanel from "../components/WeatherSettingsAdminPanel.jsx"; // Wetter: Einstellungen
import PegelSettingsAdminPanel from "../components/PegelSettingsAdminPanel.jsx";
import PegelSourceAdminPanel from "../components/PegelSourceAdminPanel.jsx"; // Pegel: Datenquelle
import LagekarteStartAdminPanel from "../components/LagekarteStartAdminPanel.jsx"; // Lagekarte: Startansicht
import { applyUiTheme, fetchUiTheme, saveUiTheme, DEFAULT_THEME } from "../utils/uiTheme";
import { AdminBusyGuard, AdminSaveProvider, AdminSaveToolbar, AdminSection, SaveSlot, setAdminSections, useAdminSaveState } from "../components/admin/AdminSave.jsx";
import { AdminHelpLayer, AdminPanelHelp } from "../components/admin/AdminHelp.jsx";
import { passiveDisplayBlockReason, skkmRights } from "../../../server/utils/roleApps.mjs";

// Bereiche des Adminpanels (linke Navigationsleiste) mit ihren Abschnitten (Unterpunkte).
// Reihenfolge der Abschnitte = Reihenfolge im Bereich.
const ADMIN_AREAS = [
  { id: "zugang", icon: "🔑", label: "Zugang & Benutzer", sections: [
    ["master-unlock", "Master entsperren"], ["master-setup", "Master-Key setzen"], ["roles", "Rollen"], ["rights", "Rechte pro Rolle"], ["session-policy","Sitzungseinstellungen"], ["users", "Benutzer"]] },
  { id: "einsatz", icon: "🚒", label: "Einsatzdaten & Import", sections: [
    ["import", "Import-Einstellungen"], ["operational-policy","Einsatzparameter"], ["catalogs","Stammdaten"], ["fetcher", "Fetcher-Zugangsdaten"], ["apisched", "Zeitgesteuerte API-Calls"]] },
  { id: "protokoll", icon: "🖨️", label: "Protokoll & Druck", sections: [["printcopies", "Druckanzahl"], ["autoprint", "Auto-Druck"], ["etb-rules", "ETB-Regelwerk"]] },
  { id: "email", icon: "✉️", label: "E-Mail", sections: [
    ["mailboxes", "Postfächer je Stabsstelle"], ["mail-inbox","Automatische Mail-Auswertung"], ["mail-rules","Auswerteregeln"], ["smtp", "SMTP (Systemmails)"], ["mailsched", "Zeitgesteuerter Versand"]] },
  { id: "eingabe", icon: "🎙️", label: "Eingabe & Sprache", sections: [["speech", "Spracheingabe"], ["textinput", "Texteingabe"], ["scanner", "Meldezettel-Scan"]] },
  { id: "ki", icon: "🤖", label: "KI & Chatbot", sections: [
    ["ki-benchmark", "KI-Modellbenchmark"], ["chatbot", "Chatbot & Worker"], ["worker", "Worker-Intervall"], ["analysis", "KI-Analyse"], ["ai-actions","KI-Aktionen"], ["ai-memory","KI-Gedächtnis"], ["ai-geo-memory","Geografisches KI-Gedächtnis"], ["ai-feedback","Lernen aus Rückmeldungen"], ["llm", "Modellverwaltung"], ["scenario-templates","Szenariovorlagen"],
    ["knowledge", "Wissensbasis (RAG)"], ["filter", "Hybrid-Filter"], ["websearch","Websuche"]] },
  { id: "karte", icon: "🗺️", label: "Karte & Geodaten", sections: [["assetproxy", "Asset-Proxy & Lagekarte"], ["postgis", "PostGIS"], ["lagekartestart", "Lagekarte-Startansicht"] /* Lagekarte */, ["weatherarea", "Wetter-Gebiet"], ["weathersettings", "Wetter-Einstellungen"] /* Wetter */, ["pegelsource", "Pegel-Quelle"], ["pegelsettings","Pegel-Einstellungen"] /* Pegel */, ["dji", "DJI Live"]] },
  { id: "darstellung", icon: "🎨", label: "Darstellung", sections: [["theme", "Farben & Wasserzeichen"], ["workplaces","Arbeitsansichten"]] },
  { id: "wartung", icon: "🛠️", label: "Sicherung & Wartung", sections: [["backup", "Sicherung"], ["maintenance", "Wartung / Initialsetup"], ["reset", "Board-Reset"]] },
];
const AREA_STORAGE_KEY = "einfo.admin.area";
const NAV_COLLAPSED_KEY = "einfo.admin.navCollapsed";
const sectionDomId = (id) => `admin-sec-${id}`;

/**
 * Linke Navigation (Aufbau wie Gruppen-Menü): Bereich = Gruppe (auf-/zuklappbar), Abschnitte = Unterpunkte.
 * Unterpunkt springt zum Abschnitt. Beim Bereichswechsel mit ungespeicherten Änderungen wird nachgefragt.
 */
function AdminNav({ areas, area, onArea, activeSection, onSection, collapsed, onToggleCollapsed }) {
  const save = useAdminSaveState();
  const [open, setOpen] = useState(() => new Set([area]));
  useEffect(() => { setOpen((o) => (o.has(area) ? o : new Set([...o, area]))); }, [area]);
  const switchArea = (id) => {
    if (id === area) return true;
    if (save?.dirtyIds?.length) {
      const ok = window.confirm(`Ungespeicherte Änderungen (${save.dirtyLabels.join(", ")}) verwerfen und Bereich wechseln?`);
      if (!ok) return false;
      save.resetAll();
    }
    save?.clearResult?.();
    onArea(id);
    return true;
  };
  const toggleGroup = (id) => {
    if (id !== area) { if (switchArea(id)) setOpen((o) => new Set([...o, id])); return; }
    setOpen((o) => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  };
  const dirty = (save?.dirtyIds?.length || 0) > 0;
  return (
    <nav aria-label="Navigation" className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center border-b px-2">
        <button data-help="admin.navToggle" type="button" onClick={onToggleCollapsed} className="rounded p-1.5 text-lg leading-none hover:bg-gray-200"
          title={collapsed ? "Navigation ausklappen" : "Navigation einklappen"} aria-label="Navigation ein-/ausklappen">☰</button>
        {!collapsed && <span className="flex-1 text-center text-sm text-gray-700">Navigation</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {areas.map((a) => {
          const isArea = a.id === area;
          const isOpen = open.has(a.id) && !collapsed;
          return (
            <div key={a.id} className="border-b">
              <button data-help="admin.navArea" type="button" onClick={() => (collapsed ? switchArea(a.id) : toggleGroup(a.id))}
                aria-expanded={isOpen} aria-current={isArea ? "page" : undefined} title={a.label}
                className={`flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm ${isArea ? "bg-gray-100 font-semibold text-gray-900" : "text-gray-700 hover:bg-gray-50"}`}>
                <span className="w-5 shrink-0 text-center" aria-hidden="true">{a.icon}</span>
                {!collapsed && <>
                  <span className="min-w-0 flex-1 truncate">{a.label}</span>
                  {isArea && dirty && <span className="h-2 w-2 rounded-full bg-amber-500" title="Ungespeicherte Änderungen" />}
                  <span className="text-xs text-gray-500" aria-hidden="true">{isOpen ? "▲" : "▼"}</span>
                </>}
              </button>
              {isOpen && (
                <ul className="pb-1">
                  {a.sections.map(([sid, label]) => {
                    const act = isArea && activeSection === sid;
                    return (
                      <li key={sid}>
                        <button data-help="admin.navSection" type="button"
                          onClick={() => { if (switchArea(a.id)) onSection(sid); }}
                          className={`flex w-full items-center gap-2 border-l-4 py-1.5 pl-10 pr-3 text-left text-sm ${act ? "font-semibold text-gray-900" : "border-transparent text-gray-600 hover:bg-gray-50"}`}
                          style={act ? { borderLeftColor: "var(--col-accent, #1e40af)" } : undefined}>
                          {label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}

function collectUserRoleIds(u) {
  const out = [];
  const add = (value) => {
    const raw = typeof value === "string"
      ? value
      : (value && typeof value.id === "string"
        ? value.id
        : (value && typeof value.role === "string"
          ? value.role
          : (value && typeof value.label === "string" ? value.label : "")));
    const trimmed = String(raw || "").trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  };
  if (!u) return out;
  add(u.role);
  if (Array.isArray(u.roles)) u.roles.forEach(add);
  return out;
}

const userHasAdminRole = (u) => collectUserRoleIds(u).some((id) => id.toUpperCase() === "ADMIN");

/** ---------------------------
 *  Kleine Fetch-Helpers
 *  ---------------------------
 *  Basis: /api/user
 *  - Liefert JSON oder wirft Fehler mit Status
 */
async function api(method, path, body, headers = {}) {
  const r = await fetch(`/api/user${path}`, {
    method,
    credentials: "include",
    headers: { ...(body?{"Content-Type":"application/json"}:{}),...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return { error: text }; } })() : {};
  if (!r.ok) {
    const e = new Error(data?.error || r.statusText);
    e.status = r.status;
    e.data = data;
    throw e;
  }
  return data;
}
const get   = (p)    => api("GET", p);
const post  = (p, b, headers) => api("POST", p, b, headers);
const put   = (p, b) => api("PUT", p, b);
const patch = (p, b) => api("PATCH", p, b);
const del   = (p)    => api("DELETE", p);

async function loadMaintenanceScope(){
  const response=await fetch("/api/operational/status",{credentials:"include",cache:"no-store"});
  if(response.status===404)return null; // historical isolated test fixture only
  if(!response.ok)throw Error("Arbeitsbereich nicht verfügbar");
  return attachOperationalScope(await response.json(),response.headers);
}

const DJI_VIEWER_PATH = "/dji-live/viewer.html";

const normalizeAutoPrintScope = (value) => {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["all", "alle", "alles", "gesamt", "voll"].includes(normalized)) return "all";
    if (["interval", "intervall", "window", "range", "zeitraum"].includes(normalized)) return "interval";
  }
  if (value === true) return "all";
  return "interval";
};

// Auto-Druck-Konfiguration vom Server vereinheitlichen (beide Varianten)
const sanitizeAutoPrintConfig = (cfg = {}, fallbackInterval = 10) => {
  const intervalMinutes = Number(cfg.intervalMinutes);
  const lastRunAt = Number(cfg.lastRunAt);
  const lineLastRunAt = Number(cfg.lineLastRunAt);
  const lineCols = Number(cfg.lineCols);
  const linePollSec = Number(cfg.linePollSec);
  const scope = normalizeAutoPrintScope(cfg.entryScope ?? cfg.scope ?? cfg.mode);
  return {
    enabled: !!cfg.enabled,
    intervalMinutes: Number.isFinite(intervalMinutes) && intervalMinutes > 0 ? Math.floor(intervalMinutes) : fallbackInterval,
    lastRunAt: Number.isFinite(lastRunAt) && lastRunAt > 0 ? lastRunAt : null,
    entryScope: scope,
    scope,
    printer: typeof cfg.printer === "string" ? cfg.printer : "",
    lineEnabled: !!cfg.lineEnabled,
    linePrinter: typeof cfg.linePrinter === "string" ? cfg.linePrinter : "",
    lineCols: Number.isFinite(lineCols) && lineCols > 0 ? Math.floor(lineCols) : 80,
    linePollSec: Number.isFinite(linePollSec) && linePollSec > 0 ? Math.floor(linePollSec) : 15,
    lineLastRunAt: Number.isFinite(lineLastRunAt) && lineLastRunAt > 0 ? lineLastRunAt : null,
  };
};

const autoPrintDraftFromConfig = (c) => ({
  enabled: c.enabled,
  intervalMinutes: String(c.intervalMinutes || ""),
  entryScope: c.entryScope,
  printer: c.printer,
  lineEnabled: c.lineEnabled,
  linePrinter: c.linePrinter,
  lineCols: String(c.lineCols || ""),
  linePollSec: String(c.linePollSec || ""),
});

const getDownloadFilename = (disposition, fallback) => {
  if (typeof disposition === "string") {
    const match = disposition.match(/filename="([^"]+)"/);
    if (match?.[1]) return match[1];
  }
  return fallback;
};

const createEmptyMailSchedule = () => ({
  id: null,
  label: "",
  to: "",
  subject: "",
  text: "",
  mode: "interval",
  intervalMinutes: "60",
  timeOfDay: "08:00",
  attachmentPath: "",
  enabled: true,
});

const createEmptyApiSchedule = () => ({
  id: null,
  label: "",
  url: "",
  method: "GET",
  body: "",
  mode: "interval",
  intervalMinutes: "60",
  timeOfDay: "08:00",
  enabled: true,
});

function AddUrlOverride({ onAdd, disabled }) {
  const [host, setHost] = React.useState("");
  const [mode, setMode] = React.useState("offline-only");
  return (
    <div className="flex items-center gap-2 mt-1">
      <input data-help="assetproxy.overrideHost"
        type="text"
        placeholder="hostname z.B. www.lagekarte.info"
        value={host}
        disabled={disabled}
        onChange={(e) => setHost(e.target.value)}
        className="border rounded px-2 py-0.5 text-xs flex-1 font-mono"
      />
      <select data-help="assetproxy.overrideModeNew"
        value={mode}
        disabled={disabled}
        onChange={(e) => setMode(e.target.value)}
        className="border rounded px-1 py-0.5 text-xs"
      >
        <option value="offline-only">Nur Cache</option>
        <option value="online-first">Online-First</option>
      </select>
      <button data-help="assetproxy.overrideAdd"
        type="button"
        disabled={disabled || !host.trim()}
        className="border rounded px-2 py-0.5 text-xs disabled:opacity-50"
        onClick={() => { if (host.trim()) { onAdd(host.trim(), mode); setHost(""); } }}
      >
        + Hinzufügen
      </button>
    </div>
  );
}

export default function User_AdminPanel() {
  const { user } = useUserAuth();
  const [benchmarkState,setBenchmarkState]=useState(null);
  const hasBenchmark=userHasAdminRole(user)&&benchmarkAdminState(benchmarkState).visible;
  const adminAreas=useMemo(()=>ADMIN_AREAS.map(a=>a.id==="ki"&&!hasBenchmark?{...a,sections:a.sections.filter(([sid])=>sid!=="ki-benchmark")}:a),[hasBenchmark]);
  const {state:demoState,statusError:demoStatusError,applyStatus:applyDemoStatus}=useDemoMode();
  const [savingDemoMode,setSavingDemoMode]=useState(false);
  const [demoMasterLocked,setDemoMasterLocked]=useState(null);
  const [demoMasterError,setDemoMasterError]=useState("");
  useEffect(()=>{
    let stopped=false,pending=false;
    const check=async()=>{
      if(pending)return;pending=true;
      try{const response=await fetch("/api/user/master/status",{credentials:"include",cache:"no-store"});
        if(!response.ok)throw Error(`Master-Status nicht verfügbar (HTTP ${response.status})`);
        const value=await response.json();
        if(typeof value.locked!=="boolean")throw Error("Master-Status ungültig");
        if(!stopped){setDemoMasterLocked(value.locked);setDemoMasterError("");}
      }catch(error){if(!stopped){setDemoMasterLocked(null);setDemoMasterError(error.message);}}finally{pending=false;}
    };
    if(!userHasAdminRole(user))return;
    void check();const timer=setInterval(check,2000);
    return ()=>{stopped=true;clearInterval(timer);};
  },[user]);
  async function changeDemoMode(){
    const enabled=!demoState?.demoMode;
    if(demoBlockReason)return;
    if(enabled&&!window.confirm("Demomodus aktivieren? Alle Änderungen bleiben im vorhandenen Datenbestand erhalten, auch nach Stabsende."))return;
    setSavingDemoMode(true);
    try{
      const response=await fetch("/api/admin/demo-mode",{method:"PUT",credentials:"include",
        headers:{"Content-Type":"application/json","X-EINFO-Operational-Scope":JSON.stringify({id:demoState.scenarioId,generation:demoState.generation})},
        body:JSON.stringify({enabled})});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||"Demomodus konnte nicht geändert werden");
      applyDemoStatus(result);
      setMsg(enabled?"Demomodus aktiviert":"Demomodus deaktiviert");setErr("");
    }catch(error){setErr(error.message);}finally{setSavingDemoMode(false);}
  }

  // ---- UI/State (beibehalten) ----
  const [locked, setLocked]   = useState(false);  // 423 Master-Lock
  const [loading, setLoading] = useState(true);
  const [printingBlank, setPrintingBlank] = useState(false);
  const pendingArchive = useRef(null);
  const [msg, setMsg]         = useState("");
  const [err, setErrState]    = useState("");
  // Fehler-Sonde für "Speichern" des Bereichs: die bestehenden Speicherfunktionen melden Fehler über
  // setErr/setMailErr/…; was während eines Speicherlaufs gemeldet wird, gilt als "nicht gespeichert".
  const errProbeRef = useRef("");
  const probe = (setter) => (v) => { if (typeof v === "string" && v) errProbeRef.current = v; setter(v); };
  const setErr = probe(setErrState);
  const errorProbe = useMemo(() => ({ reset: () => { errProbeRef.current = ""; }, get: () => errProbeRef.current }), []);
  const [area, setAreaState] = useState(() => {
    try { const a = localStorage.getItem(AREA_STORAGE_KEY); if (ADMIN_AREAS.some((x) => x.id === a)) return a; } catch { /* privat */ }
    return "zugang";
  });
  const setArea = (a) => { setAreaState(a); setActiveSection(null); mainRef.current?.scrollTo?.({ top: 0 }); setMsg(""); setErrState(""); try { localStorage.setItem(AREA_STORAGE_KEY, a); } catch { /* privat */ } };
  const [navCollapsed, setNavCollapsed] = useState(() => { try { return localStorage.getItem(NAV_COLLAPSED_KEY) === "1"; } catch { return false; } });
  const toggleNav = () => setNavCollapsed((v) => { try { localStorage.setItem(NAV_COLLAPSED_KEY, v ? "0" : "1"); } catch { /* privat */ } return !v; });
  const mainRef = useRef(null);
  const [activeSection, setActiveSection] = useState(null);
  const jumpToSection = (sid) => {
    setActiveSection(sid);
    // nach evtl. Bereichswechsel erst rendern lassen, dann springen
    setTimeout(() => {
      setAdminSections({ open: sectionDomId(sid) }); // eingeklappten Ziel-Abschnitt öffnen
      document.getElementById(sectionDomId(sid))?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  };
  // beim Blättern den sichtbaren Abschnitt in der Navigation markieren
  const onMainScroll = () => {
    const main = mainRef.current; if (!main) return;
    const top = main.getBoundingClientRect().top + 70;
    const list = (adminAreas.find((a) => a.id === area)?.sections || []).map(([sid]) => sid);
    let cur = list[0] || null;
    for (const sid of list) {
      const el = document.getElementById(sectionDomId(sid));
      if (el && el.getBoundingClientRect().top <= top) cur = sid;
    }
    setActiveSection(cur);
  };
  const [rolesLoadedAt, setRolesLoadedAt] = useState(0);
  const [fetcherDraft, setFetcherDraft] = useState({ username: "", password: "" });

  // Daten-Buckets
  const [roles, setRoles]             = useState([]); // Strings ODER Objekte {id,label,apps|capabilities}
  const [users, setUsers]             = useState([]);
  const [fetcherInfo, setFetcherInfo] = useState({ has:false, updatedAt:null });
  const [autoConfig, setAutoConfig]   = useState({ enabled:false, intervalSec:30, demoMode:false });
  const [autoConfigDraft, setAutoConfigDraft] = useState({ enabled:false, intervalSec:"30", demoMode:false });
  const [savingAutoConfig, setSavingAutoConfig] = useState(false);
  const [resettingBoard, setResettingBoard] = useState(false);
  const [autoPrintConfig, setAutoPrintConfig] = useState(() => sanitizeAutoPrintConfig({}));
  const [autoPrintDraft, setAutoPrintDraft] = useState(() => autoPrintDraftFromConfig(sanitizeAutoPrintConfig({})));
  const [savingAutoPrintConfig, setSavingAutoPrintConfig] = useState(false);
  const [serverPrinters, setServerPrinters] = useState({ printers: [], defaultPrinter: null, error: "" });
  const [testingPrint, setTestingPrint] = useState("");
  const [analysisConfig, setAnalysisConfig] = useState({ enabled: true, intervalMinutes: 5, useRagContext: false });
  const [analysisConfigDraft, setAnalysisConfigDraft] = useState({ enabled: true, intervalMinutes: "5", useRagContext: false });
  const [savingAnalysisConfig, setSavingAnalysisConfig] = useState(false);
  const [mailSchedules, setMailSchedules] = useState([]);
  const [mailScheduleDraft, setMailScheduleDraft] = useState(createEmptyMailSchedule());
  const [savingMailSchedule, setSavingMailSchedule] = useState(false);
  const [loadingMailSchedules, setLoadingMailSchedules] = useState(false);
  const [apiSchedules, setApiSchedules] = useState([]);
  const [apiScheduleDraft, setApiScheduleDraft] = useState(createEmptyApiSchedule());
  const [savingApiSchedule, setSavingApiSchedule] = useState(false);
  const [loadingApiSchedules, setLoadingApiSchedules] = useState(false);
  const [mailConfig, setMailConfig] = useState(null);
  const [mailDraft, setMailDraft] = useState({
    host: "", port: "587", secure: false, starttls: true,
    user: "", pass: "", from: "", replyTo: "", clientId: "",
    timeoutMs: "15000", rejectUnauthorized: true,
  });
  const [mailMsg, setMailMsg] = useState("");
  const [mailErr, setMailErrState] = useState("");
  const setMailErr = probe(setMailErrState);
  const [savingMail, setSavingMail] = useState(false);
  const [testingMail, setTestingMail] = useState(false);
  const [mailTestAddr, setMailTestAddr] = useState("");
  const [mailPasswordSet, setMailPasswordSet] = useState(false);

  // Chatbot & Worker State
  const [chatbotStatus, setChatbotStatus] = useState({ chatbot: { running: false }, worker: { running: false } });
  const [chatbotLoading, setChatbotLoading] = useState(false);
  const refreshChatbotStatus = async () => {
    try {
      const res = await fetch("/api/user/admin/chatbot/status", { credentials: "include", cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (data.ok === false) return null;
      setChatbotStatus(data);
      return data;
    } catch {
      return null;
    }
  };

  // Worker Config State
  const [workerConfig, setWorkerConfig] = useState({ intervalMs: 30000, enabled: true });
  const [workerConfigDraft, setWorkerConfigDraft] = useState({ intervalSec: "30", enabled: true });
  const [savingWorkerConfig, setSavingWorkerConfig] = useState(false);

  // Knowledge State
  const [knowledgeFiles, setKnowledgeFiles] = useState([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [knowledgeIndex, setKnowledgeIndex] = useState(null);
  const [ingestRunning, setIngestRunning] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);

  // UI Theme State
  const [themeDraft, setThemeDraft] = useState(null);
  const [savingTheme, setSavingTheme] = useState(false);
  const [themeMsg, setThemeMsg] = useState("");

  // PostGIS (Geo-Pipeline) State
  const [pgConfig, setPgConfig] = useState({
    host: "127.0.0.1", port: 5432, database: "", user: "", schema: "public",
    sslMode: "disabled", statementTimeoutMs: 5000, maxRows: 200,
    logSql: false, logResponse: false, logErrors: true, persistLogs: true, maskSensitive: true,
    passwordSet: false,
    availability: { okTtlMs: 300000, failTtlMs: 15000, queryTimeoutMs: 2000 },
  });
  const [pgDraft, setPgDraft] = useState({ ...pgConfig, password: "" });
  const [savingPg, setSavingPg] = useState(false);
  const [pgStatus, setPgStatus] = useState({ status: "UNKNOWN" }); // CONNECTED | FAILED | UNKNOWN
  const [testingPg, setTestingPg] = useState(false);
  const [pgSql, setPgSql] = useState("SELECT version()");
  const [pgQueryResult, setPgQueryResult] = useState(null);
  const [runningPgQuery, setRunningPgQuery] = useState(false);
  const [pgLogs, setPgLogs] = useState([]);
  const [pgLogsOpen, setPgLogsOpen] = useState(false);
  const [pgLogsLive, setPgLogsLive] = useState(false);
  const [pgMsg, setPgMsg] = useState("");
  const [pgErr, setPgErrState] = useState("");
  const setPgErr = probe(setPgErrState);

  // PostGIS Tabellen-Verwaltung (CRUD)
  const [pgTableList, setPgTableList] = useState([]);
  const [pgSelectedTable, setPgSelectedTable] = useState("");
  const [pgTableColumns, setPgTableColumns] = useState([]);
  const [pgTableRows, setPgTableRows] = useState([]);
  const [pgTableLoading, setPgTableLoading] = useState(false);
  const [pgTableErr, setPgTableErrState] = useState("");
  const setPgTableErr = probe(setPgTableErrState);
  const [pgTableMsg, setPgTableMsg] = useState("");
  const [pgTableEditMap, setPgTableEditMap] = useState({});
  const [pgTableNewRow, setPgTableNewRow] = useState(null);
  const [pgTableSavingIdx, setPgTableSavingIdx] = useState(null);
  const [pgTableDeletingIdx, setPgTableDeletingIdx] = useState(null);
  const [pgTableSavingNew, setPgTableSavingNew] = useState(false);

  // DJI Live State
  const [showDjiIframe, setShowDjiIframe] = useState(false);
  const [djiIframeHeight, setDjiIframeHeight] = useState(900);
  const [djiIframeLoading, setDjiIframeLoading] = useState(false);

  // Asset Proxy Config State
  const [assetProxyConfig, setAssetProxyConfig] = useState({ mode: "online-first" });
  const [assetProxyDraft, setAssetProxyDraft] = useState({ mode: "online-first" });
  const [savingAssetProxy, setSavingAssetProxy] = useState(false);
  const [assetProxyMsg, setAssetProxyMsg] = useState("");
  const [assetProxyErr, setAssetProxyErrState] = useState("");
  const setAssetProxyErr = probe(setAssetProxyErrState);

  // ---- capabilities ↔ apps Konvertierung ----
  const parseCapToken = (t) => {
    if (!t) return null;
    const s = String(t).trim();
    // erlaubte Formate: "app:level" oder "app.level"
    const m = s.match(/^([a-z0-9_-]+)[:.]([a-z]+)$/i);
    if (!m) return null;
    const app = m[1].toLowerCase();
    const level = m[2].toLowerCase();
    if (!["none","view","edit"].includes(level)) return null;
    return { app, level };
  };
  const capsToApps = (caps = []) => {
    const out = {};
    for (const c of caps) {
      const p = parseCapToken(c);
      if (!p) continue;
      // bei Doppelungen „edit“ bevorzugen
      const cur = out[p.app];
      out[p.app] = (cur === "edit" || p.level === "edit") ? "edit" : p.level;
    }
    return out;
  };
  const appsToCaps = (apps = {}) =>
    Object.entries(apps)
      .filter(([,lvl]) => lvl && lvl !== "none")
      .map(([app,lvl]) => `${app}:${lvl}`);

  // ---- Robust: Rollen-Objekt ableiten (String/Objekt → Objekt mit apps) ----
  const toRoleObj = (r) => {
    if (typeof r === "string") return { id: r, label: r, apps: {}, passiveDisplay: false };
    const id   = r?.id ?? r?.label ?? "";
    const apps = r?.apps && Object.keys(r.apps).length ? { ...r.apps } : capsToApps(r?.capabilities || []);
    return { id, label: r?.label ?? id, apps, passiveDisplay: r?.passiveDisplay === true };
  };

  // ---- Rollen-IDs extrahieren (String ODER Objekt) ----
  const roleIds = useMemo(() => (roles || []).map((r) => {
    if (typeof r === "string") return r;
    if (r && typeof r === "object") return r.id ?? r.label ?? "";
    return "";
  }).filter(Boolean), [roles]);

  // Chips (wie zuvor), nur auf stabile IDs
  const roleChips = useMemo(() => roleIds.map((id) => ({ key: id, label: id })), [roleIds]);

  // Vereinheitlichte App-Liste: bekannte Apps + was in JSON vorhanden ist
  const allApps = useMemo(() => {
    const known = new Set(["einsatzboard", "aufgabenboard", "protokoll", "protokolle", "personal", "kachelkontakt"]);
    for (const r of (roles || [])) {
      const apps = (typeof r === "object" && r?.apps) ? Object.keys(r.apps) : (Array.isArray(r?.capabilities) ? Object.keys(capsToApps(r.capabilities)) : []);
      apps.forEach(a => known.add(a));
    }
    return Array.from(known);
  }, [roles]);

  // Nur eindeutig aus der SKKM ableitbare fachliche Standards; sonst bestehende Rechte beibehalten.
  const resetSkkmRights = rid => setRoles(prev=>prev.map(raw=>{
    const obj=toRoleObj(raw);
    if(obj.id!==rid||obj.passiveDisplay)return raw;
    return {...obj,apps:{...obj.apps,...Object.fromEntries(Object.entries(skkmRights(rid)).map(([app,[level]])=>[app,level]))}};
  }));
  const APP_LEVELS = ["none", "view", "edit"];

  // Role-App-Level updaten (im State)
  const updateRoleApp = (roleId, app, level) => {
    setRoles((prev) => {
      const list = Array.isArray(prev) ? prev.slice() : [];
      const idx = list.findIndex(x => (typeof x === "string" ? x : (x?.id ?? x?.label)) === roleId);
      if (idx < 0) return prev;
      const obj = toRoleObj(list[idx]);
      const nextLevel = APP_LEVELS.includes(level) ? level : "none";
      if (obj.passiveDisplay && nextLevel === "edit") return prev;
      const apps = { ...(obj.apps || {}) };
      apps[app] = nextLevel;
      list[idx] = { ...obj, apps };
      return list;
    });
  };

  // Anzeige-Bildschirm (keine Inaktivitäts-Abmeldung) – Server prüft: nur Leserechte, keine Stabsrolle.
  const updateRolePassive = (roleId, passiveDisplay) => {
    setRoles((prev) => {
      const list = Array.isArray(prev) ? prev.slice() : [];
      const idx = list.findIndex(x => (typeof x === "string" ? x : (x?.id ?? x?.label)) === roleId);
      if (idx < 0) return prev;
      const obj = toRoleObj(list[idx]);
      if (passiveDisplay && passiveDisplayBlockReason(obj)) return prev;
      list[idx] = { ...obj, passiveDisplay: !!passiveDisplay };
      return list;
    });
  };

  const resetMailScheduleDraft = () => setMailScheduleDraft(createEmptyMailSchedule());

  const startEditMailSchedule = (entry) => {
    if (!entry) {
      resetMailScheduleDraft();
      return;
    }
    setMailScheduleDraft({
      id: entry.id || null,
      label: entry.label || "",
      to: entry.to || "",
      subject: entry.subject || "",
      text: entry.text || "",
      mode: entry.mode === "time" ? "time" : "interval",
      intervalMinutes: String(entry.intervalMinutes ?? ""),
      timeOfDay: entry.timeOfDay || "08:00",
      attachmentPath: entry.attachmentPath || "",
      enabled: entry.enabled !== false,
    });
  };

  async function loadMailSchedules() {
    setLoadingMailSchedules(true);
    try {
      const res = await fetch("/api/mail/schedule", { credentials: "include", cache: "no-store" });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Zeitpläne konnten nicht geladen werden.");
      setMailSchedules(Array.isArray(js.schedules) ? js.schedules : []);
    } catch (ex) {
      setErr((prev) => prev || ex.message || "Fehler beim Laden der Mail-Zeitpläne");
    } finally {
      setLoadingMailSchedules(false);
    }
  }

  const resetApiScheduleDraft = () => setApiScheduleDraft(createEmptyApiSchedule());

  const startEditApiSchedule = (entry) => {
    if (!entry) {
      resetApiScheduleDraft();
      return;
    }
    setApiScheduleDraft({
      id: entry.id || null,
      label: entry.label || "",
      url: entry.url || "",
      method: entry.method || "GET",
      body: entry.body || "",
      mode: entry.mode === "time" ? "time" : "interval",
      intervalMinutes: String(entry.intervalMinutes ?? ""),
      timeOfDay: entry.timeOfDay || "08:00",
      enabled: entry.enabled !== false,
    });
  };

  async function loadApiSchedules() {
    setLoadingApiSchedules(true);
    try {
      const res = await fetch("/api/http/schedule", { credentials: "include", cache: "no-store" });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Zeitpläne konnten nicht geladen werden.");
      setApiSchedules(Array.isArray(js.schedules) ? js.schedules : []);
    } catch (ex) {
      setErr((prev) => prev || ex.message || "Fehler beim Laden der API-Zeitpläne");
    } finally {
      setLoadingApiSchedules(false);
    }
  }

  async function saveMailConfig() {
    setSavingMail(true);
    setMailMsg("");
    setMailErr("");
    try {
      const body = {
        host:               mailDraft.host,
        port:               Number(mailDraft.port),
        secure:             mailDraft.secure,
        starttls:           mailDraft.starttls,
        user:               mailDraft.user,
        from:               mailDraft.from,
        replyTo:            mailDraft.replyTo,
        clientId:           mailDraft.clientId,
        timeoutMs:          Number(mailDraft.timeoutMs),
        rejectUnauthorized: mailDraft.rejectUnauthorized,
      };
      // Passwort nur mitschicken wenn neu eingegeben
      if (mailDraft.pass) body.pass = mailDraft.pass;

      const res = await fetch("/api/admin/mail/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Speichern fehlgeschlagen");
      setMailConfig(data.config || null);
      setMailMsg("SMTP-Konfiguration gespeichert.");
      setMailPasswordSet(!!data.config?.passwordSet);
      setMailDraft(d => ({ ...d, pass: "" })); // Passwortfeld leeren
    } catch (err) {
      setMailErr(err.message);
    } finally {
      setSavingMail(false);
    }
  }

  async function testMailConfig() {
    if (!mailTestAddr || !mailTestAddr.includes("@")) {
      setMailErr("Bitte eine gültige Test-Adresse eingeben.");
      return;
    }
    setTestingMail(true);
    setMailMsg("");
    setMailErr("");
    try {
      const res = await fetch("/api/admin/mail/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ to: mailTestAddr }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Test fehlgeschlagen");
      setMailMsg(`Test-Mail erfolgreich gesendet an ${mailTestAddr}`);
    } catch (err) {
      setMailErr(err.message);
    } finally {
      setTestingMail(false);
    }
  }

  // Die Worker-Konfiguration und Modulerkennung sind unabhängig von /roles
  // lesbar, auch wenn der Master-Key noch gesperrt ist.
  const workerConfigRequest = useRef(null);
  async function loadWorkerConfig(signal) {
    try {
      const wcRes = await fetch("/api/user/admin/worker/config", {
        credentials: "include", cache: "no-store", signal
      });
      if (signal.aborted) return;
      setBenchmarkState(wcRes.ok ? wcRes.headers.get("X-ESAS-KI-Benchmark") : null);
      if (!wcRes.ok) return;
      const wcData = await wcRes.json();
      if (signal.aborted || wcData.ok === false || !wcData.config) return;
      setWorkerConfig(wcData.config);
      setWorkerConfigDraft({
        intervalSec: String((wcData.config.intervalMs || 30000) / 1000),
        enabled: wcData.config.enabled !== false
      });
    } catch (_) {
      if (!signal.aborted) setBenchmarkState(null);
    }
  }

  // ---- Laden wie gehabt ----
  async function refresh() {
    workerConfigRequest.current?.abort();
    const controller = new AbortController();
    workerConfigRequest.current = controller;
    setLoading(true);
    setErr("");
    const workerLoad = loadWorkerConfig(controller.signal);
    try {
      const r = await get("/roles");  // { roles: [...] }
      setRoles(r.roles || []);
      setRolesLoadedAt(Date.now());
      const u = await get("/users");  // { users: [...] }
      setUsers(u.users || []);
      setLocked(false);
      try {
        const fi = await get("/fetcher"); // { has, updatedAt }
        setFetcherInfo({
          has: !!(fi?.has || fi?.ok || fi?.present),
          updatedAt: fi?.updatedAt ?? fi?.ts ?? null
        });
      } catch (_) {/* optional */}
      try {
        const cfgRes = await fetch("/api/import/auto-config", { credentials: "include", cache: "no-store" });
        if (cfgRes.ok) {
          const cfg = await cfgRes.json().catch(() => ({}));
          const sanitizedInterval = sanitizeIntervalSec(cfg.intervalSec, 30);
          setAutoConfig({
            enabled: !!cfg.enabled,
            intervalSec: sanitizedInterval,
            demoMode: !!cfg.demoMode,
          });
          setAutoConfigDraft({
            enabled: !!cfg.enabled,
            intervalSec: String(sanitizedInterval),
            demoMode: !!cfg.demoMode,
          });
        }
      } catch (_) {/* optional */}
      try {
        const autoPrintRes = await fetch("/api/protocol/auto-print-config", { credentials: "include", cache: "no-store" });
        if (autoPrintRes.ok) {
          const cfg = await autoPrintRes.json().catch(() => ({}));
          const sanitized = sanitizeAutoPrintConfig(cfg);
          setAutoPrintConfig(sanitized);
          setAutoPrintDraft(autoPrintDraftFromConfig(sanitized));
        }
      } catch (_) {/* optional */}
      await loadServerPrinters();
      try {
        const analysisRes = await fetch("/api/situation/analysis-config", { credentials: "include", cache: "no-store" });
        if (analysisRes.ok) {
          const cfg = await analysisRes.json().catch(() => ({}));
          const sanitizedInterval = sanitizeAnalysisIntervalMinutes(cfg.intervalMinutes, 5);
          setAnalysisConfig({
            enabled: !!cfg.enabled,
            intervalMinutes: sanitizedInterval,
            useRagContext: !!cfg.useRagContext,
          });
          setAnalysisConfigDraft({
            enabled: !!cfg.enabled,
            intervalMinutes: String(sanitizedInterval),
            useRagContext: !!cfg.useRagContext,
          });
        }
      } catch (_) {/* optional */}
      try {
        await loadMailSchedules();
        await loadApiSchedules();
      } catch (_) {/* optional */}
      // Chatbot-Status laden
      try {
        await refreshChatbotStatus();
      } catch (_) {/* optional */}
      // Knowledge-Dateien laden
      try {
        const kfRes = await fetch("/api/user/admin/knowledge/files", { credentials: "include", cache: "no-store" });
        if (kfRes.ok) {
          const kfData = await kfRes.json();
          if (kfData.ok !== false) setKnowledgeFiles(kfData.files || []);
          setKnowledgeIndex(kfData.index || null);
        }
      } catch (_) {/* optional */}
      // UI-Theme laden
      try {
        const themeData = await fetchUiTheme();
        setThemeDraft(themeData);
      } catch (_) {/* optional */}
      try {
        const mailRes = await fetch("/api/admin/mail/config", {
          credentials: "include", cache: "no-store"
        });
        if (mailRes.ok) {
          const data = await mailRes.json();
          if (data.ok && data.config) {
            const c = data.config;
            setMailConfig(c);
            setMailPasswordSet(!!c.passwordSet);
            setMailDraft({
              host:               c.host || "",
              port:               String(c.port || "587"),
              secure:             !!c.secure,
              starttls:           c.starttls !== false,
              user:               c.user || "",
              pass:               "",   // Passwort nie vorausfüllen
              from:               c.from || "",
              replyTo:            c.replyTo || "",
              clientId:           c.clientId || "",
              timeoutMs:          String(c.timeoutMs || "15000"),
              rejectUnauthorized: c.rejectUnauthorized !== false,
            });
          }
        }
      } catch (_) { /* optional */ }
      // PostGIS Config laden
      try {
        const pgRes = await fetch("/api/admin/postgis/config", { credentials: "include", cache: "no-store" });
        if (pgRes.ok) {
          const pgData = await pgRes.json();
          if (pgData.ok && pgData.config) {
            setPgConfig(pgData.config);
            setPgDraft({ ...pgData.config, password: "" });
          }
        }
      } catch (_) {/* optional */}
      // Asset Proxy Config laden
      try {
        const apRes = await fetch("/api/admin/assetproxy/config", { credentials: "include", cache: "no-store" });
        if (apRes.ok) {
          const apData = await apRes.json();
          if (apData.ok && apData.config) {
            setAssetProxyConfig(apData.config);
            setAssetProxyDraft({
              mode: apData.config.mode || "offline-only",
              urlOverrides: apData.config.urlOverrides || {},
              lagekartUrl: apData.config.lagekartUrl || "",
            });
          }
        }
      } catch (_) {/* optional */}
    } catch (e) {
      if (e.status === 423) setLocked(true);
      else setErr(e.message || "Fehler beim Laden");
    } finally {
      await workerLoad;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => workerConfigRequest.current?.abort();
  }, []);

  // Auto-refresh für Chatbot/Worker Status (alle 5 Sekunden)
  useEffect(() => {
    const interval = setInterval(() => {
      refreshChatbotStatus().catch(() => {});
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  // PostGIS Logs Live-Refresh (alle 3s, nur wenn offen + aktiv)
  useEffect(() => {
    if (!pgLogsLive || !pgLogsOpen) return;
    const iv = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/postgis/logs?limit=200", { credentials: "include", cache: "no-store" });
        const data = await res.json();
        if (data.ok) setPgLogs(data.logs || []);
      } catch {}
    }, 3000);
    return () => clearInterval(iv);
  }, [pgLogsLive, pgLogsOpen]);

  useEffect(() => {
    if (user && !userHasAdminRole(user)) {
      notifyForbidden();
    }
  }, [user]);

  // DJI Live: postMessage Auto-Height
  useEffect(() => {
    const handler = (event) => {
      if (event.origin !== window.location.origin) return;
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data?.type === "DJI_ADMIN_IFRAME_HEIGHT" && typeof data.height === "number") {
          const clamped = Math.min(3000, Math.max(600, data.height));
          setDjiIframeHeight(clamped);
        }
      } catch {}
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  if (!user) return null;
  if (!userHasAdminRole(user)) {
    return (
      <div className="p-4 text-red-700">
        <CornerHelpLogout
          helpHref="/Hilfe.pdf"
          onAdd={() => { window.location.href = "/"; }}
          addTitle="Zur Einsatzübersicht"
        />
        {FORBIDDEN_MESSAGE}
      </div>
    );
  }

  // ---- Master-Setup/-Unlock (beibehalten) ----
  async function onMasterSetup(e) {
    e.preventDefault(); setErr(""); setMsg("");
    const f = e.target;
    try {
      await post("/master/setup", {
        password: f.master.value,
        adminUser: f.adminUser.value,
        adminPass: f.adminPass.value,
      });
      setMsg("Master gesetzt & Admin angelegt.");
      f.reset(); await refresh();
    } catch (ex) { setErr(ex.message || "Fehler"); }
  }
  async function onMasterUnlock(e) {
    e.preventDefault(); setErr(""); setMsg("");
    const f = e.target;
    try {
      await post("/master/unlock", { password: f.master.value });
      setMsg("Master entsperrt.");
      f.reset(); await refresh();
    } catch (ex) { setErr(ex.message || "Master ungültig"); }
  }

  async function onResetBoard() {
    setErr("");
    setMsg("");
    setResettingBoard(true);
    try {
      const boardContext=await fetchBoard();
      if (!confirm("Einsatzboard wie bei einer Neuinstallation zurücksetzen?\n\nAlle Einsatzstellen samt Verlauf, Abschnitte, Zuordnungen, GPS-Positionen sowie Einheiten- und Gruppenstatus werden endgültig aus der Datenbank gelöscht. Einsatztagebuch und Geschäftsbuch bleiben erhalten.\n\nVorher ggf. eine Sicherung erstellen. Fortfahren?")) return;
      const r = await resetBoard(boardContext);
      setMsg(`Board zurückgesetzt (${r?.count ?? 0} Einsatzstellen endgültig gelöscht).`);
    } catch (ex) {
      setErr(ex?.message || "Reset fehlgeschlagen.");
    } finally {
      setResettingBoard(false);
    }
  }

  // ---- Rollen speichern (JETZT: Objekte inkl. apps → capabilities) ----
  async function onSaveRoles() {
    setErr(""); setMsg("");
    // konsistente Objektstruktur
    const normalized = (roles || []).map(toRoleObj);
    // Admin-Rolle erhalten; ihre Fachrechte bleiben frei einstellbar.
    if (!normalized.some(r => r.id === "Admin")) {
      const adminApps = Object.fromEntries(allApps.filter(a=>a!=="personal"&&a!=="kachelkontakt").map(a => [a, "edit"]));
      normalized.unshift({ id: "Admin", label: "Administrator", apps: adminApps });
    }
    try {
      const r = await put("/roles", { roles: normalized });
      const saved = Array.isArray(r?.roles) ? r.roles : normalized;
      setRoles(saved.map(toRoleObj));
      setMsg("Rollen gespeichert.");
    } catch (ex) {
      const detail = ex.status >= 400 && ex.status < 500 && typeof ex.data?.detail === "string" ? ex.data.detail : "";
      const message = detail || (ex.data?.error === "roles_write_failed" ? "Rollen & Rechte konnten nicht gespeichert werden." : ex.message || "Fehler beim Speichern der Rollen");
      setErr(message);
      throw new Error(message);
    }
  }

  // ---- Rolle hinzufügen/entfernen (beibehalten, nur Objekt-Form) ----
  function onRemoveRole(name) {
    if (name === "Admin") return; // Admin darf nicht entfernt werden
    setRoles((arr) => (arr || []).filter((x) => {
      if (typeof x === "string") return x !== name;
      if (x && typeof x === "object") return (x.id ?? x.label) !== name;
      return true;
    }));
  }
  function onAddRole(name) {
    const n = String(name || "").trim();
    if (!n || n.toLowerCase() === "admin") return;
    setRoles((arr) => {
      const ids = new Set(roleIds);
      if (ids.has(n)) return arr;
      // neu direkt als Objekt mit leerer apps-Map
      return [...(arr || []), { id: n, label: n, apps: Object.fromEntries(Object.entries(skkmRights(n)).map(([app,[level]])=>[app,level])) }];
    });
  }

  // ---- Benutzer anlegen / löschen (beibehalten) ----
  async function onCreateUser(e) {
    e.preventDefault(); setErr(""); setMsg("");
    const f = e.target;
    try {
      const selectedRoles = Array.from(f.roles?.selectedOptions || [])
        .map((opt) => String(opt.value || "").trim())
        .filter(Boolean);
      if (!selectedRoles.length) {
        setErr("Bitte mindestens eine Rolle wählen.");
        return;
      }
      await post("/users", {
        username: f.u.value,
        password: f.p.value,
        displayName: f.d.value,
        roles: selectedRoles,
      });
      f.reset();
      if (f.roles) {
        Array.from(f.roles.options || []).forEach((opt, idx) => {
          opt.selected = idx === 0;
        });
      }
      setMsg("Benutzer angelegt.");
      await refresh();
    } catch (ex) { setErr(ex.message || "Fehler beim Anlegen"); }
  }
  async function onDeleteUser(id, name) {
    if (!window.confirm(`Benutzer '${name}' wirklich löschen?`)) return;
    setErr(""); setMsg("");
    try {
      await del(`/users/${id}`);
      setMsg("Benutzer gelöscht.");
      await refresh();
    } catch (ex) { setErr(ex.message || "Löschen fehlgeschlagen"); }
  }

  // ---- Benutzer bearbeiten (ergänzt, beibehalten) ----
  const [editId, setEditId] = useState(null);
  const [editForm, setEditForm] = useState({ displayName: "", roles: [], password: "" });

  function startEdit(u) {
    setEditId(u.id);
    setEditForm({
      displayName: u.displayName ?? u.username ?? "",
      roles: (() => {
        const current = collectUserRoleIds(u);
        if (current.length) return current;
        if (roleIds.length) return [roleIds[0]];
        return [];
      })(),
      password: "",
    });
  }
  function cancelEdit() {
    setEditId(null);
    setEditForm({ displayName: "", roles: [], password: "" });
  }
  function changeEdit(key, val) {
    setEditForm((p) => ({ ...p, [key]: val }));
  }
  async function saveEdit(id) {
    if (!id) return;
    setErr(""); setMsg(""); setLoading(true);
    try {
      const roleSelection = Array.isArray(editForm.roles) ? editForm.roles.filter(Boolean) : [];
      if (!roleSelection.length) {
        setErr("Benutzer benötigt mindestens eine Rolle.");
        setLoading(false);
        return;
      }
      const payload = { displayName: editForm.displayName, roles: roleSelection };
      const pw = (editForm.password || "").trim();
      if (pw) payload.password = pw;
      await patch(`/users/${id}`, payload); // PATCH /api/user/users/:id
      setMsg("Benutzer aktualisiert.");
      await refresh();
      cancelEdit();
  } catch (ex) {
    setErr(ex.message || "Aktualisieren fehlgeschlagen");
  } finally {
    setLoading(false);
  }
}

  function sanitizeIntervalSec(value, fallback = 30) {
    const fallbackValue = Number.isFinite(Number(fallback)) ? Number(fallback) : 30;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return Math.max(5, Math.min(3600, Math.floor(fallbackValue)));
    return Math.max(5, Math.min(3600, Math.floor(parsed)));
  }

  function sanitizeAnalysisIntervalMinutes(value, fallback = 5) {
    const fallbackValue = Number.isFinite(Number(fallback)) ? Number(fallback) : 5;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0) return Math.max(0, Math.floor(fallbackValue));
    return Math.max(0, Math.floor(parsed));
  }

  function applyAutoConfig(cfg) {
    const sanitizedInterval = sanitizeIntervalSec(cfg?.intervalSec, autoConfig.intervalSec || 30);
    const normalized = {
      enabled: !!cfg?.enabled,
      intervalSec: sanitizedInterval,
      demoMode: !!cfg?.demoMode,
    };
    setAutoConfig(normalized);
    setAutoConfigDraft({
      enabled: normalized.enabled,
      intervalSec: String(normalized.intervalSec),
      demoMode: normalized.demoMode,
    });
  }

  async function saveAutoConfig(nextConfig, successMessage = "Auto-Import Einstellungen gespeichert.") {
    if (savingAutoConfig) return;
    setErr(""); setMsg(""); setSavingAutoConfig(true);
    const payload = {
      enabled: !!nextConfig.enabled,
      intervalSec: sanitizeIntervalSec(nextConfig.intervalSec, autoConfig.intervalSec || 30),
      demoMode: !!nextConfig.demoMode,
    };
    try {
      const res = await fetch("/api/import/auto-config", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      applyAutoConfig({
        enabled: js.enabled,
        intervalSec: js.intervalSec,
        demoMode: js.demoMode,
      });
      setMsg(successMessage);
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingAutoConfig(false);
    }
  }




  async function saveWorkerConfig() {
    if (savingWorkerConfig) return;
    const parsedSec = Number.parseInt(workerConfigDraft.intervalSec, 10);
    if (!Number.isFinite(parsedSec) || parsedSec < 5) {
      setErr("Worker-Intervall muss mindestens 5 Sekunden sein.");
      return;
    }
    setErr("");
    setMsg("");
    setSavingWorkerConfig(true);
    try {
      const res = await fetch("/api/user/admin/worker/config", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intervalMs: parsedSec * 1000,
          enabled: workerConfigDraft.enabled
        })
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      if (js.config) {
        setWorkerConfig(js.config);
        setWorkerConfigDraft({
          intervalSec: String((js.config.intervalMs || 30000) / 1000),
          enabled: js.config.enabled !== false
        });
      }
      setMsg(js.message || "Worker-Intervall gespeichert.");
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingWorkerConfig(false);
    }
  }

  async function onSaveAnalysisConfig() {
    if (savingAnalysisConfig) return;
    const parsedMinutes = Number.parseInt(analysisConfigDraft.intervalMinutes, 10);
    if (!Number.isFinite(parsedMinutes) || parsedMinutes < 0) {
      setErr("Intervall für die KI-Analyse muss eine Zahl ≥ 0 sein (0 = nur manuelle Auslösung).");
      return;
    }
    const intervalMinutes = Math.max(0, parsedMinutes);
    setErr("");
    setMsg("");
    setSavingAnalysisConfig(true);
    try {
      const res = await fetch("/api/situation/analysis-config", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: !!analysisConfigDraft.enabled,
          intervalMinutes,
          useRagContext: !!analysisConfigDraft.useRagContext,
        }),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      const savedInterval = sanitizeAnalysisIntervalMinutes(js.intervalMinutes, intervalMinutes);
      const sanitized = {
        enabled: !!js.enabled,
        intervalMinutes: savedInterval,
        useRagContext: !!js.useRagContext,
      };
      setAnalysisConfig(sanitized);
      setAnalysisConfigDraft({
        enabled: sanitized.enabled,
        intervalMinutes: Number.isFinite(sanitized.intervalMinutes) ? String(sanitized.intervalMinutes) : "",
        useRagContext: sanitized.useRagContext,
      });
      setMsg("KI-Analyse Einstellungen gespeichert.");
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingAnalysisConfig(false);
    }
  }

  async function onSaveAutoPrintConfig() {
    if (savingAutoPrintConfig) return;
    const parsedMinutes = Number.parseInt(autoPrintDraft.intervalMinutes, 10);
    if (!Number.isFinite(parsedMinutes) || parsedMinutes <= 0) {
      setErr("Intervall für den Auto-Druck muss eine Zahl ≥ 1 sein.");
      return;
    }
    const intervalMinutes = Math.max(1, parsedMinutes);
    const entryScope = normalizeAutoPrintScope(autoPrintDraft.entryScope);
    const lineCols = Number.parseInt(autoPrintDraft.lineCols, 10);
    const linePollSec = Number.parseInt(autoPrintDraft.linePollSec, 10);
    if (!Number.isFinite(lineCols) || lineCols < 40 || lineCols > 160) {
      setErr("Zeichen pro Zeile (Zeilendruck) muss zwischen 40 und 160 liegen.");
      return;
    }
    if (!Number.isFinite(linePollSec) || linePollSec < 5) {
      setErr("Prüfintervall (Zeilendruck) muss mindestens 5 Sekunden betragen.");
      return;
    }
    if (autoPrintDraft.lineEnabled && !autoPrintDraft.linePrinter) {
      setErr("Für den Zeilendruck muss ein Drucker ausgewählt werden.");
      return;
    }
    setErr("");
    setMsg("");
    setSavingAutoPrintConfig(true);
    try {
      const res = await fetch("/api/protocol/auto-print-config", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: !!autoPrintDraft.enabled,
          intervalMinutes,
          entryScope,
          scope: entryScope,
          printer: autoPrintDraft.printer || "",
          lineEnabled: !!autoPrintDraft.lineEnabled,
          linePrinter: autoPrintDraft.linePrinter || "",
          lineCols,
          linePollSec,
        }),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      const sanitized = sanitizeAutoPrintConfig(js, intervalMinutes);
      setAutoPrintConfig(sanitized);
      setAutoPrintDraft(autoPrintDraftFromConfig(sanitized));
      setMsg("Auto-Druck Einstellungen gespeichert.");
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingAutoPrintConfig(false);
    }
  }

  async function loadServerPrinters() {
    try {
      const res = await fetch("/api/protocol/auto-print-printers", { credentials: "include", cache: "no-store" });
      const js = await res.json().catch(() => ({}));
      setServerPrinters({
        printers: Array.isArray(js.printers) ? js.printers : [],
        defaultPrinter: js.defaultPrinter || null,
        error: js.ok === false ? (js.error || "Druckerliste nicht verfügbar") : "",
      });
    } catch (ex) {
      setServerPrinters({ printers: [], defaultPrinter: null, error: ex.message || "Druckerliste nicht verfügbar" });
    }
  }

  // Testdruck mit dem aktuell im Formular gewählten Drucker (auch ungespeichert)
  async function onTestAutoPrint(variant) {
    if (testingPrint) return;
    const printer = variant === "line" ? autoPrintDraft.linePrinter : autoPrintDraft.printer;
    if (variant === "line" && !printer) {
      setErr("Bitte zuerst einen Drucker für den Zeilendruck auswählen.");
      return;
    }
    setErr("");
    setMsg("");
    setTestingPrint(variant);
    try {
      const res = await fetch("/api/protocol/auto-print-test", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variant, printer: printer || "", cols: Number.parseInt(autoPrintDraft.lineCols, 10) || 80 }),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.ok === false) throw new Error(js?.error || "Testdruck fehlgeschlagen");
      setMsg(js.message || "Testdruck gesendet.");
    } catch (ex) {
      setErr(ex.message || "Testdruck fehlgeschlagen");
    } finally {
      setTestingPrint("");
    }
  }

  async function onSaveMailSchedule(e) {
    e.preventDefault();
    if (savingMailSchedule) return;
    const parsedInterval = Number.parseInt(mailScheduleDraft.intervalMinutes, 10);
    const payload = {
      label: mailScheduleDraft.label || "",
      to: mailScheduleDraft.to,
      subject: mailScheduleDraft.subject,
      text: mailScheduleDraft.text,
      mode: mailScheduleDraft.mode === "time" ? "time" : "interval",
      intervalMinutes: Number.isFinite(parsedInterval) ? parsedInterval : mailScheduleDraft.intervalMinutes,
      timeOfDay: mailScheduleDraft.timeOfDay,
      attachmentPath: mailScheduleDraft.attachmentPath,
      enabled: !!mailScheduleDraft.enabled,
    };
    setErr("");
    setMsg("");
    setSavingMailSchedule(true);
    try {
      const url = mailScheduleDraft.id
        ? `/api/mail/schedule/${encodeURIComponent(mailScheduleDraft.id)}`
        : "/api/mail/schedule";
      const method = mailScheduleDraft.id ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      setMailSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      resetMailScheduleDraft();
      setMsg(mailScheduleDraft.id ? "Zeitplan aktualisiert." : "Zeitplan angelegt.");
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingMailSchedule(false);
    }
  }

  async function onDeleteMailSchedule(id) {
    if (!id) return;
    setErr("");
    setMsg("");
    try {
      const res = await fetch(`/api/mail/schedule/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Löschen fehlgeschlagen");
      setMailSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      if (mailScheduleDraft.id === id) resetMailScheduleDraft();
      setMsg("Zeitplan gelöscht.");
    } catch (ex) {
      setErr(ex.message || "Löschen fehlgeschlagen");
    }
  }

  async function onResetMailScheduleLastSent(id) {
    if (!id) return;
    setErr("");
    setMsg("");
    try {
      const res = await fetch(`/api/mail/schedule/${encodeURIComponent(id)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetLastSent: true }),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Aktualisierung fehlgeschlagen");
      setMailSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      setMsg("Letzter Versandzeitpunkt zurückgesetzt.");
    } catch (ex) {
      setErr(ex.message || "Aktualisierung fehlgeschlagen");
    }
  }

  async function onSaveApiSchedule(e) {
    e.preventDefault();
    if (savingApiSchedule) return;
    setErr("");
    setMsg("");
    try {
      setSavingApiSchedule(true);
      const trimmedUrl = (apiScheduleDraft.url || "").trim();
      if (!trimmedUrl) {
        throw new Error("Bitte eine URL angeben.");
      }
      const payload = {
        label: apiScheduleDraft.label,
        url: trimmedUrl,
        method: apiScheduleDraft.method,
        body: apiScheduleDraft.body,
        mode: apiScheduleDraft.mode,
        intervalMinutes: Number(apiScheduleDraft.intervalMinutes),
        timeOfDay: apiScheduleDraft.timeOfDay,
        enabled: !!apiScheduleDraft.enabled,
      };
      const editing = !!apiScheduleDraft.id;
      const res = await fetch(editing ? `/api/http/schedule/${encodeURIComponent(apiScheduleDraft.id)}` : "/api/http/schedule", {
        method: editing ? "PUT" : "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Speichern fehlgeschlagen");
      setApiSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      resetApiScheduleDraft();
      setMsg(editing ? "API-Zeitplan aktualisiert." : "API-Zeitplan angelegt.");
    } catch (ex) {
      setErr(ex.message || "Speichern fehlgeschlagen");
    } finally {
      setSavingApiSchedule(false);
    }
  }

  async function onDeleteApiSchedule(id) {
    if (!id) return;
    setErr("");
    setMsg("");
    try {
      const res = await fetch(`/api/http/schedule/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Löschen fehlgeschlagen");
      setApiSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      if (apiScheduleDraft.id === id) resetApiScheduleDraft();
      setMsg("API-Zeitplan gelöscht.");
    } catch (ex) {
      setErr(ex.message || "Löschen fehlgeschlagen");
    }
  }

  async function onResetApiScheduleLastRun(id) {
    if (!id) return;
    setErr("");
    setMsg("");
    try {
      const res = await fetch(`/api/http/schedule/${encodeURIComponent(id)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resetLastRun: true }),
      });
      const js = await res.json().catch(() => ({}));
      if (!res.ok || js?.error) throw new Error(js?.error || "Aktualisierung fehlgeschlagen");
      setApiSchedules(Array.isArray(js.schedules) ? js.schedules : []);
      setMsg("Letzter Aufrufzeitpunkt zurückgesetzt.");
    } catch (ex) {
      setErr(ex.message || "Aktualisierung fehlgeschlagen");
    }
  }

  // ---- Render ----
  const autoPrintLastRunLabel = autoPrintConfig.lastRunAt
    ? new Date(autoPrintConfig.lastRunAt).toLocaleString("de-AT", { hour12: false })
    : null;
  const linePrintLastRunLabel = autoPrintConfig.lineLastRunAt
    ? new Date(autoPrintConfig.lineLastRunAt).toLocaleString("de-AT", { hour12: false })
    : null;
  // Druckerliste für die Auswahlfelder; gespeicherter, aber nicht (mehr) vorhandener Drucker bleibt sichtbar
  const printerOptionsFor = (current) => {
    const list = [...serverPrinters.printers];
    if (current && !list.includes(current)) list.push(current);
    return list;
  };
  const mailScheduleLastRunLabel = (value) => {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return "—";
    return new Date(ts).toLocaleString("de-AT", { hour12: false });
  };
  const editingMailSchedule = !!mailScheduleDraft.id;
  const apiScheduleLastRunLabel = (value) => {
    const ts = Number(value);
    if (!Number.isFinite(ts) || ts <= 0) return "—";
    return new Date(ts).toLocaleString("de-AT", { hour12: false });
  };
  const editingApiSchedule = !!apiScheduleDraft.id;

  // ---- PostGIS Tabellen-Verwaltung (CRUD) Handlers ----
  const pgLoadTablesForCrud = async () => {
    setPgTableErr(""); setPgTableMsg("");
    try {
      const res = await fetch("/api/admin/postgis/tables", { credentials: "include" });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Fehler beim Laden der Tabellen");
      setPgTableList(data.tables || []);
    } catch (ex) { setPgTableErr(ex.message); }
  };

  const pgLoadTableData = async (tableName) => {
    if (!tableName) return;
    setPgTableLoading(true); setPgTableErr(""); setPgTableMsg("");
    setPgTableRows([]); setPgTableColumns([]);
    setPgTableEditMap({}); setPgTableNewRow(null);
    try {
      const [rowsRes, colsRes] = await Promise.all([
        fetch(`/api/admin/postgis/table/${encodeURIComponent(tableName)}/rows`, { credentials: "include" }),
        fetch(`/api/admin/postgis/table/${encodeURIComponent(tableName)}/columns`, { credentials: "include" }),
      ]);
      const [rowsData, colsData] = await Promise.all([rowsRes.json(), colsRes.json()]);
      if (!rowsData.ok) throw new Error(rowsData.error || "Fehler beim Laden der Zeilen");
      if (!colsData.ok) throw new Error(colsData.error || "Fehler beim Laden der Spalten");
      setPgTableColumns(colsData.columns);
      setPgTableRows(rowsData.rows);
      const editMap = {};
      (rowsData.rows || []).forEach((row, idx) => { editMap[idx] = { ...row }; });
      setPgTableEditMap(editMap);
    } catch (ex) { setPgTableErr(ex.message); }
    finally { setPgTableLoading(false); }
  };


  const pgDeleteRow = async (rowIdx) => {
    const row = pgTableRows[rowIdx];
    if (!row) return;
    const pkValues = {};
    pgTableColumns.filter((c) => c.isPrimaryKey).forEach((c) => {
      pkValues[c.name] = row[c.name];
    });
    if (Object.keys(pkValues).length === 0) {
      setPgTableErr("Keine Primary Keys – Löschen nicht möglich.");
      return;
    }
    setPgTableDeletingIdx(rowIdx); setPgTableErr(""); setPgTableMsg("");
    try {
      const res = await fetch(`/api/admin/postgis/table/${encodeURIComponent(pgSelectedTable)}/rows`, {
        method: "DELETE", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pkValues),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Löschen fehlgeschlagen");
      const updatedRows = pgTableRows.filter((_, i) => i !== rowIdx);
      const newEditMap = {};
      updatedRows.forEach((_, i) => { newEditMap[i] = pgTableEditMap[i >= rowIdx ? i + 1 : i]; });
      setPgTableRows(updatedRows);
      setPgTableEditMap(newEditMap);
      setPgTableMsg("Zeile gelöscht.");
      setTimeout(() => setPgTableMsg(""), 3000);
    } catch (ex) { setPgTableErr(ex.message); }
    finally { setPgTableDeletingIdx(null); }
  };


  // ---- Speicherfunktionen für "Speichern" des Bereichs (vorher Inline-Knöpfe je Abschnitt) ----
  async function saveAssetProxy() {
    setSavingAssetProxy(true);
    setAssetProxyMsg(""); setAssetProxyErr("");
    try {
      const res = await fetch("/api/admin/assetproxy/config", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: assetProxyDraft.mode,
          urlOverrides: assetProxyDraft.urlOverrides || {},
          lagekartUrl: assetProxyDraft.lagekartUrl || "",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Fehler beim Speichern");
      setAssetProxyConfig(data.config);
    } finally {
      setSavingAssetProxy(false);
    }
  }

  async function saveTheme() {
    setSavingTheme(true);
    setThemeMsg("");
    try {
      const saved = await saveUiTheme(themeDraft);
      setThemeDraft(saved);
      applyUiTheme(saved);
    } finally {
      setSavingTheme(false);
    }
  }

  async function savePgConfig() {
    setSavingPg(true); setPgErr(""); setPgMsg("");
    try {
      const res = await fetch("/api/admin/postgis/config", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pgDraft),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Speichern fehlgeschlagen");
      setPgConfig(data.config);
      setPgDraft({ ...data.config, password: "" });
    } finally { setSavingPg(false); }
  }

  /** PostGIS-Tabelle: alle geänderten Zeilen + ggf. neue Zeile speichern */
  async function pgSaveChangedRows() {
    const pkCols = pgTableColumns.filter((c) => c.isPrimaryKey);
    const rows = [...pgTableRows];
    const editMap = { ...pgTableEditMap };
    const changed = rows.map((row, idx) => idx).filter((idx) => {
      const d = editMap[idx];
      return d && pgTableColumns.some((c) => String(d[c.name] ?? "") !== String(rows[idx]?.[c.name] ?? ""));
    });
    if (changed.length && !pkCols.length) throw new Error("Keine Primary Keys – Update nicht möglich.");
    const base = `/api/admin/postgis/table/${encodeURIComponent(pgSelectedTable)}/rows`;
    setPgTableErr(""); setPgTableMsg("");
    let done = 0;
    try {
      for (const idx of changed) {
        const pk = Object.fromEntries(pkCols.map((c) => [c.name, rows[idx][c.name]]));
        const res = await fetch(base, {
          method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pk, data: editMap[idx] }),
        });
        const data = await res.json().catch(() => ({}));
        if (!data.ok) throw new Error(`Zeile ${idx + 1}: ${data.error || "Update fehlgeschlagen"}`);
        rows[idx] = data.row || editMap[idx];      // gespeicherte Zeile = neuer Ausgangsstand (auch neuer PK)
        done += 1;
      }
      if (pgTableNewRow) {
        const res = await fetch(base, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pgTableNewRow),
        });
        const data = await res.json().catch(() => ({}));
        if (!data.ok) throw new Error(data.error || "Anlegen fehlgeschlagen");
        rows.push(data.row);
        editMap[rows.length - 1] = { ...data.row };
        setPgTableNewRow(null);
        done += 1;
      }
      setPgTableMsg(`${done} Zeile(n) gespeichert.`);
    } finally {
      // Auch bei Fehler: bereits gespeicherte Zeilen übernehmen (Codex #834) – nicht gespeicherte bleiben geändert
      for (const idx of changed) if (rows[idx] !== pgTableRows[idx]) editMap[idx] = { ...rows[idx] };
      setPgTableRows(rows);
      setPgTableEditMap(editMap);
    }
  }

  async function saveFetcher() {
    await put("/fetcher", { username: fetcherDraft.username, password: fetcherDraft.password });
    setFetcherDraft({ username: "", password: "" });
    setMsg("Fetcher-Zugangsdaten gespeichert (global).");
    await refresh();
  }

  async function printBlankForm() {
    if (printingBlank) return;
    setPrintingBlank(true);
    setErr("");
    try {
      const fileUrl = await requestBlankFormPdf();
      // Firefox: neuer Tab (Druck im versteckten Rahmen hängt bei „Vorschau wird vorbereitet“), sonst Rahmen
      const how = printPdf(fileUrl);
      if (how === "tab") setMsg("Leeres Meldeformular in neuem Tab geöffnet – dort drucken (Druck-Symbol oder Strg+P).");
      if (how === "blocked") setErr("Neuer Tab wurde blockiert – bitte Pop-ups für ESAS erlauben und erneut drucken.");
    } catch (ex) {
      setErr(ex.message || "Leeres Meldeformular konnte nicht gedruckt werden.");
    } finally {
      setPrintingBlank(false);
    }
  }

  const areaInfo = adminAreas.find((a) => a.id === area) || adminAreas[0];

  const demoBlockReason = !userHasAdminRole(user) ? "Administratorrechte erforderlich" : demoMasterError || (demoMasterLocked===null ? "Master-Status wird geladen" : demoMasterLocked ? "Master-Lock aktiv" : savingDemoMode||savingAutoConfig||loading ? "Änderung oder Ladevorgang läuft" : demoStatusError || (!demoState ? "Demomodus-Status wird geladen" : ""));
  return (
    <AdminSaveProvider errorProbe={errorProbe}>
      {/* Hoverhelp für alle Controls mit data-help (Maus, Tastatur/F1, langes Drücken auf Touch) */}
      <AdminHelpLayer className="flex h-screen flex-col bg-gray-100">
        <CornerHelpLogout
          helpHref="/Hilfe_Admin.pdf"
          helpTitle="Hilfe – Adminpanel"
          navButtons={getAdminNavButtons()}
        />
        {/* App-Kopf */}
        <header className="flex h-11 shrink-0 items-center gap-3 border-b bg-white px-3 pr-28 shadow-sm">
          <img src="/ESAS_logo.png" alt="" className="h-7 w-auto" onError={(e) => { e.currentTarget.style.display = "none"; }} />
          <span className="font-semibold text-gray-800">Adminpanel</span>
          <button data-help="admin.printBlank" type="button" className="rounded border px-3 py-1 text-sm disabled:opacity-50"
            disabled={printingBlank} onClick={printBlankForm}>
            {printingBlank ? "Drucken…" : "Leeres Meldeformular drucken"}
          </button>
          {locked && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Gesperrt (Master-Lock aktiv)</span>}
        </header>
        <div className="flex min-h-0 flex-1">
          <aside className={`shrink-0 border-r bg-white transition-[width] ${navCollapsed ? "w-14" : "w-64"}`}>
            <AdminBusyGuard className="h-full">
              <AdminNav areas={adminAreas} area={area} onArea={setArea} activeSection={activeSection} onSection={jumpToSection}
                collapsed={navCollapsed} onToggleCollapsed={toggleNav} />
            </AdminBusyGuard>
          </aside>
          <main ref={mainRef} onScroll={onMainScroll} className="min-w-0 flex-1 overflow-y-auto p-3"
            style={{ background: "color-mix(in srgb, var(--col-accent, #1e40af) 10%, #eef2f1)" }}>
            <div className="mx-auto max-w-7xl rounded-lg border bg-white shadow-sm">
              {/* Kopfleiste der Inhaltskarte: Bereich + genau ein Speichern/Abbrechen */}
              <div className="sticky top-0 z-20 flex flex-wrap items-center gap-3 rounded-t-lg border-b bg-gray-100 px-4 py-2">
                <span aria-hidden="true">{areaInfo.icon}</span>
                <h1 className="font-semibold text-gray-900">{areaInfo.label}</h1>
                <span className="hidden text-sm text-gray-500 sm:inline">{areaInfo.sections.map((x) => x[1]).join(" · ")}</span>
                <div className="flex items-center gap-1 text-xs">
                  <button data-help="admin.expandAll" type="button" className="rounded border bg-white px-2 py-0.5" onClick={() => setAdminSections({ expanded: true })}>Alle aufklappen</button>
                  <button data-help="admin.collapseAll" type="button" className="rounded border bg-white px-2 py-0.5" onClick={() => setAdminSections({ expanded: false })}>Alle einklappen</button>
                </div>
                <div className="ml-auto"><AdminSaveToolbar locked={locked} /></div>
              </div>
              <AdminBusyGuard className="space-y-4 p-4">
              {(msg || err || locked) && (
                <div className="space-y-1 rounded-lg border bg-white px-3 py-2 text-sm">
                  {locked && <div className="text-amber-700">Gesperrt (Master-Lock aktiv) – im Bereich „Zugang &amp; Benutzer“ entsperren.</div>}
                  {err && <div className="text-rose-700">{err}</div>}
                  {msg && <div className="text-emerald-700" style={{ whiteSpace: "pre-wrap" }}>{msg}</div>}
                </div>
              )}
              {loading && <div className="text-sm text-gray-500">Lade…</div>}

          {area === "zugang" && (
            <>
              <AdminSection helpId="master-unlock" id={sectionDomId("master-unlock")} description="Entsperrt den Master-Zugang nach einem Neustart, damit geschützte Administratorfunktionen wieder verfügbar sind." title="Master entsperren (nach Server-Neustart)" forceOpen={locked}>
                <form onSubmit={onMasterUnlock} className="mt-3 grid gap-2 max-w-sm">
                  <input data-help="master-unlock.key" name="master" placeholder="Master-Key" className="border px-2 py-1 rounded" />
                  <button data-help="master-unlock.submit" className="border rounded px-3 py-1 w-32">Entsperren</button>
                </form>
              </AdminSection>
              <AdminSection helpId="master-setup" id={sectionDomId("master-setup")} description="Richtet den Master-Key für die Benutzerverwaltung ein und legt das Kennwort für die spätere Entsperrung fest." title="Master-Key initial setzen">
                <form onSubmit={onMasterSetup} className="mt-3 grid gap-2 max-w-xl">
                  <input data-help="master-setup.key" name="master" placeholder="Neuer Master-Key" className="border px-2 py-1 rounded" />
                  <div className="grid grid-cols-2 gap-2">
                    <input data-help="master-setup.adminUser" name="adminUser" placeholder="Admin Benutzer (z. B. admin)" className="border px-2 py-1 rounded" />
                    <input data-help="master-setup.adminPass" name="adminPass" placeholder="Admin Passwort" className="border px-2 py-1 rounded" />
                  </div>
                  <button data-help="master-setup.submit" className="border rounded px-3 py-1 w-48">Setzen</button>
                </form>
              </AdminSection>
              <AdminSection helpId="roles" id={sectionDomId("roles")} description="Definiert Stabsstellen und Bezeichnungen für Benutzerzuordnung, Rollenwahl und Anzeige im Einsatzbetrieb." title="Rollen (Admin + weitere)">
                <SaveSlot id="roles" label="Rollen & Rechte" value={roles} setValue={setRoles} baseKey={rolesLoadedAt} save={onSaveRoles} />

                <div className="mt-3 flex flex-wrap gap-2">
                  {roleChips.length === 0 && <span className="text-gray-500 text-sm">– keine Rollen geladen –</span>}
                  {roleChips.map((c) => (
                    <span key={c.key}
                      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border ${
                        c.label === "Admin" ? "bg-slate-100 border-slate-300 text-slate-700" :
                        "bg-gray-50 border-gray-300 text-gray-700"
                      }`}>
                      {c.label}
                      {c.label !== "Admin" && (
                        <button data-help="roles.remove"
                          type="button"
                          onClick={() => onRemoveRole(c.label)}
                          className="ml-1 text-gray-500 hover:text-red-600"
                          title="Rolle entfernen"
                        >✕</button>
                      )}
                    </span>
                  ))}
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <input data-help="roles.newName"
                    id="addRole"
                    placeholder="Rolle hinzufügen"
                    className="border px-2 py-1 rounded"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        onAddRole(e.currentTarget.value);
                        e.currentTarget.value = "";
                      }
                    }}
                  />
                  <button data-help="roles.add"
                    type="button"
                    className="border rounded px-3 py-1"
                    onClick={() => {
                      const el = document.getElementById("addRole");
                      if (!el) return;
                      const v = el.value.trim();
                      if (!v) return;
                      onAddRole(v);
                      el.value = "";
                    }}
                  >
                    Hinzufügen
                  </button>

                </div>

                <div className="text-xs text-gray-500 mt-2">
                  Hinweis: <b>Admin</b> kann nicht gelöscht werden.
                </div>
              </AdminSection>
              <AdminSection helpId="rights" id={sectionDomId("rights")} description="Legt pro Rolle fest, welche Anwendungen und Bereiche zugeteilte Benutzer sehen oder bearbeiten dürfen." title="Rechte pro Rolle">
                <p className="text-xs text-gray-500">Die Fachrechte der Rolle Admin sind einstellbar. Der Zugang zum Adminpanel bleibt erhalten. „Anzeige“ kennzeichnet eine reine Anzeige-Rolle für Lagebildschirme: keine Abmeldung nach Inaktivität, nur Leserechte, keine Stabsrolle. Zum Aktivieren eine eigene Rolle anlegen und alle Schreibrechte auf view oder none stellen. Bei aktiver Anzeige ist edit gesperrt.</p>
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-[720px] w-full text-sm border-separate border-spacing-y-2">
                    <thead>
                      <tr className="text-left text-xs text-gray-500">
                        <th className="px-2">Rolle</th>
                        {allApps.map(app => (<th key={app} className="px-2 capitalize">{app==="kachelkontakt"?"Kachel-Kontakt":app}</th>))}
                        <th className="px-2" title="Anzeige-Bildschirm: keine automatische Abmeldung bei Inaktivität. Nur für eigene Anzeige-Rollen mit reinen Leserechten (keine Stabsrolle).">Anzeige</th>
                        <th className="px-2">SKKM-Standard</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roleIds.map((rid) => {
                        const role = (roles || []).find(x => (typeof x === "string" ? x : (x?.id ?? x?.label)) === rid);
                        const obj = toRoleObj(role);
                        const passiveBlocked = passiveDisplayBlockReason(obj);
                        return (
                          <tr key={rid} className="bg-white shadow-sm rounded">
                            <td className="px-2 py-1 font-medium">{rid}</td>
                            {allApps.map(app => {
                              const standard=skkmRights(rid)[app];
                              const cur = app==="kachelkontakt"?(obj.apps?.[app]==="edit"?"edit":"none"):obj.apps?.[app] ?? (app === "personal" && rid.toUpperCase() === "S1" ? "edit" : app === "protokolle" && rid.toUpperCase() === "ADMIN" ? "view" : "none");
                              return (
                                <td key={app} className="px-2 py-1">
                                  <select data-help={app==="kachelkontakt"?"rights.tileContact":"rights.level"}
                                    value={cur}
                                    onChange={(e)=>updateRoleApp(rid, app, e.target.value)}
                                    title={app==="kachelkontakt"?"Verantwortlicher/Kontakt auf allen Kacheln ändern, sonst nichts (SKKM S. 46). Taktische Änderungen brauchen Einsatzboard-Schreibrecht.":app === "personal" ? "SKKM-Standard S1; erweiterbar: Kräfteverwaltung und Bereitstellung/Reserve (SKKM S. 41), kein taktisches Board-Recht." : app === "protokolle" ? "Zugriff auf alle angezeigten CSV-Journale; view und edit erlauben Downloads." : undefined}
                                    className="border rounded px-2 py-1"
                                    disabled={locked || loading}
                                  >
                                    {(app==="kachelkontakt"?["none","edit"]:APP_LEVELS).map(l => <option key={l} value={l} disabled={l === "edit" && obj.passiveDisplay}>{app==="kachelkontakt"?(l==="edit"?"bearbeiten":"kein Zugriff"):l}</option>)}
                                  </select>
                                  {standard&&cur!==standard[0]&&<span className="block text-xs font-medium text-amber-700" title={"SKKM-Standard: "+standard[0]+", Quelle S. "+standard[1]}>{APP_LEVELS.indexOf(cur)>APP_LEVELS.indexOf(standard[0])?"erweitert":"verringert"}</span>}
                                </td>
                              );
                            })}
                            <td className="px-2 py-1">
                              <input data-help="rights.passive" type="checkbox" aria-label={"Anzeige-Bildschirm " + rid}
                                checked={obj.passiveDisplay === true}
                                onChange={(e) => updateRolePassive(rid, e.target.checked)}
                                disabled={locked || loading || (!obj.passiveDisplay && !!passiveBlocked)}
                                title={passiveBlocked || "Reine Anzeige-Rolle ohne automatische Abmeldung bei Inaktivität"} />
                            </td>
                            <td className="px-2 py-1">{!obj.passiveDisplay&&<button type="button" className="block text-xs underline" data-help="rights.resetSkkm" disabled={locked||loading} onClick={()=>resetSkkmRights(rid)}>Auf SKKM-Standard zurücksetzen</button>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </AdminSection>
              <div id={sectionDomId("session-policy")} className="scroll-mt-20"><SessionPolicyAdminPanel /></div>
              <AdminSection helpId="users" id={sectionDomId("users")} description="Verwaltet Benutzerkonten, Kennwörter und Rollen und legt damit fest, wer sich mit welchen Rechten anmelden kann." title="Benutzer">
                <SaveSlot id="user-edit" label="Benutzer bearbeiten" value={editForm} dirty={editId !== null} enabled={true}
                  save={async () => { const ok = await saveEdit(editId); if (ok === false) throw new Error("nicht gespeichert"); }} reset={cancelEdit} />

                {/* Benutzer anlegen (robustes Rollen-Select) */}
                <form onSubmit={onCreateUser} className="mt-3 grid grid-cols-5 gap-2 items-start max-w-5xl">
                  <input data-help="users.newUsername" name="u" placeholder="username" className="border px-2 py-1 rounded" disabled={locked} />
                  <input data-help="users.newPassword" name="p" placeholder="passwort" className="border px-2 py-1 rounded" disabled={locked} />
                  <input data-help="users.newDisplayName" name="d" placeholder="Anzeigename" className="border px-2 py-1 rounded" disabled={locked} />
                  <select data-help="users.newRoles"
                    key={roleIds.join("|")}
                    name="roles"
                    multiple
                    size={Math.min(6, Math.max(roleIds.length || 0, 3))}
                    className="border px-2 py-1 rounded min-h-[6rem]"
                    defaultValue={roleIds.length ? [roleIds[0]] : []}
                    disabled={locked}
                  >
                    {roleIds.map((id) => (<option key={id} value={id}>{id}</option>))}
                  </select>
                  <button data-help="users.create" className="border rounded px-3 py-1" disabled={locked}>Anlegen</button>
                </form>
                <div className="text-xs text-gray-500 mt-1">
                  Mehrfachauswahl über Strg (Windows) bzw. ⌘ (macOS) möglich.
                </div>

                {/* Liste inkl. Edit */}
                <div className="mt-4">
                  {users.length === 0 ? (
                    <div className="text-sm text-gray-500">– keine Benutzer –</div>
                  ) : (
                    <table className="text-sm w-full max-w-5xl border-separate border-spacing-y-1">
                      <thead>
                        <tr className="text-left text-gray-500">
                          <th className="px-2">ID</th>
                          <th className="px-2">Benutzername</th>
                          <th className="px-2">Rollen</th>
                          <th className="px-2">Anzeigename</th>
                          <th className="px-2 w-40">Aktionen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {users.map((u) => {
                          const isEditing = editId === u.id;
                          const userRoleList = collectUserRoleIds(u);
                          const isAdminUser = userHasAdminRole(u);
                          return (
                            <tr key={u.id} className="bg-white border rounded">
                              <td className="px-2 py-1">{u.id}</td>
                              <td className="px-2 py-1">{u.username}</td>
                              <td className="px-2 py-1">
                                {isEditing ? (
                                  <select data-help="users.editRoles"
                                    multiple
                                    size={Math.min(4, Math.max(roleIds.length || 0, 2))}
                                    value={editForm.roles}
                                    onChange={(e)=>changeEdit("roles", Array.from(e.target.selectedOptions || []).map((opt) => String(opt.value || "").trim()).filter(Boolean))}
                                    className="border rounded px-2 py-1 w-full min-h-[4rem]"
                                    disabled={locked || loading}
                                  >
                                    {roleIds.map((id) => (<option key={id} value={id}>{id}</option>))}
                                  </select>
                                ) : (userRoleList.length ? userRoleList.join(", ") : "—")}
                              </td>
                              <td className="px-2 py-1">
                                {isEditing ? (
                                  <input data-help="users.editDisplayName"
                                    value={editForm.displayName}
                                    onChange={(e)=>changeEdit("displayName", e.target.value)}
                                    className="border rounded px-2 py-1 w-full"
                                    disabled={locked || loading}
                                  />
                                ) : (u.displayName || "—")}
                              </td>
                              <td className="px-2 py-1 space-x-2">
                                {isEditing ? (
                                  <>
                                    {/* optional neues Passwort inline */}
                                    <input data-help="users.editPassword"
                                      type="password"
                                      placeholder="neues Passwort (optional)"
                                      value={editForm.password}
                                      onChange={(e)=>changeEdit("password", e.target.value)}
                                      className="border rounded px-2 py-1 w-40 mr-2"
                                      disabled={locked || loading}
                                    />
                                    <span className="text-xs text-amber-800">in Bearbeitung</span>
                                  </>
                                ) : (
                                  <>
                                    <button data-help="users.edit"
                                      className="px-2 py-1 rounded border"
                                      onClick={()=>startEdit(u)}
                                      disabled={locked || loading || (editId !== null && editId !== u.id)}
                                      title="Benutzer bearbeiten"
                                    >Bearbeiten</button>
                                    <button data-help="users.delete"
                                      className="px-2 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                                      onClick={() => onDeleteUser(u.id, u.username)}
                                      disabled={locked || isAdminUser}
                                      title={isAdminUser ? "Admin kann nicht gelöscht werden" : "Benutzer löschen"}
                                    >Löschen</button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </AdminSection>
            </>
          )}

          {area === "einsatz" && (
            <>
              <div id={sectionDomId("operational-policy")} className="scroll-mt-20"><OperationalPolicyAdminPanel /></div>
              <div id={sectionDomId("catalogs")} className="scroll-mt-20"><ConfigCatalogAdminPanel /><AdminSection helpId="contacts" title="Kontakte verwalten" description="Pflegt Kontakte und Kommunikationskanäle, die in der Kontaktliste und bei der Empfängerauswahl verwendet werden."><User_Contacts /></AdminSection></div>
              <AdminSection helpId="import" id={sectionDomId("import")} description="Legt fest, wie eingelesene Einsatzmeldungen automatisch verarbeitet und dem Einsatzboard zugeordnet werden." title="Import-Einstellungen">
                <SaveSlot id="import" label="Import-Einstellungen" value={autoConfigDraft} setValue={setAutoConfigDraft} baseKey={autoConfig}
                  save={() => saveAutoConfig(autoConfigDraft)} />
                <div className="mt-3 space-y-3 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2">
                      <input data-help="import.autoEnabled"
                        type="checkbox"
                        checked={!!autoConfigDraft.enabled}
                        onChange={(e) => setAutoConfigDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                        disabled={locked || savingAutoConfig}
                      />
                      Auto-Import aktivieren
                    </label>
                    <label className="flex items-center gap-2">
                      <span>Intervall (Sekunden)</span>
                      <input data-help="import.interval"
                        type="number"
                        min={5}
                        max={3600}
                        className="border px-2 py-1 rounded w-24"
                        value={autoConfigDraft.intervalSec}
                        onChange={(e) => {
                          const value = e.target.value.replace(/[^0-9]/g, "");
                          setAutoConfigDraft((prev) => ({ ...prev, intervalSec: value }));
                        }}
                        disabled={locked || savingAutoConfig}
                      />
                    </label>
                  </div>
                  <label className="inline-flex items-center gap-2">
                    <input data-help="import.demoMode"
                      type="checkbox"
                      checked={!!autoConfigDraft.demoMode}
                      onChange={(e) => setAutoConfigDraft((prev) => ({ ...prev, demoMode: e.target.checked }))}
                      disabled={locked || savingAutoConfig}
                    />
                    Demomodus (Fetcher beim Import nicht starten)
                  </label>
                  <div className="text-xs text-gray-500">
                    Bei aktivem Demomodus wird der Fetcher für manuelle und automatische Importe nicht aufgerufen.
                  </div>
                  <div className="border-t pt-3 space-y-2">
                    <div className="font-semibold">Stabsunabhängiger Demomodus</div>
                    <p className="text-xs text-gray-600">ETB, Meldestelle und Aufgaben sind unabhängig vom Stabstatus bearbeitbar. Änderungen verbleiben im vorhandenen Datenbestand. Der Import wird separat eingestellt.</p>
                    <button data-help="import.operationalDemo" type="button" className="border px-3 py-1 rounded bg-amber-100"
                      disabled={!!demoBlockReason} onClick={changeDemoMode}>
                      {demoState?.demoMode?"Demomodus deaktivieren":"Demomodus aktivieren"}
                    </button>
                    {demoBlockReason&&<p role="status" className="text-xs text-amber-800">{demoBlockReason}</p>}
                  </div>
                </div>
              </AdminSection>
              <AdminSection helpId="fetcher" id={sectionDomId("fetcher")} description="Hinterlegt die Anmeldung der externen Importquelle, damit der Fetcher Einsatzdaten mit den gespeicherten Zugangsdaten abrufen kann." title="Fetcher-Zugangsdaten (global)">
                <SaveSlot id="fetcher" label="Fetcher-Zugangsdaten" value={fetcherDraft} setValue={setFetcherDraft} baseKey="fetcher" save={saveFetcher} />
                <div className="mt-3 text-sm">
                  Status:{" "}
                  {fetcherInfo.has ? (
                    <b className="text-emerald-700">gesetzt</b>
                  ) : (
                    <b className="text-rose-700">fehlt</b>
                  )}
                  {fetcherInfo.updatedAt && (
                    <> • zuletzt geändert: <code>{new Date(fetcherInfo.updatedAt).toLocaleString("de-AT",{hour12:false})}</code></>
                  )}
                </div>
                <form onSubmit={(e) => e.preventDefault()} className="mt-3 grid grid-cols-2 gap-2 items-center max-w-3xl" autoComplete="off">
                  <input data-help="fetcher.username" placeholder="Fetcher Benutzername" className="border px-2 py-1 rounded" disabled={locked}
                    value={fetcherDraft.username} onChange={(e) => setFetcherDraft((d) => ({ ...d, username: e.target.value }))} />
                  <input data-help="fetcher.password" type="password" placeholder="Fetcher Passwort" className="border px-2 py-1 rounded" disabled={locked} autoComplete="new-password"
                    value={fetcherDraft.password} onChange={(e) => setFetcherDraft((d) => ({ ...d, password: e.target.value }))} />
                </form>
                <div className="text-xs text-gray-500 mt-2">
                  Diese Zugangsdaten gelten für <b>alle Benutzer</b>. Start/Stopp nutzt immer den globalen Satz.
                </div>
              </AdminSection>
              <AdminSection helpId="apisched" id={sectionDomId("apisched")} description="Plant HTTP-Aufrufe zu festgelegten Zeiten, damit EINFO konfigurierte Dienste nach Zeitplan aufruft." title="Zeitgesteuerte API-Calls">
                <SaveSlot id="apischedule" label={editingApiSchedule ? "API-Zeitplan (Änderung)" : "API-Zeitplan (neu)"} value={apiScheduleDraft} setValue={setApiScheduleDraft}
                  baseKey={apiScheduleDraft.id || "neu"} save={() => onSaveApiSchedule({ preventDefault() {} })} />
                <div className="mt-3 space-y-3 text-sm">
                  <div className="text-xs text-gray-500">
                    Ruft hinterlegte URLs im gewünschten Rhythmus auf (GET/POST/PUT/PATCH/DELETE). Antwortinhalt wird verworfen, Fehler werden protokolliert.
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm border-separate border-spacing-y-2">
                      <thead>
                        <tr className="text-left text-xs text-gray-500">
                          <th className="px-2">Titel</th>
                          <th className="px-2">URL</th>
                          <th className="px-2">Methode</th>
                          <th className="px-2">Rhythmus</th>
                          <th className="px-2">Letzter Aufruf</th>
                          <th className="px-2">Aktiv</th>
                          <th className="px-2">Aktionen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {apiSchedules.length === 0 ? (
                          <tr>
                            <td className="px-2 py-2 text-gray-500" colSpan={7}>– keine Zeitpläne hinterlegt –</td>
                          </tr>
                        ) : (
                          apiSchedules.map((entry) => (
                            <tr key={entry.id} className="bg-white shadow-sm rounded">
                              <td className="px-2 py-2 font-medium">{entry.label || "(ohne Titel)"}</td>
                              <td className="px-2 py-2 break-all">{entry.url}</td>
                              <td className="px-2 py-2">{entry.method || "GET"}</td>
                              <td className="px-2 py-2">
                                {entry.mode === "time"
                                  ? `täglich ${entry.timeOfDay || "–"}`
                                  : `${entry.intervalMinutes || "–"} min`}
                              </td>
                              <td className="px-2 py-2 text-xs text-gray-600">{apiScheduleLastRunLabel(entry.lastRunAt)}{entry.lastError && <div className="text-red-700 break-all" title={entry.lastError}>Fehler: {entry.lastError}</div>}</td>
                              <td className="px-2 py-2 text-center">{entry.enabled !== false ? "Ja" : "Nein"}</td>
                              <td className="px-2 py-2 space-x-2 whitespace-nowrap">
                                <button data-help="apisched.edit"
                                  type="button"
                                  className="px-2 py-1 rounded border"
                                  onClick={() => startEditApiSchedule(entry)}
                                  disabled={savingApiSchedule}
                                >
                                  Bearbeiten
                                </button>
                                <button data-help="apisched.resetLastRun"
                                  type="button"
                                  className="px-2 py-1 rounded border"
                                  onClick={() => onResetApiScheduleLastRun(entry.id)}
                                  disabled={savingApiSchedule}
                                >
                                  Zurücksetzen
                                </button>
                                <button data-help="apisched.delete"
                                  type="button"
                                  className="px-2 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                                  onClick={() => onDeleteApiSchedule(entry.id)}
                                  disabled={savingApiSchedule}
                                >
                                  Löschen
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {loadingApiSchedules && (
                    <div className="text-xs text-gray-500">Lade Zeitpläne …</div>
                  )}
                  <div className="font-medium text-gray-700">{editingApiSchedule ? "Zeitplan bearbeiten" : "Neuer Zeitplan"}</div>
                  <form onSubmit={(e) => e.preventDefault()} className="grid gap-3 lg:grid-cols-2">
                    <div className="space-y-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Titel (optional)</label>
                        <input data-help="apisched.label"
                          className="border px-2 py-1 rounded"
                          value={apiScheduleDraft.label}
                          onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, label: e.target.value }))}
                          disabled={savingApiSchedule}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">URL</label>
                        <input data-help="apisched.url"
                          className="border px-2 py-1 rounded"
                          type="text"
                          required
                          placeholder="/api/internal/… (eigener Server) oder https://example.com/webhook"
                          value={apiScheduleDraft.url}
                          onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, url: e.target.value }))}
                          disabled={savingApiSchedule}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">HTTP-Methode</label>
                        <select data-help="apisched.method"
                          className="border px-2 py-1 rounded w-40"
                          value={apiScheduleDraft.method}
                          onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, method: e.target.value }))}
                          disabled={savingApiSchedule}
                        >
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                          <option value="PUT">PUT</option>
                          <option value="PATCH">PATCH</option>
                          <option value="DELETE">DELETE</option>
                        </select>
                      </div>
                      {apiScheduleDraft.method && apiScheduleDraft.method !== "GET" && (
                        <div className="flex flex-col gap-1">
                          <label className="text-sm text-gray-700">Request-Body (optional, wird unverändert gesendet)</label>
                          <textarea data-help="apisched.body"
                            className="border px-2 py-1 rounded min-h-[80px]"
                            placeholder="z. B. JSON"
                            value={apiScheduleDraft.body}
                            onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, body: e.target.value }))}
                            disabled={savingApiSchedule}
                          />
                        </div>
                      )}
                    </div>
                    <div className="space-y-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Aufrufart</label>
                        <select data-help="apisched.mode"
                          className="border px-2 py-1 rounded"
                          value={apiScheduleDraft.mode}
                          onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, mode: e.target.value === "time" ? "time" : "interval" }))}
                          disabled={savingApiSchedule}
                        >
                          <option value="interval">Intervall (Minuten)</option>
                          <option value="time">Uhrzeit (täglich)</option>
                        </select>
                      </div>
                      {apiScheduleDraft.mode === "time" ? (
                        <div className="flex flex-col gap-1">
                          <label className="text-sm text-gray-700">Uhrzeit (HH:MM)</label>
                          <input data-help="apisched.time"
                            className="border px-2 py-1 rounded w-40"
                            type="time"
                            value={apiScheduleDraft.timeOfDay}
                            onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, timeOfDay: e.target.value }))}
                            disabled={savingApiSchedule}
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <label className="text-sm text-gray-700">Intervall (Minuten)</label>
                          <input data-help="apisched.interval"
                            className="border px-2 py-1 rounded w-32"
                            type="number"
                            min={1}
                            value={apiScheduleDraft.intervalMinutes}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^0-9]/g, "");
                              setApiScheduleDraft((prev) => ({ ...prev, intervalMinutes: value }));
                            }}
                            disabled={savingApiSchedule}
                          />
                        </div>
                      )}
                      <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                        <input data-help="apisched.enabled"
                          type="checkbox"
                          checked={!!apiScheduleDraft.enabled}
                          onChange={(e) => setApiScheduleDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                          disabled={savingApiSchedule}
                        />
                        Aktiv
                      </label>
                      <div className="flex items-center gap-2">
                        <button data-help="apisched.new"
                          type="button"
                          className="border rounded px-3 py-1"
                          onClick={resetApiScheduleDraft}
                          disabled={savingApiSchedule}
                        >
                          Neuer Zeitplan
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              </AdminSection>
            </>
          )}

          {area === "protokoll" && (
            <>
              <AdminSection helpId="etb-rules" id={sectionDomId("etb-rules")} description="Steuert, welche regionalen Wetter- und Pegeldaten unter den eingestellten Bedingungen ETB-Vorschläge auslösen." title="ETB-Regelwerk"><EtbRulesAdminPanel locked={locked}/></AdminSection>
              <div id={sectionDomId("printcopies")} className="scroll-mt-20"><PrintCopiesAdminPanel locked={locked} /></div>
              <AdminSection helpId="autoprint" id={sectionDomId("autoprint")} description="Steuert, welche eingehenden oder ausgehenden Protokolleinträge automatisch für den Meldestellendruck bereitgestellt werden." title="Auto-Druck (Protokoll)">
                <SaveSlot id="autoprint" label="Auto-Druck" value={autoPrintDraft} setValue={setAutoPrintDraft} baseKey={autoPrintConfig} save={onSaveAutoPrintConfig} />
                <div className="mt-3 space-y-3 text-sm">
                  <div className="font-medium text-gray-800">Variante 1: PDF-Sammeldruck (Laserdrucker)</div>
                  <label className="inline-flex items-center gap-2">
                    <input data-help="autoprint.enabled"
                      type="checkbox"
                      checked={!!autoPrintDraft.enabled}
                      onChange={(e) => setAutoPrintDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                      disabled={locked || savingAutoPrintConfig}
                    />
                    Automatischen Druck aktivieren
                  </label>
                  <div className="flex items-center gap-3 flex-wrap">
                    <label htmlFor="autoPrintPrinter" className="text-sm text-gray-700">
                      Drucker
                    </label>
                    <select data-help="autoprint.printer"
                      id="autoPrintPrinter"
                      className="border px-2 py-1 rounded w-64"
                      value={autoPrintDraft.printer}
                      onChange={(e) => setAutoPrintDraft((prev) => ({ ...prev, printer: e.target.value }))}
                      disabled={locked || savingAutoPrintConfig}
                    >
                      <option value="">
                        Systemstandard{serverPrinters.defaultPrinter ? ` (${serverPrinters.defaultPrinter})` : ""}
                      </option>
                      {printerOptionsFor(autoPrintDraft.printer).map((name) => (
                        <option key={name} value={name}>
                          {name}{serverPrinters.printers.includes(name) ? "" : " (nicht gefunden)"}
                        </option>
                      ))}
                    </select>
                    <button data-help="autoprint.testPdf"
                      type="button"
                      className="border rounded px-3 py-1"
                      onClick={() => onTestAutoPrint("pdf")}
                      disabled={locked || !!testingPrint}
                    >
                      {testingPrint === "pdf" ? "Druckt…" : "Testdruck"}
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <label htmlFor="autoPrintInterval" className="text-sm text-gray-700">
                      Intervall (Minuten)
                    </label>
                    <input data-help="autoprint.interval"
                      id="autoPrintInterval"
                      type="number"
                      min={1}
                      className="border px-2 py-1 rounded w-24"
                      value={autoPrintDraft.intervalMinutes}
                      onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9]/g, "");
                        setAutoPrintDraft((prev) => ({ ...prev, intervalMinutes: value }));
                      }}
                      disabled={locked || savingAutoPrintConfig}
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <label htmlFor="autoPrintScope" className="text-sm text-gray-700">
                      Umfang
                    </label>
                    <select data-help="autoprint.scope"
                      id="autoPrintScope"
                      className="border px-2 py-1 rounded w-64"
                      value={autoPrintDraft.entryScope}
                      onChange={(e) => {
                        const value = normalizeAutoPrintScope(e.target.value);
                        setAutoPrintDraft((prev) => ({ ...prev, entryScope: value }));
                      }}
                      disabled={locked || savingAutoPrintConfig}
                    >
                      <option value="interval">Nur Meldungen im Intervall</option>
                      <option value="all">Alle Meldungen</option>
                    </select>
                  </div>
                  <div className="text-xs text-gray-500">
                    {autoPrintDraft.entryScope === "all"
                      ? "Es werden alle vorhandenen Protokollmeldungen gedruckt."
                      : "Es werden nur Meldungen gedruckt, die seit dem letzten Lauf erfasst wurden."}
                  </div>
                  <div className="flex items-center gap-3 text-xs text-gray-500">
                    <span>Letzter Lauf:</span>
                    <span>{autoPrintLastRunLabel || "—"}</span>
                  </div>

                  <hr className="my-2" />

                  <div className="font-medium text-gray-800">Variante 2: Zeilendruck (Nadeldrucker, jede Meldung einzeln)</div>
                  <label className="inline-flex items-center gap-2">
                    <input data-help="autoprint.lineEnabled"
                      type="checkbox"
                      checked={!!autoPrintDraft.lineEnabled}
                      onChange={(e) => setAutoPrintDraft((prev) => ({ ...prev, lineEnabled: e.target.checked }))}
                      disabled={locked || savingAutoPrintConfig}
                    />
                    Zeilendruck aktivieren
                  </label>
                  <div className="flex items-center gap-3 flex-wrap">
                    <label htmlFor="linePrintPrinter" className="text-sm text-gray-700">
                      Drucker
                    </label>
                    <select data-help="autoprint.linePrinter"
                      id="linePrintPrinter"
                      className="border px-2 py-1 rounded w-64"
                      value={autoPrintDraft.linePrinter}
                      onChange={(e) => setAutoPrintDraft((prev) => ({ ...prev, linePrinter: e.target.value }))}
                      disabled={locked || savingAutoPrintConfig}
                    >
                      <option value="">– bitte wählen –</option>
                      {printerOptionsFor(autoPrintDraft.linePrinter).map((name) => (
                        <option key={name} value={name}>
                          {name}{serverPrinters.printers.includes(name) ? "" : " (nicht gefunden)"}
                        </option>
                      ))}
                    </select>
                    <button data-help="autoprint.testLine"
                      type="button"
                      className="border rounded px-3 py-1"
                      onClick={() => onTestAutoPrint("line")}
                      disabled={locked || !!testingPrint || !autoPrintDraft.linePrinter}
                    >
                      {testingPrint === "line" ? "Druckt…" : "Testzeile"}
                    </button>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <label htmlFor="linePrintCols" className="text-sm text-gray-700">
                      Zeichen pro Zeile
                    </label>
                    <input data-help="autoprint.lineCols"
                      id="linePrintCols"
                      type="number"
                      min={40}
                      max={160}
                      className="border px-2 py-1 rounded w-24"
                      value={autoPrintDraft.lineCols}
                      onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9]/g, "");
                        setAutoPrintDraft((prev) => ({ ...prev, lineCols: value }));
                      }}
                      disabled={locked || savingAutoPrintConfig}
                    />
                    <label htmlFor="linePrintPoll" className="text-sm text-gray-700">
                      Prüfintervall (Sekunden)
                    </label>
                    <input data-help="autoprint.linePoll"
                      id="linePrintPoll"
                      type="number"
                      min={5}
                      className="border px-2 py-1 rounded w-24"
                      value={autoPrintDraft.linePollSec}
                      onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9]/g, "");
                        setAutoPrintDraft((prev) => ({ ...prev, linePollSec: value }));
                      }}
                      disabled={locked || savingAutoPrintConfig}
                    />
                  </div>
                  <div className="text-xs text-gray-500">
                    Jede neu angelegte Meldung wird als Text ohne Seitenvorschub gedruckt (80 Zeichen = 10 cpi).
                    Der Drucker muss in CUPS als RAW-Warteschlange eingerichtet sein. Beim Aktivieren wird der
                    bisherige Bestand nicht nachgedruckt.
                  </div>
                  <div className="flex items-center gap-3 text-xs text-gray-500">
                    <span>Letzte Prüfung:</span>
                    <span>{linePrintLastRunLabel || "—"}</span>
                  </div>

                  {serverPrinters.error && (
                    <div className="text-xs text-red-600">Druckerliste: {serverPrinters.error}</div>
                  )}
                  <div className="flex items-center gap-3">
                    <button data-help="autoprint.refreshPrinters"
                      type="button"
                      className="border rounded px-3 py-1"
                      onClick={loadServerPrinters}
                      disabled={locked}
                    >
                      Druckerliste aktualisieren
                    </button>
                  </div>
                </div>
              </AdminSection>
            </>
          )}

          {area === "email" && (
            <>
              <div id={sectionDomId("mailboxes")} className="scroll-mt-20"><MailboxAdminPanel locked={locked} /></div>
              <MailInboxAdminPanel locked={locked} inboxId={sectionDomId("mail-inbox")} rulesId={sectionDomId("mail-rules")}/>
              <AdminSection helpId="smtp" id={sectionDomId("smtp")} description="Legt Server, Anmeldung und Absender für Systemmails fest und bestimmt damit, wie EINFO diese E-Mails versendet." title={<>E-Mail / SMTP
                  {mailConfig && (
                    <span className={`ml-2 text-xs px-1.5 py-0.5 rounded ${
                      mailConfig.host ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-600"
                    }`}>
                <SaveSlot id="smtp" label="E-Mail / SMTP" value={mailDraft} setValue={setMailDraft} baseKey={mailConfig} save={saveMailConfig} />
                      {mailConfig.host ? "konfiguriert" : "nicht konfiguriert"}
                    </span>
                  )}</>}>
                <div className="mt-3 space-y-4 text-sm">
                  {mailMsg && <div className="text-green-700 bg-green-50 border border-green-200 rounded px-3 py-1">{mailMsg}</div>}
                  {mailErr && <div className="text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1">{mailErr}</div>}

                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">SMTP Verbindung</legend>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <label className="block col-span-2">
                        <span className="text-xs text-gray-500">Host</span>
                        <input data-help="smtp.host" type="text" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.host}
                          placeholder="smtp.example.com"
                          onChange={e => setMailDraft(d => ({ ...d, host: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                      <label className="block">
                        <span className="text-xs text-gray-500">Port</span>
                        <input data-help="smtp.port" type="number" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.port}
                          onChange={e => setMailDraft(d => ({ ...d, port: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                      <div className="flex flex-col gap-1 pt-1">
                        <label className="flex items-center gap-2 text-xs">
                          <input data-help="smtp.starttls" type="checkbox" checked={mailDraft.starttls}
                            onChange={e => setMailDraft(d => ({ ...d, starttls: e.target.checked }))}
                            disabled={locked || savingMail} />
                          STARTTLS (Port 587)
                        </label>
                        <label className="flex items-center gap-2 text-xs">
                          <input data-help="smtp.secure" type="checkbox" checked={mailDraft.secure}
                            onChange={e => setMailDraft(d => ({ ...d, secure: e.target.checked }))}
                            disabled={locked || savingMail} />
                          SMTPS / TLS (Port 465)
                        </label>
                      </div>
                    </div>
                  </fieldset>

                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Zugangsdaten</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-xs text-gray-500">Benutzername / E-Mail</span>
                        <input data-help="smtp.user" type="text" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.user}
                          placeholder="postfach@domain.at"
                          onChange={e => setMailDraft(d => ({ ...d, user: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                      <label className="block">
                        <span className="text-xs text-gray-500">
                          Passwort {mailPasswordSet && !mailDraft.pass ? "(gesetzt)" : ""}
                        </span>
                        <input data-help="smtp.pass" type="password" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.pass}
                          placeholder={mailPasswordSet ? "••••••••" : "Passwort eingeben"}
                          onChange={e => setMailDraft(d => ({ ...d, pass: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                    </div>
                  </fieldset>

                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Absender</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="block">
                        <span className="text-xs text-gray-500">Absenderadresse (From)</span>
                        <input data-help="smtp.from" type="text" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.from}
                          placeholder="Feuerwehr Leitstelle <postfach@domain.at>"
                          onChange={e => setMailDraft(d => ({ ...d, from: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                      <label className="block">
                        <span className="text-xs text-gray-500">Reply-To (optional)</span>
                        <input data-help="smtp.replyTo" type="text" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailDraft.replyTo}
                          placeholder="antwort@domain.at"
                          onChange={e => setMailDraft(d => ({ ...d, replyTo: e.target.value }))}
                          disabled={locked || savingMail} />
                      </label>
                    </div>
                  </fieldset>


                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Verbindungstest</legend>
                    <div className="flex gap-2 items-end">
                      <label className="block flex-1">
                        <span className="text-xs text-gray-500">Test-Mail senden an</span>
                        <input data-help="smtp.testAddr" type="email" className="w-full border rounded px-2 py-1 text-sm"
                          value={mailTestAddr}
                          placeholder="test@domain.at"
                          onChange={e => setMailTestAddr(e.target.value)}
                          disabled={locked || testingMail} />
                      </label>
                      <button data-help="smtp.testSend"
                        className="px-3 py-1.5 rounded border border-blue-400 text-blue-700 text-sm hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
                        onClick={testMailConfig}
                        disabled={locked || testingMail || !mailTestAddr}>
                        {testingMail ? "Sende…" : "Test senden"}
                      </button>
                    </div>
                    <p className="text-xs text-gray-400">
                      Sendet eine Test-Mail mit der aktuell gespeicherten Konfiguration.
                      Speichere zuerst, bevor du den Test verwendest.
                    </p>
                  </fieldset>

                  <p className="text-xs text-gray-400">
                    Änderungen werden sofort aktiv – kein Serverneustart erforderlich.
                    Die Einstellungen liegen in der Config-Datenbank; das SMTP-Passwort wird separat verschlüsselt gespeichert.
                  </p>
                </div>
              </AdminSection>
              <AdminSection helpId="mailsched" id={sectionDomId("mailsched")} description="Plant wiederkehrende E-Mails an konfigurierte Empfänger und ändert Versandzeit und Inhalt der jeweiligen Aufgabe." title="Zeitgesteuerter Mailversand">
                <SaveSlot id="mailschedule" label={editingMailSchedule ? "Mail-Zeitplan (Änderung)" : "Mail-Zeitplan (neu)"} value={mailScheduleDraft} setValue={setMailScheduleDraft}
                  baseKey={mailScheduleDraft.id || "neu"} save={() => onSaveMailSchedule({ preventDefault() {} })} />
                <div className="mt-3 space-y-3 text-sm">
                  <div className="text-xs text-gray-500">
                    Versand an hinterlegte Empfänger mit festem Intervall oder täglicher Uhrzeit. Anhänge werden vom Serverpfad geladen.
                  </div>
                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm border-separate border-spacing-y-2">
                      <thead>
                        <tr className="text-left text-xs text-gray-500">
                          <th className="px-2">Titel / Betreff</th>
                          <th className="px-2">Empfänger</th>
                          <th className="px-2">Rhythmus</th>
                          <th className="px-2">Anhang</th>
                          <th className="px-2">Letzter Versand</th>
                          <th className="px-2">Aktiv</th>
                          <th className="px-2">Aktionen</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mailSchedules.length === 0 ? (
                          <tr>
                            <td className="px-2 py-2 text-gray-500" colSpan={7}>– keine Zeitpläne hinterlegt –</td>
                          </tr>
                        ) : (
                          mailSchedules.map((entry) => (
                            <tr key={entry.id} className="bg-white shadow-sm rounded">
                              <td className="px-2 py-2 font-medium">{entry.label || entry.subject || "(ohne Titel)"}</td>
                              <td className="px-2 py-2">{entry.to}</td>
                              <td className="px-2 py-2">
                                {entry.mode === "time"
                                  ? `täglich ${entry.timeOfDay || "–"}`
                                  : `${entry.intervalMinutes || "–"} min`}
                              </td>
                              <td className="px-2 py-2 break-all">{entry.attachmentPath || "—"}</td>
                              <td className="px-2 py-2 text-xs text-gray-600">{mailScheduleLastRunLabel(entry.lastSentAt)}</td>
                              <td className="px-2 py-2 text-center">{entry.enabled !== false ? "Ja" : "Nein"}</td>
                              <td className="px-2 py-2 space-x-2 whitespace-nowrap">
                                <button data-help="mailsched.edit"
                                  type="button"
                                  className="px-2 py-1 rounded border"
                                  onClick={() => startEditMailSchedule(entry)}
                                  disabled={savingMailSchedule}
                                >
                                  Bearbeiten
                                </button>
                                <button data-help="mailsched.resetLastSent"
                                  type="button"
                                  className="px-2 py-1 rounded border"
                                  onClick={() => onResetMailScheduleLastSent(entry.id)}
                                  disabled={savingMailSchedule}
                                >
                                  Zurücksetzen
                                </button>
                                <button data-help="mailsched.delete"
                                  type="button"
                                  className="px-2 py-1 rounded border border-rose-300 text-rose-700 hover:bg-rose-50"
                                  onClick={() => onDeleteMailSchedule(entry.id)}
                                  disabled={savingMailSchedule}
                                >
                                  Löschen
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {loadingMailSchedules && (
                    <div className="text-xs text-gray-500">Lade Zeitpläne …</div>
                  )}
                  <div className="font-medium text-gray-700">{editingMailSchedule ? "Zeitplan bearbeiten" : "Neuer Zeitplan"}</div>
                  <form onSubmit={(e) => e.preventDefault()} className="grid gap-3 lg:grid-cols-2">
                    <div className="space-y-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Titel (optional)</label>
                        <input data-help="mailsched.label"
                          className="border px-2 py-1 rounded"
                          value={mailScheduleDraft.label}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, label: e.target.value }))}
                          disabled={savingMailSchedule}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Empfänger</label>
                        <input data-help="mailsched.to"
                          className="border px-2 py-1 rounded"
                          type="email"
                          required
                          value={mailScheduleDraft.to}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, to: e.target.value }))}
                          disabled={savingMailSchedule}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Betreff</label>
                        <input data-help="mailsched.subject"
                          className="border px-2 py-1 rounded"
                          required
                          value={mailScheduleDraft.subject}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, subject: e.target.value }))}
                          disabled={savingMailSchedule}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Mailtext</label>
                        <textarea data-help="mailsched.text"
                          className="border px-2 py-1 rounded min-h-[120px]"
                          required
                          value={mailScheduleDraft.text}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, text: e.target.value }))}
                          disabled={savingMailSchedule}
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Versandart</label>
                        <select data-help="mailsched.mode"
                          className="border px-2 py-1 rounded"
                          value={mailScheduleDraft.mode}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, mode: e.target.value === "time" ? "time" : "interval" }))}
                          disabled={savingMailSchedule}
                        >
                          <option value="interval">Intervall (Minuten)</option>
                          <option value="time">Uhrzeit (täglich)</option>
                        </select>
                      </div>
                      {mailScheduleDraft.mode === "time" ? (
                        <div className="flex flex-col gap-1">
                          <label className="text-sm text-gray-700">Uhrzeit (HH:MM)</label>
                          <input data-help="mailsched.time"
                            className="border px-2 py-1 rounded w-40"
                            type="time"
                            value={mailScheduleDraft.timeOfDay}
                            onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, timeOfDay: e.target.value }))}
                            disabled={savingMailSchedule}
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <label className="text-sm text-gray-700">Intervall (Minuten)</label>
                          <input data-help="mailsched.interval"
                            className="border px-2 py-1 rounded w-32"
                            type="number"
                            min={1}
                            value={mailScheduleDraft.intervalMinutes}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^0-9]/g, "");
                              setMailScheduleDraft((prev) => ({ ...prev, intervalMinutes: value }));
                            }}
                            disabled={savingMailSchedule}
                          />
                        </div>
                      )}
                      <div className="flex flex-col gap-1">
                        <label className="text-sm text-gray-700">Anhang (Serverpfad)</label>
                        <input data-help="mailsched.attachment"
                          className="border px-2 py-1 rounded"
                          placeholder="prints/uebersicht/feldkirchen_show-all_24h.svg"
                          value={mailScheduleDraft.attachmentPath}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, attachmentPath: e.target.value }))}
                          disabled={savingMailSchedule}
                        />
                      </div>
                      <label className="inline-flex items-center gap-2 text-sm text-gray-700">
                        <input data-help="mailsched.enabled"
                          type="checkbox"
                          checked={!!mailScheduleDraft.enabled}
                          onChange={(e) => setMailScheduleDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                          disabled={savingMailSchedule}
                        />
                        Aktiv
                      </label>
                      <div className="flex items-center gap-2">
                        <button data-help="mailsched.new"
                          type="button"
                          className="border rounded px-3 py-1"
                          onClick={resetMailScheduleDraft}
                          disabled={savingMailSchedule}
                        >
                          Neuer Zeitplan
                        </button>
                      </div>
                    </div>
                  </form>
                </div>
              </AdminSection>
            </>
          )}

          {area === "eingabe" && (
            <>
              <div id={sectionDomId("speech")} className="scroll-mt-20"><SpeechAdminPanel locked={locked} /></div>
              <div id={sectionDomId("textinput")} className="scroll-mt-20"><TextInputAdminPanel locked={locked} /><ThesaurusAdminPanel locked={locked} /></div>
              <div id={sectionDomId("scanner")} className="scroll-mt-20"><ScannerAdminPanel locked={locked} /></div>
            </>
          )}

          {area === "ki" && (
            <>
              {hasBenchmark&&<BenchmarkAdminPanel id={sectionDomId("ki-benchmark")} locked={locked||loading||demoMasterLocked!==false}/>}
              <AdminSection helpId="chatbot" id={sectionDomId("chatbot")} description="Konfiguriert die Verbindung zwischen EINFO und dem Chatbot-Worker, damit Arbeitsaufträge an den vorgesehenen Dienst gehen." title="Chatbot & Worker">
                <div className="mt-3 space-y-3 text-sm">
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span className={`inline-block w-3 h-3 rounded-full ${
                        chatbotStatus.chatbot?.ready ? "bg-green-500" :
                        chatbotStatus.chatbot?.running ? "bg-yellow-500" : "bg-gray-400"
                      }`} />
                      <span>Chatbot: <b>{
                        chatbotStatus.chatbot?.ready ? "Läuft" :
                        chatbotStatus.chatbot?.running ? "Startet..." : "Gestoppt"
                      }</b></span>
                      {chatbotStatus.chatbot?.pid && <span className="text-xs text-gray-500">(PID: {chatbotStatus.chatbot.pid})</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`inline-block w-3 h-3 rounded-full ${chatbotStatus.worker?.running ? "bg-green-500" : "bg-gray-400"}`} />
                      <span>Worker: <b>{chatbotStatus.worker?.running ? "Läuft" : "Gestoppt"}</b></span>
                      {chatbotStatus.worker?.pid && <span className="text-xs text-gray-500">(PID: {chatbotStatus.worker.pid})</span>}
                    </div>
                    <button data-help="chatbot.refresh"
                      type="button"
                      className="ml-auto px-2 py-1 border rounded text-xs"
                      disabled={chatbotLoading}
                      onClick={async () => {
                        setChatbotLoading(true);
                        await refreshChatbotStatus();
                        setChatbotLoading(false);
                      }}
                    >
                      Status aktualisieren
                    </button>
                  </div>

                  <div className="grid gap-2 text-xs text-gray-600">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-[70px] font-medium text-gray-700">Chatbot</span>
                      <button data-help="chatbot.chatbotStart"
                        type="button"
                        className="px-3 py-1 rounded bg-green-600 hover:bg-green-700 text-white disabled:opacity-60"
                        disabled={locked || chatbotLoading || chatbotStatus.chatbot?.running}
                        onClick={async () => {
                          setErr(""); setMsg(""); setChatbotLoading(true);
                          try {
                            const res = await fetch("/api/user/admin/chatbot/server/start", { method: "POST", credentials: "include" });
                            const js = await res.json();
                            if (!res.ok || js.error) throw new Error(js.error || "Start fehlgeschlagen");
                            const nextStatus = js.status ?? ((js.chatbot || js.worker) ? js : null);
                            if (nextStatus) setChatbotStatus(nextStatus);
                            else await refreshChatbotStatus();
                            setMsg("Chatbot gestartet.");
                          } catch (ex) {
                            setErr(ex.message || "Start fehlgeschlagen");
                          } finally {
                            setChatbotLoading(false);
                          }
                        }}
                      >
                        Starten
                      </button>
                      <button data-help="chatbot.chatbotStop"
                        type="button"
                        className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
                        disabled={locked || chatbotLoading || !chatbotStatus.chatbot?.running}
                        onClick={async () => {
                          setErr(""); setMsg(""); setChatbotLoading(true);
                          try {
                            const res = await fetch("/api/user/admin/chatbot/server/stop", { method: "POST", credentials: "include" });
                            const js = await res.json();
                            if (!res.ok || js.error) throw new Error(js.error || "Stop fehlgeschlagen");
                            const nextStatus = js.status ?? ((js.chatbot || js.worker) ? js : null);
                            if (nextStatus) setChatbotStatus(nextStatus);
                            else await refreshChatbotStatus();
                            setMsg("Chatbot gestoppt.");
                          } catch (ex) {
                            setErr(ex.message || "Stop fehlgeschlagen");
                          } finally {
                            setChatbotLoading(false);
                          }
                        }}
                      >
                        Stoppen
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-[70px] font-medium text-gray-700">Worker</span>
                      <button data-help="chatbot.workerStart"
                        type="button"
                        className="px-3 py-1 rounded bg-green-600 hover:bg-green-700 text-white disabled:opacity-60"
                        disabled={locked || chatbotLoading || chatbotStatus.worker?.running}
                        onClick={async () => {
                          setErr(""); setMsg(""); setChatbotLoading(true);
                          try {
                            const res = await fetch("/api/user/admin/chatbot/worker/start", { method: "POST", credentials: "include" });
                            const js = await res.json();
                            if (!res.ok || js.error) throw new Error(js.error || "Start fehlgeschlagen");
                            const nextStatus = js.status ?? ((js.chatbot || js.worker) ? js : null);
                            if (nextStatus) setChatbotStatus(nextStatus);
                            else await refreshChatbotStatus();
                            setMsg("Worker gestartet.");
                          } catch (ex) {
                            setErr(ex.message || "Start fehlgeschlagen");
                          } finally {
                            setChatbotLoading(false);
                          }
                        }}
                      >
                        Starten
                      </button>
                      <button data-help="chatbot.workerStop"
                        type="button"
                        className="px-3 py-1 rounded bg-red-600 hover:bg-red-700 text-white disabled:opacity-60"
                        disabled={locked || chatbotLoading || !chatbotStatus.worker?.running}
                        onClick={async () => {
                          setErr(""); setMsg(""); setChatbotLoading(true);
                          try {
                            const res = await fetch("/api/user/admin/chatbot/worker/stop", { method: "POST", credentials: "include" });
                            const js = await res.json();
                            if (!res.ok || js.error) throw new Error(js.error || "Stop fehlgeschlagen");
                            const nextStatus = js.status ?? ((js.chatbot || js.worker) ? js : null);
                            if (nextStatus) setChatbotStatus(nextStatus);
                            else await refreshChatbotStatus();
                            setMsg("Worker gestoppt.");
                          } catch (ex) {
                            setErr(ex.message || "Stop fehlgeschlagen");
                          } finally {
                            setChatbotLoading(false);
                          }
                        }}
                      >
                        Stoppen
                      </button>
                    </div>
                  </div>

                  <div className="text-xs text-gray-500">
                    Chatbot-Server (Port 3100) und Simulations-Worker lassen sich getrennt starten/stoppen.
                  </div>
                </div>
              </AdminSection>
              <AdminSection helpId="worker" id={sectionDomId("worker")} description="Legt das Abfrageintervall fest, mit dem der Worker nach neuen Aufträgen sucht." title="Worker-Intervall Einstellung">
                <SaveSlot id="worker" label="Worker-Intervall" value={workerConfigDraft} setValue={setWorkerConfigDraft} baseKey={workerConfig} save={saveWorkerConfig} />
                <div className="mt-3 space-y-3 text-sm">
                  <p className="text-gray-600">
                    Aktuelles Intervall: <strong>{(workerConfig.intervalMs / 1000).toFixed(1)}s</strong>
                    {chatbotStatus.worker?.running && (
                      <span className="ml-2 text-green-600 font-medium">
                        (Worker läuft, Änderung wird in ~10s übernommen)
                      </span>
                    )}
                  </p>

                  <div className="flex items-center gap-3">
                    <label className="font-medium">Intervall (Sekunden):</label>
                    <input data-help="worker.interval"
                      type="number"
                      min="5"
                      step="1"
                      className="border rounded px-2 py-1 w-24"
                      disabled={locked || savingWorkerConfig}
                      value={workerConfigDraft.intervalSec}
                      onChange={(e) => setWorkerConfigDraft({ ...workerConfigDraft, intervalSec: e.target.value })}
                    />
                  </div>

                  <div className="text-xs text-gray-500">
                    Min. 5 Sekunden. Der Worker überwacht die Config-Datei und passt das Intervall automatisch an.
                  </div>
                </div>
              </AdminSection>
              <div id={sectionDomId("ai-actions")} className="scroll-mt-20"><AiActionsAdminPanel locked={locked}/></div>
              <div id={sectionDomId("ai-memory")} className="scroll-mt-20"><AiMemoryAdminPanel locked={locked}/></div>
              <div id={sectionDomId("ai-geo-memory")} className="scroll-mt-20"><AiGeoMemoryAdminPanel locked={locked}/></div>
              <div id={sectionDomId("ai-feedback")} className="scroll-mt-20"><AiFeedbackAdminPanel locked={locked}/></div>
              <AdminSection helpId="analysis" id={sectionDomId("analysis")} description="Konfiguriert die KI-Auswertung von Meldungen und den Betrieb der Analyse-Warteschlange." title="KI-Analyse">
                <SaveSlot id="analysis" label="KI-Analyse" value={analysisConfigDraft} setValue={setAnalysisConfigDraft} baseKey={analysisConfig} save={onSaveAnalysisConfig} />
                <div className="mt-3 space-y-3 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input data-help="analysis.enabled"
                      type="checkbox"
                      checked={!!analysisConfigDraft.enabled}
                      onChange={(e) => setAnalysisConfigDraft((prev) => ({ ...prev, enabled: e.target.checked }))}
                      disabled={locked || savingAnalysisConfig}
                    />
                    KI-Analyse aktivieren
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input data-help="analysis.useRag"
                      type="checkbox"
                      checked={!!analysisConfigDraft.useRagContext}
                      onChange={(e) => setAnalysisConfigDraft((prev) => ({ ...prev, useRagContext: e.target.checked }))}
                      disabled={locked || savingAnalysisConfig}
                    />
                    RAG-Wissensdatenbank einbeziehen (SOPs, Richtlinien)
                  </label>
                  <div className="flex items-center gap-3">
                    <label htmlFor="analysisInterval" className="text-sm text-gray-700">
                      Intervall (Minuten)
                    </label>
                    <input data-help="analysis.interval"
                      id="analysisInterval"
                      type="number"
                      min={0}
                      className="border px-2 py-1 rounded w-24"
                      value={analysisConfigDraft.intervalMinutes}
                      onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9]/g, "");
                        setAnalysisConfigDraft((prev) => ({ ...prev, intervalMinutes: value }));
                      }}
                      disabled={locked || savingAnalysisConfig}
                    />
                  </div>
                  <div className="text-xs text-gray-500">
                    Aktuell: {analysisConfig.enabled ? "aktiv" : "deaktiviert"} · {analysisConfig.intervalMinutes} min · RAG: {analysisConfig.useRagContext ? "aktiviert" : "deaktiviert"}
                  </div>
                </div>
              </AdminSection>
              <AdminSection helpId="llm" id={sectionDomId("llm")} description="Ordnet KI-Aufgaben Modelle und Vorlagen zu und bestimmt damit, welche Konfiguration der Chatbot für die jeweilige Aufgabe verwendet." title="KI-Modell-Verwaltung">
                <div className="mt-3">
                  <BenchmarkModuleSwitch state={benchmarkState} locked={locked||loading||demoMasterLocked!==false} onChange={setBenchmarkState} />
                  <LLMModelManager chatbotReady={!!chatbotStatus.chatbot?.ready} />
                  <ChatbotBehaviorAdminPanel locked={locked} />
                </div>
              </AdminSection>
              <AdminSection helpId="scenario-templates" id={sectionDomId("scenario-templates")} description="Verwaltet Szenariovorlagen, die bei der Anlage eines neuen Arbeitsbereichs als Ausgangsdaten angeboten werden." title="Szenariovorlagen">
                <ScenarioTemplateAdminPanel locked={locked} />
                <ExperimentalScenarioAdminPanel locked={locked} />
              </AdminSection>
              <AdminSection helpId="knowledge" id={sectionDomId("knowledge")} description="Verwaltet Wissensquellen für die Chatbot-Suche und bestimmt durch Bereitstellung oder Entfernung, welche Inhalte abrufbar sind." title="Knowledge-Basis (RAG)">
                <div className="mt-3 space-y-4 text-sm">
                  {/* Datei-Upload */}
                  <div className="space-y-2">
                    <label className="font-medium">Neue Dateien hochladen</label>
                    <div className="flex items-center gap-2">
                      <input data-help="knowledge.upload"
                        type="file"
                        multiple
                        accept=".txt,.pdf,.json,.jsonl,.md"
                        disabled={uploadingFiles || locked}
                        onChange={async (e) => {
                          const files = e.target.files;
                          if (!files || files.length === 0) return;
                          setErr(""); setMsg(""); setUploadingFiles(true);
                          try {
                            const formData = new FormData();
                            const subdirInput = e.target.closest(".space-y-2")?.querySelector("[data-knowledge-subdir]");
                            const subdir = subdirInput?.value?.trim() || "";
                            if (subdir) formData.append("targetSubdir", subdir);
                            for (const file of files) {
                              formData.append("files", file);
                            }
                            const res = await fetch("/api/user/admin/knowledge/upload-multiple", {
                              method: "POST",
                              credentials: "include",
                              body: formData,
                            });
                            const js = await res.json();
                            if (!res.ok || js.error) throw new Error(js.error || "Upload fehlgeschlagen");
                            setMsg(js.message || `${js.count} Datei(en) hochgeladen`);
                            // Liste aktualisieren
                            const listRes = await fetch("/api/user/admin/knowledge/files", { credentials: "include" });
                            const listJs = await listRes.json();
                            if (listJs.ok !== false) setKnowledgeFiles(listJs.files || []);
                          } catch (ex) {
                            setErr(ex.message || "Upload fehlgeschlagen");
                          } finally {
                            setUploadingFiles(false);
                            e.target.value = "";
                          }
                        }}
                        className="block flex-1 text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-gray-600 whitespace-nowrap">Unterordner (optional):</label>
                      <input data-help="knowledge.subfolder"
                        type="text"
                        data-knowledge-subdir="true"
                        placeholder="z.B. s2/hochwasser"
                        disabled={uploadingFiles || locked}
                        className="border rounded px-2 py-1 text-xs flex-1 max-w-xs"
                      />
                    </div>
                    <div className="text-xs text-gray-500">
                      Erlaubte Dateitypen: .txt, .pdf, .json, .jsonl, .md (max. 50MB pro Datei)
                    </div>
                  </div>

                  {/* Verwendeter Index: Modell und Zeitpunkt des letzten Ingests */}
                  {knowledgeIndex && (
                    <div className="text-sm border rounded p-2 bg-gray-50" data-testid="knowledge-index-status">
                      <div>Letzter Ingest: <b>{knowledgeIndex.builtAt
                        ? new Date(knowledgeIndex.builtAt).toLocaleString("de-AT", { dateStyle: "medium", timeStyle: "short" })
                        : "auf diesem Gerät noch keiner, verwendet wird der mit ESAS ausgelieferte Index"}</b></div>
                      <div>Embedding-Modell des Index: <b>{knowledgeIndex.builtWith}</b></div>
                      <div className="text-xs text-gray-600">{knowledgeIndex.files} Dateien, {knowledgeIndex.chunks} Abschnitte im Index</div>
                    </div>
                  )}

                  {/* Index passt nicht zum eingestellten Embedding-Modell */}
                  {knowledgeIndex?.fits === false && (
                    <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                      Der Index wurde mit „{knowledgeIndex.builtWith}“ aufgebaut, eingestellt ist „{knowledgeIndex.embedModel}“.
                      Bis zum Neuaufbau mit „Ingest starten“ findet der Chatbot Wissen nur über Stichworte.
                    </div>
                  )}

                  {/* Ingest starten */}
                  <div className="flex items-center gap-2">
                    <button data-help="knowledge.ingest"
                      type="button"
                      className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
                      disabled={ingestRunning || locked}
                      onClick={async () => {
                        setErr(""); setMsg(""); setIngestRunning(true);
                        try {
                          const res = await fetch("/api/user/admin/knowledge/ingest", { method: "POST", credentials: "include" });
                          const js = await res.json();
                          if (!res.ok || js.error) throw new Error(js.error || "Ingest fehlgeschlagen");
                          setMsg(js.message || "Knowledge-Index erfolgreich aktualisiert.");
                          const listRes = await fetch("/api/user/admin/knowledge/files", { credentials: "include", cache: "no-store" }).catch(() => null);
                          const listJs = await listRes?.json().catch(() => null);
                          setKnowledgeIndex(listJs?.index || null);
                        } catch (ex) {
                          setErr(ex.message || "Ingest fehlgeschlagen");
                        } finally {
                          setIngestRunning(false);
                        }
                      }}
                    >
                      {ingestRunning ? "Indexierung läuft…" : "Ingest starten"}
                    </button>
                    <button data-help="knowledge.refresh"
                      type="button"
                      className="px-3 py-2 border rounded"
                      disabled={knowledgeLoading}
                      onClick={async () => {
                        setKnowledgeLoading(true);
                        try {
                          const res = await fetch("/api/user/admin/knowledge/files", { credentials: "include" });
                          const js = await res.json();
                          if (js.ok !== false) setKnowledgeFiles(js.files || []);
                          setKnowledgeIndex(js.index || null);
                        } catch {}
                        setKnowledgeLoading(false);
                      }}
                    >
                      Liste aktualisieren
                    </button>
                  </div>

                  {/* Dateiliste */}
                  <div>
                    <label className="font-medium">Vorhandene Knowledge-Dateien</label>
                    {knowledgeLoading ? (
                      <div className="text-xs text-gray-500 mt-2">Lade…</div>
                    ) : knowledgeFiles.length === 0 ? (
                      <div className="text-xs text-gray-500 mt-2">– keine Dateien vorhanden –</div>
                    ) : (
                      <div className="mt-2 max-h-64 overflow-y-auto border rounded">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50 sticky top-0">
                            <tr>
                              <th className="px-2 py-1 text-left">Pfad</th>
                              <th className="px-2 py-1 text-right">Größe</th>
                              <th className="px-2 py-1 text-right">Geändert</th>
                              <th className="px-2 py-1"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {knowledgeFiles.map((f) => {
                              const displayPath = f.relPath || f.name;
                              return (
                              <tr key={displayPath} className="border-t hover:bg-gray-50">
                                <td className="px-2 py-1 font-mono" title={displayPath}>{displayPath}</td>
                                <td className="px-2 py-1 text-right text-gray-500 whitespace-nowrap">
                                  {f.size < 1024 ? `${f.size} B` : f.size < 1048576 ? `${(f.size / 1024).toFixed(1)} KB` : `${(f.size / 1048576).toFixed(1)} MB`}
                                </td>
                                <td className="px-2 py-1 text-right text-gray-500 whitespace-nowrap">
                                  {new Date(f.modified).toLocaleString("de-AT", { hour12: false })}
                                </td>
                                <td className="px-2 py-1 text-right">
                                  <button data-help="knowledge.delete"
                                    type="button"
                                    className="text-red-600 hover:text-red-800"
                                    onClick={async () => {
                                      if (!window.confirm(`Datei "${displayPath}" wirklich löschen?`)) return;
                                      setErr(""); setMsg("");
                                      try {
                                        const res = await fetch(`/api/user/admin/knowledge/files/${encodeURIComponent(f.name)}?relPath=${encodeURIComponent(displayPath)}`, {
                                          method: "DELETE",
                                          credentials: "include",
                                        });
                                        const js = await res.json();
                                        if (!res.ok || js.error) throw new Error(js.error || "Löschen fehlgeschlagen");
                                        setKnowledgeFiles((prev) => prev.filter((x) => (x.relPath || x.name) !== displayPath));
                                        setMsg(`Datei "${displayPath}" gelöscht.`);
                                      } catch (ex) {
                                        setErr(ex.message || "Löschen fehlgeschlagen");
                                      }
                                    }}
                                  >
                                    Löschen
                                  </button>
                                </td>
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="text-xs text-gray-500">
                    Nach dem Hochladen neuer Dateien muss <b>Ingest</b> gestartet werden, um den Index zu aktualisieren.
                  </div>
                </div>
              </AdminSection>
              <AdminSection helpId="filter" id={sectionDomId("filter")} description="Konfiguriert die Regeln und Lernparameter, mit denen eingehende Meldungen für die KI-Auswertung ausgewählt werden." title="Hybrid-Filtersystem (Regeln + Context-Fingerprint + Lernen)">
                <div className="mt-3">
                  <FilteringRulesPanel locked={locked} />
                </div>
              </AdminSection>
              <AdminSection helpId="websearch" id={sectionDomId("websearch")} description="Wählt den Websuchdienst und seine Einstellungen für Funktionen, die externe Suchergebnisse abrufen." title="Websuche">
                <WebSearchAdminPanel locked={locked} />
              </AdminSection>
            </>
          )}

          {area === "karte" && (
            <>
              <AdminSection helpId="assetproxy" id={sectionDomId("assetproxy")} description="Legt fest, über welche freigegebenen Dienste EINFO externe Kartenressourcen für die Lagekarte abruft." title="Asset-Proxy & Lagekarte">
                <SaveSlot id="assetproxy" label="Asset-Proxy & Lagekarte" value={assetProxyDraft} setValue={setAssetProxyDraft} baseKey={assetProxyConfig} save={saveAssetProxy} />
                <div className="mt-3 space-y-4 text-sm max-w-xl">

                  {/* Globaler Modus */}
                  <div>
                    <p className="text-gray-600 text-xs mb-2">
                      Globaler Standard-Modus (gilt für alle URLs ohne eigene Einstellung):
                    </p>
                    <div className="flex flex-col gap-2">
                      {[
                        { value: "offline-only", label: "Nur lokaler Cache", desc: "kein Internet-Zugriff, ausschließlich lokal gecachte Dateien" },
                        { value: "online-first", label: "Online-First", desc: "versucht zuerst das Internet, fällt bei Ausfall auf Cache zurück" },
                      ].map(({ value, label, desc }) => (
                        <label key={value} className="flex items-start gap-2 cursor-pointer">
                          <input data-help="assetproxy.mode"
                            type="radio"
                            name="assetProxyMode"
                            value={value}
                            checked={assetProxyDraft.mode === value}
                            onChange={() => setAssetProxyDraft((d) => ({ ...d, mode: value }))}
                            disabled={locked}
                            className="mt-0.5"
                          />
                          <span>
                            <strong>{label}</strong>
                            <span className="text-gray-500 ml-1">– {desc}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Per-URL Overrides */}
                  <div>
                    <p className="text-gray-600 text-xs mb-2 font-medium">
                      Modus pro URL (überschreibt globalen Standard):
                    </p>
                    <div className="space-y-2">
                      {Object.entries(assetProxyDraft.urlOverrides || {}).map(([host, mode]) => (
                        <div key={host} className="flex items-center gap-2">
                          <span className="font-mono text-xs bg-gray-100 px-2 py-1 rounded flex-1 truncate">
                            {host}
                          </span>
                          <select data-help="assetproxy.overrideMode"
                            value={mode}
                            disabled={locked}
                            onChange={(e) => setAssetProxyDraft((d) => ({
                              ...d,
                              urlOverrides: { ...d.urlOverrides, [host]: e.target.value },
                            }))}
                            className="border rounded px-1 py-0.5 text-xs"
                          >
                            <option value="offline-only">Nur Cache</option>
                            <option value="online-first">Online-First</option>
                          </select>
                          <button data-help="assetproxy.overrideRemove"
                            type="button"
                            disabled={locked}
                            className="text-red-500 text-xs hover:underline disabled:opacity-50"
                            onClick={() => setAssetProxyDraft((d) => {
                              const next = { ...d.urlOverrides };
                              delete next[host];
                              return { ...d, urlOverrides: next };
                            })}
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      <AddUrlOverride
                        disabled={locked}
                        onAdd={(host, mode) => setAssetProxyDraft((d) => ({
                          ...d,
                          urlOverrides: { ...d.urlOverrides, [host]: mode },
                        }))}
                      />
                    </div>
                  </div>

                  {/* Lagekarte URL */}
                  <div>
                    <p className="text-gray-600 text-xs mb-1 font-medium">
                      URL für Button „Lagekarte":
                    </p>
                    <input data-help="assetproxy.lagekarteUrl"
                      type="text"
                      className="border rounded px-2 py-1 w-full text-xs font-mono"
                      disabled={locked}
                      value={assetProxyDraft.lagekartUrl || ""}
                      onChange={(e) => setAssetProxyDraft((d) => ({ ...d, lagekartUrl: e.target.value }))}
                      placeholder="/api/assetproxy/de/?target=https%3A%2F%2Fwww.lagekarte.info"
                    />
                  </div>

                  <div className="flex items-center gap-3">
                    {assetProxyMsg && <span className="text-green-700 text-xs">{assetProxyMsg}</span>}
                    {assetProxyErr && <span className="text-red-600 text-xs">{assetProxyErr}</span>}
                  </div>
                  <div className="text-xs text-gray-400">
                    Aktiver Modus: <strong>
                      {assetProxyConfig.mode === "offline-only" ? "Nur lokaler Cache" : "Online-First"}
                    </strong>
                  </div>

                </div>
              </AdminSection>
              <AdminSection helpId="postgis" id={sectionDomId("postgis")} description="Konfiguriert die Geodaten-Pipeline und bestimmt, welche Quellen und Einstellungen für den Karten- und Ortsdatenabruf verwendet werden." title={<>PostGIS (Geo-Pipeline)
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${
                    pgStatus.status === "CONNECTED" ? "bg-green-100 text-green-800" :
                    pgStatus.status === "FAILED" ? "bg-red-100 text-red-800" :
                    "bg-gray-100 text-gray-600"
                  }`}>{pgStatus.status}</span></>}>
                <SaveSlot id="pg-config" label="PostGIS-Konsoleneinstellungen" value={pgDraft} setValue={setPgDraft} baseKey={pgConfig} save={savePgConfig} />
                <SaveSlot id="pg-rows" label={`PostGIS-Tabelle ${pgSelectedTable}`} value={{ edit: pgTableEditMap, neu: pgTableNewRow }}
                  setValue={(v) => { setPgTableEditMap(v.edit || {}); setPgTableNewRow(v.neu || null); }}
                  baseKey={pgTableRows} enabled={!!pgSelectedTable} save={pgSaveChangedRows}
          reset={() => { setPgTableEditMap(Object.fromEntries(pgTableRows.map((row, idx) => [idx, { ...row }]))); setPgTableNewRow(null); }}
                  dirty={!!pgTableNewRow || pgTableRows.some((row, idx) => pgTableColumns.some((c) => String(pgTableEditMap[idx]?.[c.name] ?? "") !== String(row?.[c.name] ?? "")))} />
                <div className="mt-3 space-y-4 text-sm">
                  {pgMsg && <div className="text-green-700 bg-green-50 border border-green-200 rounded px-3 py-1">{pgMsg}</div>}
                  {pgErr && <div className="text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1">{pgErr}</div>}

                  {/* Connection Settings */}
                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Verbindung</legend>
                    <p>Gewählte Importregion: <strong>{({ "AT-1":"Burgenland","AT-2":"Kärnten","AT-3":"Niederösterreich","AT-4":"Oberösterreich","AT-5":"Salzburg","AT-6":"Steiermark","AT-7":"Tirol","AT-8":"Vorarlberg","AT-9":"Wien" })[pgConfig.region] || "Noch nicht festgelegt"}</strong> (Installer)</p>
                    <p>Geo-Ziel: <strong>{pgConfig.database || "einfo_geo"}</strong> · {pgConfig.host || "nicht eingerichtet"}:{pgConfig.port || "–"}</p>
                    <p className="text-xs text-gray-500">Verbindungsdaten werden ausschließlich durch den Installer verwaltet. Zugangsdaten werden hier weder angezeigt noch gespeichert.</p>
                    <label className="block">Geo-Schema der SQL-Konsole
                      <select data-help="postgis.schema" className="border rounded ml-2 px-2 py-1" value={pgDraft.schema || "public"}
                        onChange={e => setPgDraft(p => ({...p,schema:e.target.value}))} disabled={locked || savingPg}>
                        <option value="public">public</option><option value="einfo">einfo</option><option value="einfo_local">einfo_local</option>
                      </select>
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      <label className="block"><span className="text-xs text-gray-500">Statement Timeout (ms)</span>
                        <input data-help="postgis.statementTimeout" type="number" className="w-full border rounded px-2 py-1 text-sm" value={pgDraft.statementTimeoutMs || ""}
                          onChange={e => setPgDraft(p => ({ ...p, statementTimeoutMs: e.target.value }))} disabled={locked || savingPg} min="100" max="60000" />
                      </label>
                      <label className="block"><span className="text-xs text-gray-500">Max Rows</span>
                        <input data-help="postgis.maxRows" type="number" className="w-full border rounded px-2 py-1 text-sm" value={pgDraft.maxRows || ""}
                          onChange={e => setPgDraft(p => ({ ...p, maxRows: e.target.value }))} disabled={locked || savingPg} min="1" max="10000" />
                      </label>
                    </div>
                  </fieldset>

                  {/* Logging Toggles */}
                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Logging</legend>
                    <div className="flex flex-wrap gap-4">
                      <label className="inline-flex items-center gap-1.5">
                        <input data-help="postgis.logSql" type="checkbox" checked={!!pgDraft.logSql}
                          onChange={e => setPgDraft(p => ({ ...p, logSql: e.target.checked }))} disabled={locked || savingPg} />
                        <span>SQL loggen</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input data-help="postgis.logResponse" type="checkbox" checked={!!pgDraft.logResponse}
                          onChange={e => setPgDraft(p => ({ ...p, logResponse: e.target.checked }))} disabled={locked || savingPg} />
                        <span>Response loggen</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input data-help="postgis.logErrors" type="checkbox" checked={pgDraft.logErrors !== false}
                          onChange={e => setPgDraft(p => ({ ...p, logErrors: e.target.checked }))} disabled={locked || savingPg} />
                        <span>Auch Fehler loggen</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input data-help="postgis.persistLogs" type="checkbox" checked={pgDraft.persistLogs !== false}
                          onChange={e => setPgDraft(p => ({ ...p, persistLogs: e.target.checked }))} disabled={locked || savingPg} />
                        <span>Persistente Logs speichern</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input data-help="postgis.maskSensitive" type="checkbox" checked={pgDraft.maskSensitive !== false}
                          onChange={e => setPgDraft(p => ({ ...p, maskSensitive: e.target.checked }))} disabled={locked || savingPg} />
                        <span>Maskierung sensibler Daten</span>
                      </label>
                    </div>
                  </fieldset>

                  {/* Availability TTL Config */}
                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Availability (TTL / Retry)</legend>
                    <p className="text-xs text-gray-500">
                      Steuerung des Healthcheck-Cachings. Nach einem DB-Ausfall wird nach failTtlMs automatisch erneut gepr&uuml;ft.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="block"><span className="text-xs text-gray-500">OK TTL (ms)</span>
                        <input data-help="postgis.okTtl" type="number" className="w-full border rounded px-2 py-1 text-sm" min="1000" max="3600000"
                          value={pgDraft.availability?.okTtlMs ?? 300000}
                          onChange={e => setPgDraft(p => ({ ...p, availability: { ...p.availability, okTtlMs: Number(e.target.value) || 300000 } }))}
                          disabled={locked || savingPg} />
                      </label>
                      <label className="block"><span className="text-xs text-gray-500">Fail TTL (ms)</span>
                        <input data-help="postgis.failTtl" type="number" className="w-full border rounded px-2 py-1 text-sm" min="1000" max="300000"
                          value={pgDraft.availability?.failTtlMs ?? 15000}
                          onChange={e => setPgDraft(p => ({ ...p, availability: { ...p.availability, failTtlMs: Number(e.target.value) || 15000 } }))}
                          disabled={locked || savingPg} />
                      </label>
                      <label className="block"><span className="text-xs text-gray-500">Query Timeout (ms)</span>
                        <input data-help="postgis.queryTimeout" type="number" className="w-full border rounded px-2 py-1 text-sm" min="500" max="30000"
                          value={pgDraft.availability?.queryTimeoutMs ?? 2000}
                          onChange={e => setPgDraft(p => ({ ...p, availability: { ...p.availability, queryTimeoutMs: Number(e.target.value) || 2000 } }))}
                          disabled={locked || savingPg} />
                      </label>
                    </div>
                  </fieldset>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap gap-2">
                    <button data-help="postgis.test" type="button" disabled={locked || testingPg}
                      className="px-3 py-1.5 rounded-md bg-green-600 hover:bg-green-700 text-white text-sm disabled:opacity-60"
                      onClick={async () => {
                        setTestingPg(true); setPgErr(""); setPgMsg("");
                        try {
                          const res = await fetch("/api/admin/postgis/test", {
                            method: "POST", credentials: "include",
                            headers: { "Content-Type": "application/json" },
                          });
                          const data = await res.json();
                          setPgStatus({
                            status: data.ok ? "CONNECTED" : "FAILED",
                            durationMs: data.durationMs,
                            serverVersion: data.serverVersion,
                            testedAt: data.testedAt,
                            error: data.error,
                          });
                          if (data.ok) {
                            setPgMsg(`Verbunden (${data.durationMs}ms)${data.serverVersion ? " – PostgreSQL " + data.serverVersion : ""}`);
                            setTimeout(() => setPgMsg(""), 6000);
                          } else {
                            setPgErr(data.error || "Verbindung fehlgeschlagen");
                          }
                        } catch (ex) {
                          setPgStatus({ status: "FAILED", error: ex.message });
                          setPgErr(ex.message);
                        } finally { setTestingPg(false); }
                      }}>{testingPg ? "Teste…" : "Verbindung testen"}</button>
                    <button data-help="postgis.health" type="button" disabled={locked}
                      className="px-3 py-1.5 rounded-md bg-yellow-600 hover:bg-yellow-700 text-white text-sm disabled:opacity-60"
                      onClick={async () => {
                        setPgErr(""); setPgMsg("");
                        try {
                          const res = await fetch("/api/admin/postgis/healthcheck", {
                            method: "POST", credentials: "include",
                            headers: { "Content-Type": "application/json" },
                          });
                          const data = await res.json();
                          if (data.ok) {
                            setPgMsg(`Healthcheck OK (${data.durationMs}ms)`);
                            setPgStatus({ status: "CONNECTED", durationMs: data.durationMs, testedAt: data.checkedAt });
                          } else {
                            setPgErr(`Healthcheck fehlgeschlagen: ${data.error || "unbekannt"}`);
                            setPgStatus({ status: "FAILED", error: data.error, testedAt: data.checkedAt });
                          }
                          setTimeout(() => setPgMsg(""), 6000);
                        } catch (ex) { setPgErr(ex.message); }
                      }}>Healthcheck jetzt</button>
                    <button data-help="postgis.cacheReset" type="button" disabled={locked}
                      className="px-3 py-1.5 rounded-md bg-gray-500 hover:bg-gray-600 text-white text-sm disabled:opacity-60"
                      onClick={async () => {
                        setPgErr(""); setPgMsg("");
                        try {
                          const res = await fetch("/api/admin/postgis/availability-reset", {
                            method: "POST", credentials: "include",
                            headers: { "Content-Type": "application/json" },
                          });
                          const data = await res.json();
                          if (data.ok) {
                            setPgMsg("Availability Cache zurückgesetzt.");
                          } else {
                            setPgErr(data.error || "Reset fehlgeschlagen");
                          }
                          setTimeout(() => setPgMsg(""), 4000);
                        } catch (ex) { setPgErr(ex.message); }
                      }}>Availability Cache reset</button>
                  </div>

                  {/* Status Details */}
                  {pgStatus.status !== "UNKNOWN" && (
                    <div className={`rounded p-2 text-xs ${pgStatus.status === "CONNECTED" ? "bg-green-50 border border-green-200" : "bg-red-50 border border-red-200"}`}>
                      <div className="flex flex-wrap gap-3">
                        <span>Status: <strong>{pgStatus.status}</strong></span>
                        {pgStatus.durationMs != null && <span>Latenz: {pgStatus.durationMs}ms</span>}
                        {pgStatus.serverVersion && <span>Version: {pgStatus.serverVersion}</span>}
                        {pgStatus.testedAt && <span>Zeitpunkt: {new Date(pgStatus.testedAt).toLocaleString("de-DE")}</span>}
                      </div>
                      {pgStatus.error && <div className="mt-1 text-red-700">{pgStatus.error}</div>}
                    </div>
                  )}

                  {/* Test-SQL */}
                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Test-SQL ausfuehren (nur SELECT)</legend>
                    <textarea data-help="postgis.sql" className="w-full border rounded px-2 py-1 text-sm font-mono" rows={3} value={pgSql}
                      onChange={e => setPgSql(e.target.value)} disabled={locked || runningPgQuery}
                      placeholder="SELECT * FROM spatial_ref_sys LIMIT 5" />
                    <button data-help="postgis.sqlRun" type="button" disabled={locked || runningPgQuery || !pgSql.trim()}
                      className="px-3 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-sm disabled:opacity-60"
                      onClick={async () => {
                        setRunningPgQuery(true); setPgQueryResult(null); setPgErr("");
                        try {
                          const res = await fetch("/api/admin/postgis/query", {
                            method: "POST", credentials: "include",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ sql: pgSql }),
                          });
                          const data = await res.json();
                          if (!res.ok || !data.ok) throw new Error(data.error || "Query fehlgeschlagen");
                          setPgQueryResult(data);
                        } catch (ex) { setPgErr(ex.message); } finally { setRunningPgQuery(false); }
                      }}>{runningPgQuery ? "Laeuft…" : "Run"}</button>
                    {pgQueryResult && (
                      <div className="mt-2">
                        <div className="text-xs text-gray-500 mb-1">
                          {pgQueryResult.rowCount} Zeile(n) in {pgQueryResult.durationMs}ms
                        </div>
                        <div className="overflow-auto max-h-80 border rounded">
                          <table className="min-w-full text-xs font-mono">
                            <thead className="bg-gray-100 sticky top-0">
                              <tr>
                                {(pgQueryResult.columns || []).map((col, i) => (
                                  <th key={i} className="px-2 py-1 text-left border-b font-semibold">{col}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {(pgQueryResult.rows || []).map((row, ri) => (
                                <tr key={ri} className={ri % 2 ? "bg-gray-50" : ""}>
                                  {(pgQueryResult.columns || []).map((col, ci) => (
                                    <td key={ci} className="px-2 py-0.5 border-b whitespace-nowrap max-w-xs truncate">
                                      {row[col] == null ? <span className="text-gray-400 italic">NULL</span> : String(row[col])}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </fieldset>

                  {/* Logs */}
                  <fieldset className="border rounded p-3 space-y-2">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Letzte Logs</legend>
                    <div className="flex items-center gap-3">
                      <button data-help="postgis.logsLoad" type="button"
                        className="px-2 py-1 rounded text-xs bg-gray-100 hover:bg-gray-200"
                        onClick={async () => {
                          setPgLogsOpen(true);
                          try {
                            const res = await fetch("/api/admin/postgis/logs?limit=200", { credentials: "include", cache: "no-store" });
                            const data = await res.json();
                            if (data.ok) setPgLogs(data.logs || []);
                          } catch {}
                        }}>Logs laden</button>
                      <label className="inline-flex items-center gap-1 text-xs">
                        <input data-help="postgis.logsLive" type="checkbox" checked={pgLogsLive}
                          onChange={e => setPgLogsLive(e.target.checked)} />
                        Live-Refresh (3s)
                      </label>
                      {pgLogs.length > 0 && (
                        <button data-help="postgis.logsCopyAll" type="button" className="px-2 py-1 rounded text-xs bg-gray-100 hover:bg-gray-200"
                          onClick={() => {
                            const text = pgLogs.map(l => JSON.stringify(l)).join("\n");
                            navigator.clipboard.writeText(text).catch(() => {});
                          }}>Copy All</button>
                      )}
                    </div>
                    {pgLogsOpen && (
                      <div className="overflow-auto max-h-64 border rounded bg-gray-50 p-2 font-mono text-xs space-y-1">
                        {pgLogs.length === 0 && <div className="text-gray-400">Keine Logs vorhanden.</div>}
                        {pgLogs.slice().reverse().map((entry, i) => (
                          <div key={i} className={`p-1.5 rounded ${entry.success ? "bg-white" : "bg-red-50"} border border-gray-200 flex flex-col gap-0.5`}>
                            <div className="flex flex-wrap gap-2 items-center">
                              <span className={`font-semibold ${entry.success ? "text-green-700" : "text-red-700"}`}>{entry.success ? "OK" : "ERR"}</span>
                              <span className="text-gray-400">{entry.timestamp}</span>
                              <span className="text-gray-500">[{entry.action || entry.kind || "?"}]</span>
                              {entry.durationMs != null && <span>{entry.durationMs}ms</span>}
                              {entry.rowCount != null && <span>{entry.rowCount} rows</span>}
                              <span className="text-gray-400">{entry.user || entry.source || ""}</span>
                              <button data-help="postgis.logCopy" type="button" className="ml-auto text-gray-400 hover:text-gray-700 text-xs"
                                onClick={() => navigator.clipboard.writeText(JSON.stringify(entry, null, 2)).catch(() => {})}>Copy</button>
                            </div>
                            {entry.sql && <div className="text-gray-600 truncate">SQL: {entry.sql}</div>}
                            {entry.params && Array.isArray(entry.params) && entry.params.length > 0 && (
                              <details className="text-gray-500">
                                <summary data-help="postgis.logParams" className="cursor-pointer text-xs hover:text-gray-700">Params ({entry.params.length})</summary>
                                <pre className="mt-0.5 p-1 bg-gray-100 rounded text-xs overflow-auto max-h-32 whitespace-pre-wrap break-all">{JSON.stringify(entry.params, null, 2)}</pre>
                              </details>
                            )}
                            {entry.error && <div className="text-red-600 truncate">Fehler: {entry.error}</div>}
                            {(entry.responsePreview || entry.sampleRows) && (
                              <details className="text-gray-500">
                                <summary data-help="postgis.logResponseDetail" className="cursor-pointer text-xs hover:text-gray-700">Response{entry.truncated ? " (gekuerzt)" : ""}</summary>
                                <pre className="mt-0.5 p-1 bg-gray-100 rounded text-xs overflow-auto max-h-40 whitespace-pre-wrap break-all">{JSON.stringify(entry.responsePreview || entry.sampleRows, null, 2)}</pre>
                              </details>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </fieldset>

                  {/* Tabellen-Verwaltung (CRUD) */}
                  <fieldset className="border rounded p-3 space-y-3">
                    <legend className="text-xs font-semibold text-gray-500 px-1">Tabellen-Verwaltung (CRUD)</legend>

                    {/* Table selector */}
                    <div className="flex flex-wrap gap-2 items-center">
                      <select data-help="postgis.table"
                        className="border rounded px-2 py-1 text-sm"
                        value={pgSelectedTable}
                        onChange={async (e) => {
                          const t = e.target.value;
                          setPgSelectedTable(t);
                          if (t) await pgLoadTableData(t);
                          else { setPgTableRows([]); setPgTableColumns([]); setPgTableEditMap({}); setPgTableNewRow(null); }
                        }}
                      >
                        <option value="">-- Tabelle wählen --</option>
                        {pgTableList.map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </select>
                      <button data-help="postgis.tablesLoad"
                        type="button"
                        className="px-2 py-1 rounded text-xs bg-gray-100 hover:bg-gray-200 border"
                        onClick={pgLoadTablesForCrud}
                      >
                        Tabellen laden
                      </button>
                      {pgSelectedTable && (
                        <button data-help="postgis.tableReload"
                          type="button"
                          className="px-2 py-1 rounded text-xs bg-gray-100 hover:bg-gray-200 border"
                          onClick={() => pgLoadTableData(pgSelectedTable)}
                        >
                          Neu laden
                        </button>
                      )}
                    </div>

                    {pgTableErr && <div className="text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1 text-xs">{pgTableErr}</div>}
                    {pgTableMsg && <div className="text-green-700 bg-green-50 border border-green-200 rounded px-3 py-1 text-xs">{pgTableMsg}</div>}
                    {pgTableLoading && <div className="text-gray-500 text-xs">Lade Tabellendaten…</div>}

                    {pgSelectedTable && !pgTableLoading && pgTableColumns.length > 0 && (
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-xs border-collapse">
                          <thead>
                            <tr className="bg-gray-100">
                              {pgTableColumns.map((col) => (
                                <th key={col.name} className="px-2 py-1 text-left border font-semibold whitespace-nowrap text-gray-700">
                                  {col.name}
                                  {col.isPrimaryKey && (
                                    <span className="ml-1 text-yellow-600 text-xs" title="Primary Key">PK</span>
                                  )}
                                  <span className="ml-1 text-gray-400 font-normal text-xs">{col.udtName || col.dataType}</span>
                                </th>
                              ))}
                              <th className="px-2 py-1 border bg-gray-100 whitespace-nowrap">Aktionen</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pgTableRows.map((row, rowIdx) => {
                              const draft = pgTableEditMap[rowIdx] || {};
                              const isSaving = pgTableSavingIdx === rowIdx;
                              const isDeleting = pgTableDeletingIdx === rowIdx;
                              return (
                                <tr key={rowIdx} className={rowIdx % 2 === 0 ? "bg-white" : "bg-gray-50"}>
                                  {pgTableColumns.map((col) => (
                                    <td key={col.name} className="px-1 py-0.5 border">
                                      <input data-help="postgis.cell"
                                        type="text"
                                        className="border rounded px-1 py-0.5 text-xs w-full min-w-[60px] max-w-[180px]"
                                        value={draft[col.name] != null ? String(draft[col.name]) : ""}
                                        disabled={isSaving || isDeleting}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setPgTableEditMap((prev) => ({
                                            ...prev,
                                            [rowIdx]: { ...prev[rowIdx], [col.name]: val },
                                          }));
                                        }}
                                      />
                                    </td>
                                  ))}
                                  <td className="px-1 py-0.5 border whitespace-nowrap">
                                    <button data-help="postgis.rowDelete"
                                      type="button"
                                      disabled={isSaving || isDeleting}
                                      className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-700 text-white text-xs disabled:opacity-50"
                                      onClick={() => pgDeleteRow(rowIdx)}
                                    >
                                      {isDeleting ? "…" : "Löschen"}
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}

                            {/* New row for inserting */}
                            {pgTableNewRow && (
                              <tr className="bg-yellow-50">
                                {pgTableColumns.map((col) => (
                                  <td key={col.name} className="px-1 py-0.5 border">
                                    <input data-help="postgis.newCell"
                                      type="text"
                                      className="border rounded px-1 py-0.5 text-xs w-full min-w-[60px] max-w-[180px] bg-yellow-50"
                                      value={pgTableNewRow[col.name] ?? ""}
                                      placeholder={col.isPrimaryKey ? `${col.name} (PK)` : col.name}
                                      disabled={pgTableSavingNew}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setPgTableNewRow((prev) => ({ ...prev, [col.name]: val }));
                                      }}
                                    />
                                  </td>
                                ))}
                                <td className="px-1 py-0.5 border whitespace-nowrap">
                                  <button data-help="postgis.newCancel"
                                    type="button"
                                    className="px-2 py-0.5 rounded bg-gray-400 hover:bg-gray-500 text-white text-xs"
                                    onClick={() => setPgTableNewRow(null)}
                                  >
                                    ✕
                                  </button>
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>

                        {!pgTableNewRow && (
                          <button data-help="postgis.newRow"
                            type="button"
                            className="mt-2 px-3 py-1 rounded bg-green-50 hover:bg-green-100 text-green-800 text-xs border border-green-300"
                            onClick={() => {
                              const newRow = {};
                              pgTableColumns.forEach((col) => { newRow[col.name] = ""; });
                              setPgTableNewRow(newRow);
                            }}
                          >
                            + Neuen Eintrag anlegen
                          </button>
                        )}
                        <div className="text-xs text-gray-400 mt-1">{pgTableRows.length} Zeile(n)</div>
                      </div>
                    )}
                  </fieldset>
                </div>
              </AdminSection>
              {/* Wetter: Gebiet für GeoSphere-Daten (eigene Komponente) */}
              <div id={sectionDomId("lagekartestart")} className="scroll-mt-20"><LagekarteStartAdminPanel locked={locked} /></div>{/* Lagekarte: Startansicht */}
              <div id={sectionDomId("weatherarea")} className="scroll-mt-20"><WeatherAdminPanel locked={locked} /></div>
              <div id={sectionDomId("weathersettings")} className="scroll-mt-20"><WeatherSettingsAdminPanel locked={locked} /></div>
              <div id={sectionDomId("pegelsource")} className="scroll-mt-20"><PegelSourceAdminPanel locked={locked} /></div>
              <div id={sectionDomId("pegelsettings")} className="scroll-mt-20"><PegelSettingsAdminPanel locked={locked} /></div>{/* Pegel */}
              <AdminSection helpId="dji" id={sectionDomId("dji")} description="Hinterlegt die externe DJI-Live-Verbindung für die Anzeige des zugehörigen Streams in EINFO." title="DJI Live (extern)">
                <div className="mt-3 space-y-3">
                  <p className="text-sm text-gray-500">
                    Admin UI und Viewer werden aus externem Stack unter <code>/dji-live/</code> geladen.
                    EINFO hostet keine DJI-Logik und verwaltet keine DJI-Secrets.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button data-help="dji.toggle"
                      type="button"
                      className="px-3 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-sm"
                      onClick={() => {
                        setShowDjiIframe((v) => {
                          if (!v) setDjiIframeLoading(true);
                          return !v;
                        });
                      }}
                    >
                      {showDjiIframe ? "DJI Viewer ausblenden" : "DJI Viewer anzeigen (eingebettet)"}
                    </button>
                    <button data-help="dji.openTab"
                      type="button"
                      className="px-3 py-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm border border-gray-300"
                      onClick={() => window.open(DJI_VIEWER_PATH, "_blank", "noopener,noreferrer")}
                    >
                      DJI Viewer im neuen Tab öffnen
                    </button>
                    <button data-help="dji.open"
                      type="button"
                      className="px-3 py-1 rounded bg-gray-100 hover:bg-gray-200 text-gray-800 text-sm border border-gray-300"
                      onClick={() => window.open(DJI_VIEWER_PATH, "_blank", "noopener,noreferrer")}
                    >
                      DJI Viewer öffnen
                    </button>
                  </div>
                  {showDjiIframe && (
                    <div className="relative border rounded overflow-hidden">
                      {djiIframeLoading && (
                        <div className="absolute inset-0 flex items-center justify-center bg-white bg-opacity-80 z-10 text-sm text-gray-500">
                          Lade DJI Viewer…
                        </div>
                      )}
                      <iframe
                        src={DJI_VIEWER_PATH}
                        title="DJI Viewer"
                        width="100%"
                        height={djiIframeHeight}
                        style={{ border: 0, display: "block" }}
                        onLoad={() => setDjiIframeLoading(false)}
                        onError={() => setDjiIframeLoading(false)}
                      />
                      <p className="text-xs text-gray-400 p-1">
                        Falls leer: DJI Live Stack nicht erreichbar oder Reverse Proxy fehlt.{" "}
                        <button data-help="dji.openTab"
                          type="button"
                          className="underline text-blue-600"
                          onClick={() => window.open(DJI_VIEWER_PATH, "_blank", "noopener,noreferrer")}
                        >
                          Im neuen Tab öffnen
                        </button>
                      </p>
                    </div>
                  )}
                </div>
              </AdminSection>
            </>
          )}

          {area === "darstellung" && (
            <>
              <AdminSection helpId="theme" id={sectionDomId("theme")} description="Legt Farben und Wasserzeichen fest, die EINFO auf den zugehörigen Ansichten verwendet." title="UI Theme (Farben & Wasserzeichen)">
                <SaveSlot id="theme" label="UI Theme" value={themeDraft ?? undefined} enabled={!!themeDraft} baseKey={themeDraft ? "geladen" : "laden"}
                  setValue={(v) => { setThemeDraft(v); applyUiTheme(v); }} save={saveTheme} />
                <div className="mt-3 space-y-4">
                  {themeMsg && <div className="text-sm text-green-700 bg-green-50 px-3 py-1.5 rounded">{themeMsg}</div>}
                  {themeDraft && (
                    <>
                      {/* Farben */}
                      <fieldset className="border rounded p-3 space-y-2">
                        <legend className="font-medium text-sm px-1">Farben</legend>
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                          {Object.entries(themeDraft.colors || {}).map(([key, val]) => (
                            <label key={key} className="flex flex-col gap-1 text-xs">
                              <span className="font-medium text-slate-600">{key.replace(/_/g, " ")}</span>
                              <div className="flex items-center gap-2">
                                <input data-help="theme.colorPick"
                                  type="color"
                                  value={val.startsWith("#") ? val : "#000000"}
                                  disabled={locked}
                                  onChange={(e) => setThemeDraft((prev) => ({ ...prev, colors: { ...prev.colors, [key]: e.target.value } }))}
                                  className="w-8 h-8 rounded cursor-pointer border"
                                />
                                <input data-help="theme.colorText"
                                  type="text"
                                  value={val}
                                  disabled={locked}
                                  onChange={(e) => setThemeDraft((prev) => ({ ...prev, colors: { ...prev.colors, [key]: e.target.value } }))}
                                  className="flex-1 text-xs border rounded px-2 py-1"
                                />
                              </div>
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      {/* Wasserzeichen */}
                      <fieldset className="border rounded p-3 space-y-3">
                        <legend className="font-medium text-sm px-1">Wasserzeichen</legend>
                        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Bild-Pfad</span>
                            <input data-help="theme.wmImage"
                              type="text"
                              value={themeDraft.watermark?.image || ""}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, image: e.target.value } }))}
                              className="border rounded px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Deckkraft (0–1): {themeDraft.watermark?.opacity ?? 0.18}</span>
                            <input data-help="theme.wmOpacity"
                              type="range"
                              min="0" max="1" step="0.01"
                              value={themeDraft.watermark?.opacity ?? 0.18}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, opacity: parseFloat(e.target.value) } }))}
                              className="w-full"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Groesse (vw)</span>
                            <input data-help="theme.wmSize"
                              type="number" min="10" max="200"
                              value={themeDraft.watermark?.sizeVw ?? 90}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, sizeVw: Number(e.target.value) } }))}
                              className="border rounded px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Max. Groesse (px)</span>
                            <input data-help="theme.wmMax"
                              type="number" min="100" max="2000"
                              value={themeDraft.watermark?.maxPx ?? 900}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, maxPx: Number(e.target.value) } }))}
                              className="border rounded px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Position X (0–100%)</span>
                            <input data-help="theme.wmPosX"
                              type="number" min="0" max="100"
                              value={themeDraft.watermark?.posX ?? 50}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, posX: Number(e.target.value) } }))}
                              className="border rounded px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-xs">
                            <span className="font-medium text-slate-600">Position Y (0–100%)</span>
                            <input data-help="theme.wmPosY"
                              type="number" min="0" max="100"
                              value={themeDraft.watermark?.posY ?? 50}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, posY: Number(e.target.value) } }))}
                              className="border rounded px-2 py-1 text-xs"
                            />
                          </label>
                          <label className="flex items-center gap-2 text-xs">
                            <input data-help="theme.wmGray"
                              type="checkbox"
                              checked={themeDraft.watermark?.grayscale ?? true}
                              disabled={locked}
                              onChange={(e) => setThemeDraft((prev) => ({ ...prev, watermark: { ...prev.watermark, grayscale: e.target.checked } }))}
                            />
                            <span className="font-medium text-slate-600">Graustufen</span>
                          </label>
                        </div>
                      </fieldset>

                      {/* Buttons */}
                      <div className="flex gap-2">
                        <button data-help="theme.defaults"
                          type="button"
                          disabled={locked || savingTheme}
                          className="px-3 py-1.5 rounded-md bg-gray-200 hover:bg-gray-300 text-sm disabled:opacity-60"
                          onClick={() => { setThemeDraft(JSON.parse(JSON.stringify(DEFAULT_THEME))); setThemeMsg("Standardwerte eingesetzt – mit „Speichern“ übernehmen."); }}
                        >
                          Auf Standard setzen
                        </button>
                        <button data-help="theme.preview"
                          type="button"
                          disabled={locked}
                          className="px-3 py-1.5 rounded-md bg-gray-100 hover:bg-gray-200 text-sm disabled:opacity-60"
                          onClick={() => { applyUiTheme(themeDraft); setThemeMsg("Vorschau angewendet (nicht gespeichert)."); setTimeout(() => setThemeMsg(""), 3000); }}
                        >
                          Vorschau
                        </button>
                      </div>
                    </>
                  )}
                  {!themeDraft && !loading && <div className="text-sm text-gray-500">Theme konnte nicht geladen werden.</div>}
                </div>
              </AdminSection>
              <div id={sectionDomId("workplaces")} className="scroll-mt-20"><WorkplaceAdminPanel locked={locked}/></div>
            </>
          )}

          {area === "wartung" && (
            <>
              <div id={sectionDomId("backup")} className="scroll-mt-20"><BackupPanel locked={locked} /></div>
              <AdminSection helpId="maintenance" id={sectionDomId("maintenance")} description="Bündelt Wartungsaktionen und Initialsetup für den Wechsel des operativen Arbeitsbereichs und die Vorbereitung eines weiteren Einsatzes." title="Wartung (Admin)">
                <div className="mt-3 grid gap-2 max-w-xl">
                  <div className="flex items-center gap-2">
                    <button data-help="maintenance.initialsetup"
                      type="button"
                      className="border rounded px-3 py-1"
                      disabled={locked || loading}
                      onClick={async () => {
                        setErr(""); setMsg(""); setLoading(true);
                        try {
                          const context=await loadMaintenanceScope();
                          const confirmed=window.confirm(context?.operationalScope?
                            "Initialsetup ausführen?\n\nArbeitsbereich "+context.scenarioId+" wird vollständig archiviert und zurückgesetzt. Konfigurationen bleiben erhalten. Fortfahren?":
                            "Initialsetup ausführen?\n\nAktuelle Einsatzdaten werden archiviert und zurückgesetzt. Fortfahren?");
                          if(!confirmed)return;
                          const r=await post("/admin/initialsetup",undefined,{...operationalHeaders(context),
                            ...(context?.operationalScope?{"X-EINFO-Lifecycle-Request":newLifecycleRequestId()}: {})});
                          setMsg(r?.message||"Initialsetup erfolgreich.");
                        } catch (ex) {
                          setErr(ex.message || "Initialsetup fehlgeschlagen");
                        } finally {
                          setLoading(false);
                        }
                      }}
                      title="Archiviert den Arbeitsbereich und erstellt einen leeren Normalbetrieb."
                    >
                      Initialsetup
                    </button>
                    <AdminPanelHelp helpId="initialsetup" title="Initialsetup" />

                    <button data-help="maintenance.archive"
                      type="button"
                      className="border rounded px-3 py-1"
                      disabled={locked || loading}
                      onClick={async () => {
                        setErr(""); setMsg(""); setLoading(true);
                        try {
                          const context=pendingArchive.current?.context??await loadMaintenanceScope();
                          // Archiv-Paket enthält einfo_config; Config-Sicherungen sind bei aktivem Stab gesperrt.
                          if(context?.active)throw Error("Archivieren ist nur nach Stabsende möglich (einfo_config wird während der Stabsarbeit nicht gesichert).");
                          if(context?.operationalScope&&!pendingArchive.current)
                            pendingArchive.current={context,requestId:newLifecycleRequestId()};
                          // 1) Prüfsummengesichertes Core-Archiv (Beleg für Initialsetup/Rücksicherungsprüfung) – bleibt am Server.
                          await post("/admin/archive",undefined,{...operationalHeaders(context),
                            ...(pendingArchive.current?{"X-EINFO-Archive-Request":pendingArchive.current.requestId}:{})});
                          pendingArchive.current=null;
                          // 2) Archiv-Paket: einfo_core + einfo_config (rücksicherbar), ETB, Geschäftsbuch Übersicht
                          //    und Meldungshistorie je CSV + Excel; Name "<Einsatztitel>_<Datum>.zip".
                          setMsg("Archiv wird erstellt (Datenbanksicherungen Core und Config laufen) …");
                          const res=await fetch("/api/admin/backup/archive-package",{method:"POST",credentials:"include",headers:operationalHeaders(context)});
                          const pkg=await res.json().catch(()=>({}));
                          if(!res.ok||!pkg?.id)throw Object.assign(Error(pkg?.error||"Archiv-Paket fehlgeschlagen"),{status:res.status});
                          setMsg(`Archiv erstellt: ${pkg.name}`);

                          // ⬇️ Automatischer Download
                          const a = document.createElement("a");
                          a.href = `/api/admin/backup/archive-package/${encodeURIComponent(pkg.id)}/download`;
                          a.download = pkg.name;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                        } catch (ex) {
                          // A lost or uncertain response may represent a committed
                          // archive. Retry with the original request and scope.
                          if(ex.status>=400&&ex.status<500)pendingArchive.current=null;
                          setErr(ex.message || "Archiv-Erstellung fehlgeschlagen");
                        } finally {
                          setLoading(false);
                        }
                      }}
                      title="Erstellt ein ZIP „Einsatztitel_Datum“ mit rücksicherbaren Dumps von einfo_core und einfo_config sowie ETB und Geschäftsbuch (Übersicht, Meldungshistorie) als CSV und Excel. Nur nach Stabsende."
                    >
                      Archive
                    </button>
                    <AdminPanelHelp helpId="archive" title="Archivierung" />

                    <button data-help="maintenance.logs"
                      type="button"
                      className="border rounded px-3 py-1"
                      disabled={locked || loading}
                      onClick={async () => {
                        setErr(""); setMsg(""); setLoading(true);
                        try {
                          const res = await fetch("/api/user/admin/logs/download", { credentials: "include" });
                          if (!res.ok) {
                            const text = await res.text();
                            let message = "Log-Download fehlgeschlagen";
                            try {
                              const data = JSON.parse(text);
                              message = data?.error || message;
                            } catch {
                              if (text) message = text;
                            }
                            throw new Error(message);
                          }
                          const blob = await res.blob();
                          const filename = getDownloadFilename(res.headers.get("Content-Disposition"), "logs.zip");
                          const url = window.URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = filename;
                          document.body.appendChild(a);
                          a.click();
                          a.remove();
                          window.URL.revokeObjectURL(url);
                          setMsg("Logfiles heruntergeladen.");
                        } catch (ex) {
                          setErr(ex.message || "Log-Download fehlgeschlagen");
                        } finally {
                          setLoading(false);
                        }
                      }}
                      title="Lädt alle Logfiles als ZIP herunter."
                    >
                      Logfiles herunterladen
                    </button>
                  </div>
                  <div className="text-xs text-gray-500">
                    Hinweis: Nur <b>Admin</b>. Initialsetup überschreibt bestehende Dateien im Datenverzeichnis.
                  </div>
                </div>
              </AdminSection>
              <AdminSection helpId="reset" id={sectionDomId("reset")} description="Setzt den aktuellen Stand des Einsatzboards nach Bestätigung zurück, damit das Board wieder mit seinem Ausgangsbestand arbeitet." title="Einsatzboard zurücksetzen">
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <button data-help="reset.board"
                    type="button"
                    onClick={onResetBoard}
                    className="px-3 py-1.5 rounded-md bg-gray-700 hover:bg-gray-800 text-white disabled:opacity-60"
                    disabled={resettingBoard || locked}
                  >
                    {resettingBoard ? "Reset läuft…" : "Board zurücksetzen"}
                  </button>
                  <span className="text-xs text-gray-500">Löscht alle Einsatzdaten des Boards endgültig aus der Datenbank – Zustand wie nach einer Neuinstallation (mit Rückfrage). Einsatztagebuch und Geschäftsbuch bleiben. Sofortige Aktion – nicht über „Speichern“.</span>
                </div>
              </AdminSection>
            </>
          )}

              </AdminBusyGuard>
            </div>
          </main>
        </div>
      </AdminHelpLayer>
    </AdminSaveProvider>
  );
}
