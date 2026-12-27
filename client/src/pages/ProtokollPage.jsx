import { attachOperationalScope, operationalHeaders, withOperationalRevision, sameOperationalScope } from "../utils/operationalScope.js";
import EtbTransferButton from "../components/EtbTransferButton.jsx";
import { protocolEtbPrefill } from "../utils/etbPrefill.js";
// client/src/pages/ProtokollPage.jsx
import { useEffect, useMemo, useRef, useState } from "react";
import { initRolePolicy, canEditApp, hasRole } from "../auth/roleUtils";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import useOnlineRoles from "../hooks/useOnlineRoles.js";
import useSimulationStatus from "../hooks/useSimulationStatus.js";
import SimulationActiveIcon from "../components/SimulationActiveIcon.jsx";
import ThesaurusTextarea from "../components/ThesaurusTextarea.jsx";
import ScanReferencePanel from "../components/scan/ScanReferencePanel.jsx";
import { getScanItem, completeScan, retryScanAi } from "../utils/scanApi.js";
import { appendScanInformation, newScanInformation, sameScanValue, applyScanCheckboxes, scanCheckboxSummary, editScanInformation, canEditScannedField, scanSuggestionKeys } from "../utils/scanSuggestions.js";
import { printPdf } from "../utils/pdfPrint.js";

// Meldezettel-Scan: Feldschlüssel des Scans ↔ Formularfeld (für KI-Vorschläge)
function scanFieldValue(form, key) {
  const m = /^m(\d)\.(massnahme|verantwortlich)$/.exec(key);
  if (m) return form.massnahmen?.[Number(m[1])]?.[m[2]] ?? "";
  if (key === "anvon") return form.anvon?.name ?? "";
  if (key === "kanal") return form.uebermittlungsart?.kanalNr ?? "";
  return form[key] ?? "";
}
function withScanField(form, key, text) {
  const next = structuredClone(form);
  const m = /^m(\d)\.(massnahme|verantwortlich)$/.exec(key);
  if (m) {
    const i = Number(m[1]);
    next.massnahmen = Array.isArray(next.massnahmen) ? next.massnahmen : [];
    next.massnahmen[i] = { ...(next.massnahmen[i] || { massnahme: "", verantwortlich: "", done: false }), [m[2]]: text };
  } else if (key === "anvon") next.anvon = { ...(next.anvon || {}), name: text };
  else if (key === "kanal") next.uebermittlungsart = { ...(next.uebermittlungsart || {}), kanalNr: text };
  else if (key === "datum") next.datum = normDate(text);
  else if (key === "zeit") next.zeit = normTime(text);
  else next[key] = text;
  return next;
}
const SCAN_FORM_FIELDS = new Set(["datum", "zeit", "anvon", "kanal", "information", "rueckmeldung1", "ergehtAnText",
  ...[0, 1, 2, 3, 4].flatMap((i) => [`m${i}.massnahme`, `m${i}.verantwortlich`])]);
import {
  getLastChangeInfo,
  resolveSeenStorageKey,
  updateSeenEntry,
} from "../utils/protokollSeen.js";
import { requiresOtherRecipientConfirmation, directCommunicationText, discardedText } from "../utils/protocolRecipients.js";
import { meldestellePrintMode, msMayCompleteChannel } from "../utils/protocolPrintAccess.js";

const ERGEHT_OPTIONS = ["EL", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6"];

const CONFIRM_ROLE_INFO = {
  LTSTB: { label: "LtStb", description: "Leiter Stab" },
  LTSTBSTV: { label: "LtStbStv", description: "Stellv. Leiter Stab" },
  S3: { label: "S3", description: null },
};
const CONFIRM_ROLES = Object.keys(CONFIRM_ROLE_INFO);
const ROLE_LABELS = Object.fromEntries(Object.entries(CONFIRM_ROLE_INFO).map(([key, value]) => [key, value.label]));
const DEFAULT_CONFIRM_ROLE_TEXT = (() => {
  const info = CONFIRM_ROLE_INFO.LTSTB;
  if (!info) return "LtStb (Leiter Stab)";
  return info.description ? `${info.label} (${info.description})` : info.label;
})();

const defaultConfirmation = () => ({
  confirmed: false,
  by: null,
  byRole: null,
  at: null,
});



const LS_KEYS = {
  anvon: "prot_sugg_anvon",
  kanal: "prot_sugg_kanalNr",
  verantwortlich: "prot_sugg_ver",
};

const TASK_PREFILL_STORAGE_KEY = "prot_prefill_from_task";
const TASK_PREFILL_SOURCE = "task-card";
const PROTOCOL_TASK_OVERRIDE_HEADER = "X-Protocol-Task-Override";

const TASK_PREFILL_QUERY_PARAM = "prefillToken";

function readTaskPrefillToken() {
  if (typeof window === "undefined") return null;
  try {
    const hash = window.location.hash || "";
    const queryIndex = hash.indexOf("?");
    if (queryIndex === -1) return null;
    const params = new URLSearchParams(hash.slice(queryIndex + 1));
    const token = params.get(TASK_PREFILL_QUERY_PARAM) || params.get("prefill");
    if (!token) return null;
    const trimmed = token.trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}





function resolveUserRoleLabel(user) {
  if (!user) return "";
  const collect = [];
  const pushValue = (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed) collect.push(trimmed);
    }
  };
  const role = user.role;
  if (role && typeof role === "object") {
    pushValue(role.displayName);
    pushValue(role.label);
    pushValue(role.name);
    pushValue(role.id);
  } else {
    pushValue(role);
  }
  if (Array.isArray(user.roles)) {
    for (const entry of user.roles) {
      if (entry && typeof entry === "object") {
        pushValue(entry.displayName);
        pushValue(entry.label);
        pushValue(entry.name);
        pushValue(entry.id);
      } else {
        pushValue(entry);
      }
    }
  }
  if (!collect.length) return "";
  return collect[0];
}




// 2) Maßnahme → Aufgabe anlegen (mit Herkunft & optional Ziel-Rolle)
function normRoleId(s) {
  const v = String(s || "").trim();
  if (!v) return null;
  const m = v.match(/\b(S[1-6]|EL|LTSTB)\b/i);
  if (m) return m[1].toUpperCase();
  return v.replace(/\s+/g, "").toUpperCase();
}

function uniqLimit(arr, limit = 12) {
  const seen = new Set();
  const out = [];
  for (const v of arr) {
    const s = String(v || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

// ---- Fehlertoleranz ---------------------------------------------------------
function normDate(input) {
  let s = String(input || "").trim();
  if (!s) return s;
  const m1 = s.match(/^(\d{1,2})[.\-\/](\d{1,2})[.\-\/](\d{2,4})$/);
  if (m1) {
    const d = m1[1].padStart(2, "0");
    const mo = m1[2].padStart(2, "0");
    const y = m1[3].length === 2 ? "20" + m1[3] : m1[3];
    return `${y}-${mo}-${d}`;
  }
  const m2 = s.match(/^(\d{1,2})(\d{1,2})(\d{2,4})$/);
  if (m2) {
    const d = m2[1].padStart(2, "0");
    const mo = m2[2].padStart(2, "0");
    const y = m2[3].length === 2 ? "20" + m2[3] : m2[3].padStart(4, "20");
    return `${y}-${mo}-${d}`;
  }
  return s;
}
function normTime(input) {
  let s = String(input || "").trim();
  if (!s) return s;
  const m1 = s.match(/^(\d{1,2})(\d{2})$/);
  if (m1) return `${m1[1].padStart(2, "0")}:${m1[2]}`;
  const m2 = s.match(/^(\d{1,2})[:.](\d{1,2})$/);
  if (m2) return `${m2[1].padStart(2, "0")}:${m2[2].padStart(2, "0")}`;
  return s;
}

function normalizeProtocolNr(value) {
  if (value == null) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  if (/^\d+$/.test(raw)) {
    const normalized = String(Number(raw));
    return normalized === "0" ? "" : normalized;
  }
  return raw;
}

// ---- S2 auto-fill helpers for incoming Lage entries -------------------------
const normalize = (s) => String(s ?? "").trim();
// Idempotenz-Schlüssel für POST /api/protocol. crypto.randomUUID gibt es nur im
// sicheren Kontext (HTTPS/localhost) – im LAN per HTTP daher Fallback.
const newClientRequestId = () => {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {}
  return `cr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
};
const isIncomingLage = (f) => {
  const typ = normalize(f?.infoTyp).toLowerCase();
  return (typ === "lage" || typ === "lagemeldung") && f?.uebermittlungsart?.richtung === "ein";
};
const isFreeRow = (m) => normalize(m?.massnahme) === "" && normalize(m?.verantwortlich) === "";
const findNextFreeRowIndex = (list) => {
  for (let i = 0; i < list.length; i++) { if (isFreeRow(list[i])) return i; }
  return -1;
};
const ensureS2InMassnahmen = (list) => {
  const arr = Array.isArray(list) ? [...list] : [];
  if (arr.some((m) => normalize(m?.verantwortlich).toUpperCase() === "S2")) return arr;
  const idx = findNextFreeRowIndex(arr);
  if (idx >= 0) { arr[idx] = { ...arr[idx], verantwortlich: "S2" }; }
  else { arr.push({ massnahme: "", verantwortlich: "S2", done: false }); }
  return arr;
};

const initialForm = () => ({
  datum: new Date().toISOString().slice(0, 10),
  zeit: new Date().toTimeString().slice(0, 5),
  uebermittlungsart: { richtung: "", kanalNr: "" }, // "", "ein", "aus"
  anvon: { richtung: "von", name: "" },
  infoTyp: "",
  information: "",
  betreff: "",
  anmerkungen: "",
  rueckmeldung1: "",
  ergehtAn: [],
  ergehtAnText: "",
  prioritaet: false,
  otherRecipientConfirmation: defaultConfirmation(),
  lagebericht: "",
  massnahmen: Array.from({ length: 5 }, () => ({
    massnahme: "",
    verantwortlich: "",
    done: false,
  })),
});

function defaultMeasureResponsible(metaOrFlag, index) {
  const createdVia = (() => {
    if (metaOrFlag === true) return "weather-mail";
    if (metaOrFlag === false || metaOrFlag == null) return null;
    if (typeof metaOrFlag === "object") return metaOrFlag?.createdVia || null;
    return null;
  })();
  if (createdVia === "weather-mail") return index === 0 ? "S2" : "";
  return "S2";
}

export default function ProtokollPage({
  mode = "create",
  editNr = null,
  taskPrefillPayload = null,
  operationalInitialScope = null,
  onRequestClose = null,
  onSaveNew = null,
  onSaved = null,
  scanId = null,
}) {

  const { user } = useUserAuth() || {};
  const userRoleLabel = useMemo(() => resolveUserRoleLabel(user), [user]);
  const simulationStatus = useSimulationStatus();
  const simulationActive = simulationStatus.running || simulationStatus.paused;
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskOverrideActive, setTaskOverrideActive] = useState(false);
  const [taskPrefill, setTaskPrefill] = useState(null);
  const [createdViaTask, setCreatedViaTask] = useState(false);
  const [createdViaWeatherMail, setCreatedViaWeatherMail] = useState(false);
  const [taskCreatedByRole, setTaskCreatedByRole] = useState(null);
  const [taskPrefillToken] = useState(() => (taskPrefillPayload ? null : readTaskPrefillToken()));
  const taskPrefillStorageKey = taskPrefillToken ? `${TASK_PREFILL_STORAGE_KEY}:${taskPrefillToken}` : TASK_PREFILL_STORAGE_KEY;
  const taskPrefillNewTab = !!taskPrefillToken;
  // closeAfterSave nur wenn kein onSaveNew übergeben wurde.
  // onSaveNew erlaubt der aufrufenden Komponente "Speichern/Neu"
  // separat zu behandeln, ohne das neue Formular zu verhindern.
  const closeAfterSave = typeof onRequestClose === "function" && typeof onSaveNew !== "function";
  const { roles: onlineRoles } = useOnlineRoles();
  const userRoleIds = useMemo(() => {
    const ids = new Set();
    const add = (value) => {
      const id = normRoleId(value);
      if (id) ids.add(id);
    };
    if (user) {
      const direct = user.role;
      if (direct && typeof direct === "object") {
        add(direct.id);
        add(direct.name);
        add(direct.label);
      } else {
        add(direct);
      }
      if (Array.isArray(user.roles)) {
        for (const entry of user.roles) {
          if (!entry) continue;
          if (typeof entry === "string") add(entry);
          else if (typeof entry === "object") {
            add(entry.id);
            add(entry.role);
            add(entry.name);
            add(entry.label);
          }
        }
      }
    }
    return ids;
  }, [user]);
  const ltStbOnline = useMemo(
    () => onlineRoles.some((roleId) => roleId === "LTSTB" || roleId === "LTSTBSTV"),
    [onlineRoles]
  );
  const seenStorageKey = useMemo(() => resolveSeenStorageKey(user), [user]);


  // ---- Rechte ---------------------------------------------------------------
  const [canEdit, setCanEdit] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [confirmRoleIds, setConfirmRoleIds] = useState([]);
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        await initRolePolicy();
        if (!mounted) return;
        const baseCanEdit = canEditApp("protokoll", user);
        const s3Fallback = !ltStbOnline && hasRole("S3", user);
        setCanEdit(baseCanEdit || s3Fallback);
        setIsAdmin(hasRole("Admin", user));
        setConfirmRoleIds(
          CONFIRM_ROLES.filter((roleId) => {
            if (!hasRole(roleId, user)) return false;
            if (roleId === "S3" && ltStbOnline) return false;
            return true;
          })
        );
      } catch {
        if (!mounted) return;
        setCanEdit(false);
        setIsAdmin(false);
        setConfirmRoleIds([]);
      }
    })();
    return () => { mounted = false; };
  }, [ltStbOnline, user]);


 // ---- Modus/NR -------------------------------------------------------------
  const [nr, setNr] = useState(() => {
    const n = Number(editNr);
    return Number.isFinite(n) && n > 0 ? n : null;
  });
  const isEditMode = Number.isFinite(Number(nr)) && Number(nr) > 0;
  const [loading, setLoading] = useState(isEditMode);
  const [zu, setZu] = useState("");
  const [zuOptions, setZuOptions] = useState([]);
  const [zuOptionsLoading, setZuOptionsLoading] = useState(false);
  const [lockStatus, setLockStatus] = useState(() => (isEditMode ? "pending" : "not-needed"));
  const [lockError, setLockError] = useState(null);
  const lockRefreshTimerRef = useRef(null);
  const lockReleaseRef = useRef(null);
  const lockStateRef = useRef({ nr: null, hasLock: false });
  const lockAttemptRef = useRef({ nr: null, success: false });
  const finalizeNrRef = useRef(null); // stores nr while finalize-confirm modal is open

  // ---- UI -------------------------------------------------------------------
  const [saving, setSaving] = useState(false);
  // Synchrone Sperre gegen Doppel-Speichern: der State "saving" ist in den
  // Tastatur-Handlern (Strg+S / Strg+Enter, via setTimeout) veraltet und greift
  // erst nach dem nächsten Render – ein Ref gilt sofort.
  const savingRef = useRef(false);
  // Idempotenz-Schlüssel für das Neu-Anlegen: gleiche ID => Server legt nicht doppelt an.
  // Neue ID, sobald sich der Inhalt ändert oder ein Eintrag erfolgreich angelegt wurde.
  const createRequestRef = useRef({ id: null, sig: null });
  const formScopeRef = useRef(taskPrefillPayload?.operationalScope||operationalInitialScope ? {operationalScope:taskPrefillPayload?.operationalScope||operationalInitialScope} : null);
  const editRevisionRef = useRef(null);
  const readScopedProtocol = async (response) => {
    const data = attachOperationalScope(await response.json(),response.headers);
    if(response.ok){
      if(formScopeRef.current&&!sameOperationalScope(formScopeRef.current,data))throw new Error("Arbeitsbereich wurde gewechselt. Meldungsformular neu öffnen.");
      if(!formScopeRef.current)formScopeRef.current={operationalScope:data.operationalScope};
    }
    return data;
  };
  const scopedHeaders = context => ({"Content-Type":"application/json",...operationalHeaders(context||formScopeRef.current)});
  const scopedRevision = body => withOperationalRevision(body,{revision:editRevisionRef.current});
  const [id, setId] = useState(null);
  const [serverItem, setServerItem] = useState(null);
  const [discardDialog, setDiscardDialog] = useState(null); // null | {reason, busy, error}
  const [reloadCount, setReloadCount] = useState(0); // Formular neu aus dem gespeicherten Stand füllen
  const [erledigtModalOpen, setErledigtModalOpen] = useState(false);
  const [erledigtLoading, setErledigtLoading] = useState(false);
  const [errors, setErrors] = useState({});
  const anvonInputRef = useRef(null);
  const anvonDirAnRef = useRef(null);
  const infoTypInfoRef = useRef(null); // ← Erstfokus „Information“
  const datumRef = useRef(null);
  const zeitRef = useRef(null);
  const richtungEinRef = useRef(null);
  const informationRef = useRef(null);
  const ergehtAnTextRef = useRef(null);
  const keylockRef = useRef(false);
  const formRef = useRef(null);

  // ---- Toast ----------------------------------------------------------------
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const showToast = (type, text, ms = 2200) => {
    setToast({ type, text });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  };

  // ---- Meldezettel-Scan (Scan-Eingang) ----------------------------------------
  // Vorschlag aus dem Scan: Fall A (Leerformular) befüllt das neue Formular, Fall B ergänzt die geladene Meldung.
  // Gespeichert wird ausschließlich über das normale Speichern; danach wird der Scan abgelegt.
  const [scanItem, setScanItem] = useState(null);
  const [scanApplied, setScanApplied] = useState(false);
  const scanIdRef = useRef(scanId);
  const scanAppliedRef = useRef(false);
  const scanLockedLoadRef = useRef(null);
  const scanAiFilledRef = useRef(new Set());
  const [scanAiFilled, setScanAiFilled] = useState([]);
  const [scanAccepted, setScanAccepted] = useState(() => new Set());
  useEffect(() => {
    scanIdRef.current = scanId;
    scanAppliedRef.current = false;
    setScanItem(null);
    setScanApplied(false);
    scanAiFilledRef.current = new Set();
    setScanAiFilled([]);
    setScanAccepted(new Set());
    if (!scanId) return undefined;
    let alive = true;
    getScanItem(scanId).then((item) => {
      if (!alive) return;
      if (item.status !== "ready") { scanIdRef.current = null; showToast("error", "Dieser Scan ist nicht auswertbar.", 4000); return; }
      if (item.savedNr) {
        scanIdRef.current = null;
        showToast("error", `Dieser Scan wurde bereits als Meldung NR ${item.savedNr} gespeichert – im Scan-Eingang „Erneut ablegen“.`, 6000);
        return;
      }
      if (item.kind === "entry" && Number(item.nr) !== Number(editNr)) {
        scanIdRef.current = null; showToast("error", `Der Scan gehört zu Meldung NR ${item.nr}.`, 5000); return;
      }
      setScanItem(item);
    }).catch((e) => {
      if (!alive) return;
      scanIdRef.current = null;
      showToast("error", `Scan nicht verfügbar: ${e.message}`, 5000);
    });
    return () => { alive = false; };
  }, [scanId, editNr]);

  useEffect(() => {
    if (mode !== "create" || taskOverrideActive) {
      if (mode !== "create" && !taskOverrideActive) {
        setCreatedViaTask(false);
        setTaskCreatedByRole(null);
      }
      return;
    }
    let data = null;
    if (taskPrefillPayload) {
      data = taskPrefillPayload;
    } else {
      let raw = null;
      if (taskPrefillToken) {
        try {
          raw = localStorage.getItem(taskPrefillStorageKey);
        } catch {
          raw = null;
        }
      }
      if (!raw) {
        try {
          raw = sessionStorage.getItem(taskPrefillStorageKey);
        } catch {
          raw = null;
        }
      }
      if (!raw) return;
      try {
        if (taskPrefillToken) {
          localStorage.removeItem(taskPrefillStorageKey);
        } else {
          sessionStorage.removeItem(taskPrefillStorageKey);
        }
      } catch {}
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }
    if (!data || data?.source !== TASK_PREFILL_SOURCE) return;
    const desc = String(data?.description ?? "").trim();
    const infoTypPrefill = String(data?.infoTyp ?? "").trim();
    if(data.operationalScope) formScopeRef.current = {operationalScope:data.operationalScope};
    setTaskPrefill(data);
    setTaskOverrideActive(true);
    setCreatedViaTask(true);
    const roleFromUser = (() => {
      const first = userRoleIds.values().next();
      if (!first.done && first.value) return first.value;
      return normRoleId(userRoleLabel);
    })();
    setTaskCreatedByRole(roleFromUser || null);
    setForm((prev) => {
      const next = structuredClone(prev);
      if (desc) next.information = desc;
      if (infoTypPrefill) next.infoTyp = infoTypPrefill;
      next.anvon = next.anvon || { richtung: "", name: "" };
      next.anvon.richtung = "von";
      if (userRoleLabel) {
        next.anvon.name = userRoleLabel;
      }
      return next;
    });
    const originZu = normalizeProtocolNr(data?.originProtocolNr);
    if (originZu) setZu(originZu);
    setTimeout(() => informationRef.current?.focus(), 0);
    showToast?.("info", "Meldungsformular aus Aufgabe geöffnet – Angaben prüfen und ergänzen.");
  }, [mode, taskOverrideActive, userRoleLabel, userRoleIds, taskPrefillToken, taskPrefillStorageKey, taskPrefillPayload]);

  useEffect(() => {
    if (!createdViaTask) return;
    const roleFromUser = (() => {
      const first = userRoleIds.values().next();
      if (!first.done && first.value) return first.value;
      return normRoleId(userRoleLabel);
    })();
    const normalizedRole = roleFromUser || null;
    setTaskCreatedByRole((prev) => {
      if (prev === normalizedRole) return prev;
      return normalizedRole;
    });
  }, [createdViaTask, userRoleIds, userRoleLabel]);

  useEffect(() => {
    if (!taskPrefillToken) return;
    try {
      const url = new URL(window.location.href);
      const currentHash = url.hash || "";
      const idx = currentHash.indexOf("?");
      if (idx >= 0) {
        url.hash = currentHash.slice(0, idx);
        window.history.replaceState(null, "", url.toString());
      }
    } catch {}
  }, [taskPrefillToken]);

  useEffect(() => {
    if (isEditMode && canEdit) {
      setLockStatus("pending");
      setLockError(null);
      return;
    }
    setLockStatus("not-needed");
    setLockError(null);
    if (lockRefreshTimerRef.current) {
      clearTimeout(lockRefreshTimerRef.current);
      lockRefreshTimerRef.current = null;
    }
    lockStateRef.current = { nr: null, hasLock: false };
    lockReleaseRef.current = null;
  }, [isEditMode, nr, canEdit]);

  // ---- Vorschläge ------------------------------------------------------------
  const [suggAnvon, setSuggAnvon] = useState([]);
  const [suggKanal, setSuggKanal] = useState([]);
  const [suggVer, setSuggVer] = useState([]);
  useEffect(() => {
    try {
      setSuggAnvon(JSON.parse(localStorage.getItem(LS_KEYS.anvon) || "[]"));
      setSuggKanal(JSON.parse(localStorage.getItem(LS_KEYS.kanal) || "[]"));
      setSuggVer(JSON.parse(localStorage.getItem(LS_KEYS.verantwortlich) || "[]"));
    } catch {}
  }, []);

  useEffect(() => {
    let cancelled = false;
    setZuOptionsLoading(true);
    fetch("/api/protocol/", { credentials: "include" })
      .then(response => cancelled ? null : readScopedProtocol(response))
      .then(data => {
        if (cancelled) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        const opts = items
          .map(it => String(it?.nr ?? "").trim())
          .filter(n => n && n !== String(nr ?? ""))
          .filter((n, i, arr) => arr.indexOf(n) === i)
          .sort((a, b) => Number(a) - Number(b));
        setZuOptions(opts);
      })
      .catch(() => {
        if (cancelled) return;
        showToast?.("error", "ZU-Optionen konnten nicht geladen werden");
      })
      .finally(() => { if (!cancelled) setZuOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [nr]);

  // ---- Formular-State + Helper ----------------------------------------------
  const [form, setForm] = useState(initialForm());

  // ---- Meldezettel-Scan: Vorschlag ins Formular übernehmen (einmalig) ---------
  useEffect(() => {
    const prefill = scanItem?.prefill;
    if (!prefill || scanAppliedRef.current || scanIdRef.current !== scanItem.id) return;
    if (prefill.kind === "blank" && isEditMode) return;
    // Erst den Datensatz unter der erworbenen Bearbeitungssperre laden.
    // Eine vorausgehende Leseansicht kann noch einen älteren Stand enthalten.
    if (prefill.kind === "entry" && (!isEditMode || !serverItem ||
        Number(serverItem.nr) !== Number(prefill.nr) ||
        (scanItem.entryId && String(scanItem.entryId) !== String(serverItem.id)) || lockStatus !== "acquired" ||
        scanLockedLoadRef.current !== serverItem.id)) return;
    scanAppliedRef.current = true;
    setForm(prev => applyScanCheckboxes(prev,prefill));
    setScanApplied(true);
    scanDefaultsRef.current = { datum: form.datum, zeit: form.zeit };
  }, [scanItem, serverItem, isEditMode, lockStatus]);

  // ---- Meldezettel-Scan: KI-Vorschläge der Handschrift ---------------------------
  // Während die KI liest, den Scan nachladen; fertige Vorschläge füllen LEERE Felder vor (beim Leerformular auch
  // Datum/Uhrzeit, solange sie noch die Vorgabe beim Öffnen haben). Alles bleibt bis „Speichern“ ein Vorschlag.
  const scanDefaultsRef = useRef({ datum: "", zeit: "" });
  const formStateRef = useRef(form);
  formStateRef.current = form;
  const scanAiStatus = scanItem?.ai?.status || null;
  useEffect(() => {
    if (!scanItem?.id || !["queued", "running"].includes(scanAiStatus)) return undefined;
    const timer = setInterval(() => {
      getScanItem(scanItem.id).then((item) => { if (scanIdRef.current === item.id) setScanItem(item); }).catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [scanItem?.id, scanAiStatus]);
  useEffect(() => {
    const suggestions = scanItem?.ai?.suggestions;
    if (!suggestions || !scanApplied) return;
    const fresh = Object.entries(suggestions).filter(([key, s]) => s?.text && !s.error && SCAN_FORM_FIELDS.has(key) && !(scanItem.prefill?.kind === "entry" && ["anvon", "kanal"].includes(key)) && !scanAiFilledRef.current.has(key));
    const zuSuggestion = suggestions.zu?.text && !suggestions.zu.error && !scanAiFilledRef.current.has("zu") ? suggestions.zu.text : null;
    if (!fresh.length && !zuSuggestion) return;
    // Entscheidung anhand des aktuellen Formularstands (nicht im setForm-Updater: React kann ihn aufschieben, dann
    // bliebe die Liste „Von der KI vorbefüllt“ leer – Codex #970). Im Updater wird nur nochmals gegen inzwischen
    // getippte Werte abgesichert.
    const canFill = (f, key) => {
      const current = String(scanFieldValue(f, key) ?? "").trim();
      const untouchedDefault = scanItem.prefill?.kind === "blank" && (key === "datum" || key === "zeit") && current === scanDefaultsRef.current[key];
      return !current || untouchedDefault;
    };
    const apply = [], filled = [];
    for (const [key, s] of fresh) {
      scanAiFilledRef.current.add(key);
      if (!canFill(formStateRef.current, key)) continue;
      apply.push([key, s.text]);
      filled.push(scanItem.fields?.[key]?.label || key);
    }
    if (apply.length) setForm((prev) => apply.reduce((f, [key, text]) => (canFill(f, key) ? withScanField(f, key, text) : f), prev));
    if (zuSuggestion && scanItem.prefill?.kind === "blank") {
      scanAiFilledRef.current.add("zu");
      setZu((z) => (String(z || "").trim() ? z : zuSuggestion));
    }
    if (filled.length) setScanAiFilled((list) => [...new Set([...list, ...filled])]);
  }, [scanItem?.ai?.suggestions, scanApplied]);

  // Normalisierte Formularwerte vergleichen (z. B. 09.12.2026 und 2026-12-09).
  const isScanSuggestionMatched = (key, text) => {
    if (!String(text ?? "").trim()) return false;
    if (key === "informationAddition") return !newScanInformation(form.information, text);
    if (key === "datum") return sameScanValue(normDate(form.datum), normDate(text));
    if (key === "zeit") return sameScanValue(normTime(form.zeit), normTime(text));
    if (key === "zu") return sameScanValue(zu, text);
    return sameScanValue(scanFieldValue(form, key), text);
  };

  // Erst wenn ein eindeutiger KI-Wert tatsächlich im neuen Formular steht,
  // ist er abgearbeitet. Manuelle Korrekturen dürfen die Karte danach nicht
  // wieder öffnen, ebenso wenig nachgeladene KI-Ergebnisse.
  useEffect(() => {
    if (!scanApplied || scanItem?.kind !== "blank" || scanIdRef.current !== scanItem.id) return;
    const matched = scanSuggestionKeys(scanItem).filter(key => {
      const suggestion = scanItem.ai?.suggestions?.[key];
      return suggestion?.text && !suggestion.error && isScanSuggestionMatched(key, suggestion.text);
    });
    if (matched.length) setScanAccepted(prev => matched.every(key => prev.has(key)) ? prev : new Set([...prev,...matched]));
  }, [scanItem, scanApplied, form, zu]);

  const acceptScanSuggestion = key => {
    scanAiFilledRef.current.add(key);
    setScanAccepted(prev => new Set([...prev,key]));
  };

  const applyScanSuggestion = (key, text) => {
    if (!canModify || !scanApplied || scanIdRef.current !== scanItem?.id) return;
    if (scanItem?.prefill?.kind === "entry" && ["informationAddition","anvon","kanal"].includes(key)) {
      if (!canEditOriginal(key)) return;
      if (key === "informationAddition") {
        setForm(prev => ({...prev, information: appendScanInformation(prev.information, text)}));
      } else {
        setForm(prev => withScanField(prev,key,text));
      }
      acceptScanSuggestion(key);
      return;
    }
    if (key === "zu") { setZu(text); acceptScanSuggestion(key); return; }
    if (!SCAN_FORM_FIELDS.has(key)) return;
    setForm((prev) => withScanField(prev, key, text));
    acceptScanSuggestion(key);
  };
  const retryScanAiNow = async () => {
    if (!scanItem?.id) return;
    try {
      await retryScanAi(scanItem.id);
      const item = await getScanItem(scanItem.id);
      if (scanIdRef.current === item.id) setScanItem(item);
    }
    catch (e) { showToast("error", e.message, 4000); }
  };

  // ---- S2 auto-fill for incoming Lage (create mode only) --------------------
  useEffect(() => {
    if (isEditMode) return;
    if (!isIncomingLage(form)) return;
    setForm((prev) => {
      const list = Array.isArray(prev.massnahmen) ? [...prev.massnahmen] : [];
      if (list.some((m) => normalize(m?.verantwortlich).toUpperCase() === "S2")) return prev;
      const idx = findNextFreeRowIndex(list);
      if (idx >= 0) { list[idx] = { ...list[idx], verantwortlich: "S2" }; }
      else { list.push({ massnahme: "", verantwortlich: "S2", done: false }); }
      return { ...prev, massnahmen: list };
    });
  }, [form.infoTyp, form.uebermittlungsart?.richtung, isEditMode]);

  // ---- Von-Feld: Rolle des Erstellers vorbefüllen (außer MS/Meldestelle) ----
  useEffect(() => {
    if (isEditMode) return;          // nur bei neuen Einträgen
    if (taskOverrideActive) return;  // Task-Prefill behandelt das selbst
    const roleLabel = userRoleLabel;
    if (!roleLabel) return;
    const roleNorm = String(roleLabel).toUpperCase().replace(/[\s_-]/g, "");
    if (roleNorm === "MS" || roleNorm === "MELDESTELLE") return;
    setForm((prev) => {
      if (String(prev.anvon?.name || "").trim()) return prev; // nicht überschreiben
      return { ...prev, anvon: { ...prev.anvon, name: roleLabel } };
    });
  }, [isEditMode, taskOverrideActive, userRoleLabel]);

  const hasEditLock = !isEditMode || lockStatus === "acquired";
  const effectiveCanEdit = canEdit || taskOverrideActive;
  const clearError = (key) => {
    if (!key) return;
    setErrors((prev) => {
      if (!prev || !prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const set = (path, value) => {
    const parts = Array.isArray(path) ? path : String(path).split(".");
    setForm((prev) => {
      const prevConfirm = prev?.otherRecipientConfirmation || defaultConfirmation();
      const prevRoleUpper = String(prevConfirm.byRole || "").toUpperCase();
      const confirmed = !!prevConfirm.confirmed;
      // Ausnahme: Die Meldestelle ergänzt einen leeren Kanal auch nach der Bestätigung durch eine andere Rolle.
      const channelCompletion = msChannelEditable && parts.join(".") === "uebermittlungsart.kanalNr";
      if (!effectiveCanEdit || !hasEditLock || (confirmed && !confirmRoleSet.has(prevRoleUpper) && !channelCompletion)) return prev;
      const next = structuredClone(prev);
      let ref = next;
      for (let i = 0; i < parts.length - 1; i++) ref = ref[parts[i]];
      ref[parts.at(-1)] = value;
      return next;
    });
  };

  const confirmRoleSet = useMemo(() => new Set(confirmRoleIds.map((r) => String(r || "").toUpperCase())), [confirmRoleIds]);
  const confirmationState = form.otherRecipientConfirmation || defaultConfirmation();
  const confirmationRoleUpper = String(confirmationState.byRole || "").toUpperCase();
  const entryConfirmed = !!confirmationState.confirmed;
  const confirmationDetails = entryConfirmed
    ? (() => {
        const roleInfo = CONFIRM_ROLE_INFO[confirmationRoleUpper];
        const roleLabel = roleInfo?.label || confirmationState.byRole || confirmationRoleUpper || "unbekannt";
        const roleDisplay = roleInfo
          ? roleInfo.description
            ? `${roleLabel} (${roleInfo.description})`
            : roleLabel
          : confirmationState.byRole || confirmationRoleUpper || DEFAULT_CONFIRM_ROLE_TEXT;
        const by = confirmationState.by || null;
        const when = confirmationState.at ? new Date(confirmationState.at) : null;
        const whenText = when && !Number.isNaN(when.valueOf()) ? when.toLocaleString("de-DE") : null;
        return { roleLabel, roleDisplay, by, whenText };
      })()
    : null;
  const isMeldestelle = useMemo(() => {
    const targets = ["MS", "MELDESTELLE"];
    for (const id of targets) {
      if (userRoleIds.has(id)) return true;
    }
    return false;
  }, [userRoleIds]);
  const requiresConfirmationForForm = useMemo(() => {
    const u = form?.uebermittlungsart || {};
    const payload = {
      ...form,
      uebermittlungsart: {
        ...u,
        aus: u.aus || u.richtung === "aus",
        ein: u.ein || u.richtung === "ein",
      },
    };
    return requiresOtherRecipientConfirmation(payload);
  }, [form]);
  const msManualConfirmed = !!serverItem?.msManualLtStbConfirmation?.confirmed;
  // Direkt durch eine Stabsstelle kommuniziert (E-Mail aus ihrem Postfach oder von ihr selbst erfasster Eingang,
  // z. B. Telefonat/Funk mit einer Stelle außerhalb des Stabes): ersetzt die LtStb-Bestätigung
  const directCommText = directCommunicationText(serverItem);
  const effectiveConfirmed = entryConfirmed || msManualConfirmed || !!directCommText;
  const discardNote = discardedText(serverItem); // verworfen: vollständig gesperrt
  const awaitingOtherRecipientConfirmation = !discardNote && requiresConfirmationForForm && !effectiveConfirmed;
  const lockedByOtherRole = entryConfirmed && !confirmRoleSet.has(confirmationRoleUpper);
  const lockedByOtherUser = isEditMode && lockStatus === "blocked";
  const isS3 = hasRole("S3", user);
  const s3BlockedByLtStb = isS3 && ltStbOnline;
  const meldestelleAwaitingConfirmationLock =
    isEditMode && isMeldestelle && awaitingOtherRecipientConfirmation;
  // Meldestelle darf den Inhalt (Datum, Zeit, Typ, An/Von, Kanal, Richtung, Information) noch bearbeiten,
  // solange die Meldung weder im Mehrkopien-Druck verteilt (printCount 0) noch erledigt (DuMeBest) noch bestätigt ist.
  // Ein Einzeldruck (1 Kopie) zur Vorlage beim LtStb sperrt nicht: dessen handschriftliche Änderungen arbeitet die MS ein
  // (LtStb-Bestätigung, manuelle Bestätigung durch MS oder direkt durch eine Stabsstelle kommuniziert).
  // Der Server prüft dieselben Bedingungen (CORE_LOCKED).
  const msCoreEditable =
    isEditMode &&
    isMeldestelle &&
    !discardNote &&
    !serverItem?.DuMeBest &&
    (Number(serverItem?.printCount) || 0) === 0 &&
    !(Array.isArray(serverItem?.history) && serverItem.history.some((h) => String(h?.action || "") === "print")) &&
    !effectiveConfirmed;
  const fieldsLocked = isEditMode && !msCoreEditable;
  // Warten auf LtStb-Bestätigung sperrt für die MS nur noch den Druck, nicht das Bearbeiten
  const canModify =
    effectiveCanEdit &&
    hasEditLock &&
    !lockedByOtherRole &&
    !s3BlockedByLtStb &&
    !discardNote &&
    !serverItem?.DuMeBest;
  const canEditOriginal = key => canEditScannedField(key, {
    item:scanItem, scanId:scanIdRef.current, applied:scanApplied, serverItem, canModify,
  });
  const informationLocked = fieldsLocked && !canEditOriginal("informationAddition");
  const anvonLocked = fieldsLocked && !canEditOriginal("anvon");
  // Die Meldestelle vervollständigt den Kanal bis „Erledigt“, auch nach Druck oder Bestätigung
  // (Stabsstellen erfassen den Kanal bei Ausgängen nicht; bei ihrem eigenen Eingang tragen sie ihn selbst ein).
  // Ausnahme: per E-Mail direkt kommunizierte Meldungen.
  const msChannelEditable = msMayCompleteChannel({
    isEditMode, isMeldestelle, serverItem,
    directCommunication: !!directCommunicationText(serverItem) && serverItem?.directCommunication?.via !== "eingang",
  });
  const msChannelOnly = msChannelEditable && !canModify && effectiveCanEdit && hasEditLock;
  const canSave = canModify || msChannelOnly;
  const kanalLocked = fieldsLocked && !canEditOriginal("kanal") && !msChannelEditable;
  const canPrintAsTaskCreator = useMemo(() => {
    if (!createdViaTask) return false;
    if (!taskCreatedByRole) return false;
    return userRoleIds.has(taskCreatedByRole);
  }, [createdViaTask, taskCreatedByRole, userRoleIds]);
  const lockInfoText = lockedByOtherRole && confirmationDetails
    ? `Bestätigt durch ${confirmationDetails.roleLabel}${confirmationDetails.by ? ` (${confirmationDetails.by})` : ""}${confirmationDetails.whenText ? ` am ${confirmationDetails.whenText}` : ""}`
    : null;
  const lockBlockedInfoText = lockedByOtherUser
    ? `Gerade in Bearbeitung durch ${lockError?.lockedBy || lockError?.lock?.lockedBy || "Unbekannt"}`
    : null;
  const awaitingConfirmationInfoText = meldestelleAwaitingConfirmationLock
    ? "Ausgehende Meldungen an externe Empfänger müssen zuerst bestätigt werden. Der Druck ist bis dahin gesperrt – bearbeiten ist bis zur Bestätigung möglich."
    : null;
  const confirmationDisplayLines = confirmationDetails
    ? [
        confirmationDetails.roleDisplay,
        [confirmationDetails.by, confirmationDetails.whenText].filter(Boolean).join(" – ") || null,
      ].filter(Boolean)
    : [];
  // MS manual LtStb-confirmation text (shown when otherRecipientConfirmation is not set but MS confirmed manually)
  const msManualConfirmText = useMemo(() => {
    const mc = serverItem?.msManualLtStbConfirmation;
    if (!mc?.confirmed) return null;
    const name = String(mc.by || "Unbekannt").trim();
    const when = mc.at ? new Date(mc.at).toLocaleString("de-DE") : null;
    let text = `Der Benutzer ${name} bestätigt, dass der LtStb manuell abgezeichnet hat!`;
    if (when) text += ` – ${when}`;
    return text;
  }, [serverItem?.msManualLtStbConfirmation]);

  const canS3OverrideLtStbConfirmation =
    confirmRoleSet.has("S3") &&
    !ltStbOnline &&
    (confirmationRoleUpper === "LTSTB" || confirmationRoleUpper === "LTSTBSTV");
  const showConfirmationControl = confirmRoleSet.size > 0;
  // Verwerfen: LtStb (Vertretung wie bei der Bestätigung) selbst, Meldestelle nur für eine Entscheidung am Ausdruck.
  const discardOnPaper = confirmRoleSet.size === 0;
  const canDiscard = isEditMode && canEdit && !!serverItem && !serverItem.DuMeBest && !discardNote && (confirmRoleSet.size > 0 || isMeldestelle);
  const discardBlockedReason = lockedByOtherUser ? lockBlockedInfoText
    : discardOnPaper && entryConfirmed ? "Der Leiter des Stabes hat diese Meldung in ESAS bestätigt. Verwerfen kann sie nur er selbst." : null;
  const showModificationDenied = () => {
    if (discardNote) { showToast?.("error", "Meldung ist verworfen und vollständig gesperrt."); return; }
    if (lockBlockedInfoText) {
      showToast?.("error", `${lockBlockedInfoText} – Änderungen sind derzeit gesperrt.`);
    } else if (lockInfoText) {
      showToast?.("error", `${lockInfoText} – Änderungen nur durch diese Rolle möglich.`);
    } else {
      showToast?.("error", "Keine Berechtigung (Meldestelle)");
    }
  };

  const userConfirmRole = (() => {
    if (confirmRoleSet.has(confirmationRoleUpper)) return confirmationRoleUpper;
    for (const id of confirmRoleIds) {
      const upper = String(id || "").toUpperCase();
      if (upper) return upper;
    }
    return null;
  })();
  const canToggleConfirmation = entryConfirmed
    ? confirmRoleSet.has(confirmationRoleUpper) || canS3OverrideLtStbConfirmation
    : confirmRoleSet.size > 0;
  const confirmationToggleTitle = entryConfirmed
    ? confirmRoleSet.has(confirmationRoleUpper) || canS3OverrideLtStbConfirmation
      ? "Bestätigung zurücknehmen"
      : "Nur die bestätigende Rolle darf zurücksetzen"
    : confirmRoleSet.size > 0
      ? "Bestätigung setzen"
      : "Bestätigung nur durch berechtigte Rolle möglich";

  const handleConfirmationToggle = (checked) => {
    if (!canEdit) { showModificationDenied(); return; }
    if (!checked && !entryConfirmed) return;
    if (checked && !confirmRoleSet.size) {
      showToast?.("error", "Keine Berechtigung zum Bestätigen");
      return;
    }
    const targetRole = checked ? userConfirmRole : confirmationRoleUpper;
    if (checked && !targetRole) {
      showToast?.("error", "Keine Berechtigung zum Bestätigen");
      return;
    }
    if (!checked && confirmationRoleUpper && !(confirmRoleSet.has(confirmationRoleUpper) || canS3OverrideLtStbConfirmation)) {
      showToast?.("error", "Nur die bestätigende Rolle darf zurücksetzen");
      return;
    }
    setForm((prev) => {
      const next = structuredClone(prev);
      if (!checked) {
        next.otherRecipientConfirmation = defaultConfirmation();
      } else {
        const displayName = user?.displayName || user?.username || (user?.id != null ? `ID ${user.id}` : null);
        next.otherRecipientConfirmation = {
          confirmed: true,
          by: displayName,
          byRole: targetRole,
          at: Date.now(),
        };
      }
      return next;
    });
  };

  useEffect(() => {
    if (!isEditMode || !canEdit) return;
    const currentNr = Number(nr);
    if (!Number.isFinite(currentNr) || currentNr <= 0) return;

    let cancelled = false;
    let lockContext = null;

    const releaseLock = async () => {
      const attempt = lockAttemptRef.current;
      const hasCurrentLock = lockStateRef.current.hasLock && lockStateRef.current.nr === currentNr;
      if (!hasCurrentLock && (attempt.nr !== currentNr || !attempt.success)) return;
      lockAttemptRef.current = { nr: null, success: false };
      lockStateRef.current = { nr: null, hasLock: false };
      try {
        await fetch(`/api/protocol/${currentNr}/lock`, {
          method: "DELETE",
          credentials: "include",
          headers: operationalHeaders(lockContext),
        }).catch(() => {});
      } catch {}
    };

    lockReleaseRef.current = releaseLock;

    const acquire = async ({ silent = false } = {}) => {
      try {
		lockAttemptRef.current = { nr: currentNr, success: false };  
        if(!lockContext){
          const read=await fetch(`/api/protocol/${currentNr}`,{credentials:"include",cache:"no-store"}).then(readScopedProtocol);
          if(cancelled)return false;
          if(!read?.ok||!read.item)throw new Error("Meldung nicht gefunden");
          lockContext = {operationalScope:read.operationalScope};
        }
        const res = await fetch(`/api/protocol/${currentNr}/lock`, {
          method: "POST",
          credentials: "include",
          headers: operationalHeaders(lockContext),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
			 lockStateRef.current = { nr: null, hasLock: false };
          if (lockAttemptRef.current.nr === currentNr) {
            lockAttemptRef.current = { nr: null, success: false };
          }
          if (res.status === 423) {
           
            if (!cancelled) {
              setLockStatus("blocked");
              setLockError({ lockedBy: data?.lockedBy || data?.lock?.lockedBy || "Unbekannt" });
            }
          } else if (!silent) {
            const message = data?.error || `Sperren fehlgeschlagen (${res.status})`;
            if (!cancelled) {
              setLockStatus("error");
              setLockError({ message });
            }
          }
          return false;
        }

  
        lockStateRef.current = { nr: currentNr, hasLock: true };
		        lockAttemptRef.current = { nr: currentNr, success: true };
        if (cancelled) {
          await releaseLock();
          return true;
        }
        setLockStatus("acquired");
        setLockError(null);
        return true;
      } catch (err) {
		  if (lockAttemptRef.current.nr === currentNr) {
          lockAttemptRef.current = { nr: null, success: false };
        }
        lockStateRef.current = { nr: null, hasLock: false };
        if (!silent && !cancelled) {
          setLockStatus("error");
          setLockError({ message: err?.message || String(err) });
        }
        return false;
      }
    };

    const scheduleRefresh = () => {
      if (cancelled) return;
      if (lockRefreshTimerRef.current) {
        clearTimeout(lockRefreshTimerRef.current);
        lockRefreshTimerRef.current = null;
      }
      lockRefreshTimerRef.current = setTimeout(async () => {
        const ok = await acquire({ silent: true });
        if (cancelled) return;
        if (ok || (lockStateRef.current.hasLock && lockStateRef.current.nr === currentNr)) {
          scheduleRefresh();
        }
      }, 60000);
    };

    (async () => {
      const ok = await acquire({ silent: false });
      if (ok) scheduleRefresh();
    })();

    return () => {
      cancelled = true;
      if (lockRefreshTimerRef.current) {
        clearTimeout(lockRefreshTimerRef.current);
        lockRefreshTimerRef.current = null;
      }
      lockReleaseRef.current = null;
      releaseLock();
    };
  }, [isEditMode, nr, canEdit]);

  // ---- Datensatz laden (Edit) -----------------------------------------------
  useEffect(() => {
    if (!isEditMode) {
      setLoading(false);
      setTimeout(() => infoTypInfoRef.current?.focus(), 0); // Erstfokus
      return;
    }
    const n = Number(nr);
    if (!Number.isFinite(n) || n <= 0) return;

    if (canEdit && lockStatus !== "acquired" && lockStatus !== "blocked") return;
    // Eine erneute Berechtigungs-/Lock-Auswertung darf den bereits
    // übernommenen Scan-Entwurf nicht durch die alte Serverfassung ersetzen.
    const hasScanDraft = () => !!scanIdRef.current && scanAppliedRef.current;
    if (hasScanDraft()) return;
    let cancelled = false;
    const controller = new AbortController();
    (async () => {
      try {
        const response = await fetch(`/api/protocol/${n}`, { credentials: "include", signal:controller.signal });
        if (cancelled || hasScanDraft()) return;
        const r = await readScopedProtocol(response);
        if (cancelled || hasScanDraft()) return;
        if (r?.ok && r.item) {
          const it = r.item;
          const u = it.uebermittlungsart || {};
          let anvonDir = "", anvonName = it.anvon || "";
          const s = (it.anvon || "").trim();
          if (/^an\s*:/i.test(s)) { anvonDir = "an";  anvonName = s.replace(/^an\s*:/i, "").trim(); }
          if (/^von\s*:/i.test(s)) { anvonDir = "von"; anvonName = s.replace(/^von\s*:/i, "").trim(); }

          setForm({
            datum: it.datum || "",
            zeit: it.zeit || "",
            uebermittlungsart: { richtung: u.ein ? "ein" : u.aus ? "aus" : u.intern ? "intern" : "", kanalNr: u.kanalNr || "" },
            anvon: { richtung: anvonDir || "an", name: anvonName },
            infoTyp: it.infoTyp || "Information",
            information: it.information || "",
            betreff: it.betreff || "",
            anmerkungen: it.anmerkungen || "",
            rueckmeldung1: it.rueckmeldung1 || "",
            ergehtAn: Array.isArray(it.ergehtAn) ? it.ergehtAn : [],
            ergehtAnText: it.ergehtAnText || "",
            prioritaet: !!it.prioritaet,
            otherRecipientConfirmation: (() => {
              const src = it.otherRecipientConfirmation;
              if (!src || typeof src !== "object") return defaultConfirmation();
              if (!src.confirmed) return defaultConfirmation();
              const ts = Number.isFinite(src.at) ? Number(src.at) : Number(new Date(src.at).valueOf());
              return {
                confirmed: true,
                by: src.by || null,
                byRole: src.byRole || null,
                at: Number.isFinite(ts) ? ts : null,
              };
            })(),
            lagebericht: it.lagebericht || "",
            massnahmen: Array.from({ length: 5 }, (_, i) => {
              const m = it.massnahmen?.[i] || {};
              const defaultResponsible = defaultMeasureResponsible(it.meta, i);
              const responsible = m.verantwortlich ?? defaultResponsible;
              return {
                massnahme: m.massnahme || "",
                verantwortlich: responsible == null ? "" : responsible,
                done: !!m.done,
              };
            }),
          });
          setErrors({});
          setZu(typeof it.zu === "string" ? it.zu : "");
          setId(it.id || null);
          editRevisionRef.current = it.revision;
          scanLockedLoadRef.current = lockStatus === "acquired" ? it.id : null;
          setServerItem(it);
          const meta = it.meta || {};
          const viaTask = meta?.createdVia === "task-board";
          setCreatedViaTask(!!viaTask);
          setCreatedViaWeatherMail(meta?.createdVia === "weather-mail");
          const creatorRole = normRoleId(
            meta?.createdByRole || meta?.creatorRole || meta?.createdBy || meta?.taskCreatorRole
          );
          setTaskCreatedByRole(creatorRole || null);
          setTimeout(() => infoTypInfoRef.current?.focus(), 0); // Erstfokus nach Laden
          if (seenStorageKey) {
            const changeInfo = getLastChangeInfo(it);
            updateSeenEntry(seenStorageKey, it.nr, changeInfo.token);
          }
        }
      } catch (error) {
        if (!cancelled) showToast("error", "Meldung konnte nicht geladen werden: "+error.message, 5000);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled=true; controller.abort(); };
  }, [isEditMode, nr, lockStatus, canEdit, seenStorageKey, reloadCount]);

  useEffect(() => {
    if (!isEditMode) return;
    if (lockStatus === "blocked" || lockStatus === "error") {
      setLoading(false);
    }
  }, [isEditMode, lockStatus]);

  useEffect(() => {
    if (!isEditMode) return;
    if (lockStatus === "error" && lockError?.message) {
      showToast?.("error", lockError.message);
    }
  }, [isEditMode, lockStatus, lockError]);

  useEffect(() => {
    if (!isEditMode) return;
    if (lockStatus !== "blocked") return;
    const name = lockError?.lockedBy || lockError?.lock?.lockedBy || "Unbekannt";
    showToast?.("error", `Gerade in Bearbeitung durch ${name} – Änderungen nicht möglich.`);
  }, [isEditMode, lockStatus, lockError]);

  // ---- Shortcuts -------------------------------------------------------------
  useEffect(() => {
    const blurActive = () => { const el = document.activeElement; if (el && typeof el.blur === "function") el.blur(); };
    const later = (fn) => setTimeout(fn, 0);

    const onKey = (e) => {
      if (e.repeat || document.querySelector('dialog[open][aria-labelledby="etb-dialog-title"]')) return;
      const key = (e.key || "").toLowerCase();
      const isCtrl = e.ctrlKey || e.metaKey;

      if (isCtrl && !e.shiftKey && key === "s") {
        e.preventDefault(); e.stopPropagation();
         if (!canSave) { showModificationDenied(); return; }
                if (keylockRef.current) return;
        keylockRef.current = true;
        later(async () => { blurActive(); await new Promise(r => setTimeout(r,0)); handleSaveClose().finally(()=> keylockRef.current=false); });
        return;
      }
      if (isCtrl && ((e.shiftKey && key === "s") || key === "enter")) {
        e.preventDefault(); e.stopPropagation();
         if (!canSave) { showModificationDenied(); return; }
                if (keylockRef.current) return;
        keylockRef.current = true;
        later(async () => { blurActive(); await new Promise(r => setTimeout(r,0)); handleSaveNew().finally(()=> keylockRef.current=false); });
        return;
      }
      if (key === "escape") { e.preventDefault(); e.stopPropagation(); later(() => handleCancel()); }
    };

    window.addEventListener("keydown", onKey, true);
    document.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("keydown", onKey, true); };
  }, []);

  // ➕ Serverdruck
  const [printing, setPrinting] = useState(false);
  const [printingKind, setPrintingKind] = useState(null);

  // Standard (multi-copy) print: only for MS after Erledigt (DuMeBest=true), or for non-MS via single-copy flow
  const isLtStb = userRoleIds.has("LTSTB") || userRoleIds.has("LTSTBSTV");
  // Allow direct print in create mode when message was prefilled from a task
  const allowDirectPrintInCreateFromTask = !!taskPrefill && !isEditMode;
  // Meldestelle: Mehrkopien nach Erledigt; bei gespeichertem Eingang vorher 1 Kopie zur Vorlage beim LtStb
  const msPrintMode = meldestellePrintMode({ serverItem, isEditMode });
  const msPrintDisabled = printing || msPrintMode === "none";
  const nonMsPrintDisabled = printing || (!isEditMode && !allowDirectPrintInCreateFromTask);
  const printDisabled = isMeldestelle ? msPrintDisabled : nonMsPrintDisabled;
  const printDisabledReason = isMeldestelle
    ? (msPrintMode === "bundle"
        ? "Erneut drucken (Mehrkopien, gemäß Empfängerliste)"
        : msPrintMode === "single"
          ? "1 Kopie drucken, um den Eingang dem Leiter des Stabes zur Kontrolle vorzulegen"
          : !isEditMode
            ? "Gespeicherten Eintrag öffnen, um zu drucken"
            : "Ausgang: Drucken erst nach Erledigt möglich")
    : (allowDirectPrintInCreateFromTask
        ? "1 Kopie drucken (Meldung wird dabei gespeichert)"
        : !isEditMode
          ? "Gespeicherten Eintrag öffnen, um zu drucken"
          : "1 Kopie drucken (Sicherheitsabfrage)");

  function buildRecipients() {
    const base = Array.isArray(form?.ergehtAn) ? [...form.ergehtAn] : [];
    const extra = (form?.ergehtAnText || "").trim();
    if (extra) base.push(extra);
    return base;
  }

// Druck der vom Server erzeugten PDF (Firefox: neuer Tab, sonst unsichtbarer Rahmen – siehe utils/pdfPrint.js)
const startPdfPrint = (fileUrl) => {
  const how = printPdf(fileUrl);
  if (how === "tab") showToast?.("info", "PDF in neuem Tab geöffnet – dort drucken (Druck-Symbol oder Strg+P).", 6000);
  if (how === "blocked") showToast?.("error", "Neuer Tab wurde blockiert – bitte Pop-ups für ESAS erlauben und erneut drucken.", 8000);
  return how;
};

// Erfolgsmeldung nur, wenn der Druckdialog tatsächlich direkt geöffnet wurde.
// Bei "tab" (Firefox) bzw. "blocked" bleibt der Hinweis von startPdfPrint sichtbar.
const toastPrintStarted = (how, text) => {
  if (how === "iframe") showToast?.("success", text);
};

  const handlePrint = async () => {
    if (printing) return false;
    if (!canEdit && !canPrintAsTaskCreator) {
      showToast?.("error", "Keine Berechtigung zum Drucken/Speichern");
      return false;
    }
    setPrintingKind("data");
    const recipients = buildRecipients();
    if (!recipients.length) {
      showToast?.("error", "Bitte Empfänger wählen oder 'Sonstiger Empfänger' ausfüllen.");
      return false;
    }

    setPrinting(true);
    try {
      // 1) Speichern → NR sicherstellen
      const nrSaved = await saveCore();
      if (!nrSaved) {
        showToast?.("error", "Drucken benötigt einen gespeicherten Eintrag.");
        return false;
      }
      setNr(nrSaved);

      // 2) Datensatz holen
      const rItem = await fetch(`/api/protocol/${nrSaved}`, { credentials: "include" }).then(readScopedProtocol);
      const item = rItem?.item;
      if (!item) throw new Error("Datensatz für Druck nicht gefunden");

      // Check confirmation – accept either otherRecipientConfirmation OR msManualLtStbConfirmation
      if (
        requiresOtherRecipientConfirmation(item) &&
        !item?.otherRecipientConfirmation?.confirmed &&
        !item?.msManualLtStbConfirmation?.confirmed
      ) {
        showToast?.("error", "Ausgehende Meldungen an externe Empfänger müssen zuerst bestätigt werden.");
        return false;
      }

      showToast?.("info", "PDF wird serverseitig erzeugt …");

      // 3) PDF erzeugen
      const r = await fetch(`/api/protocol/${nrSaved}/print`, {
        method: "POST",
        headers: scopedHeaders(item),
        credentials: "include",
        body: JSON.stringify(withOperationalRevision({ recipients, data: item },item)),
      }).then((res) => res.json());

      if (!r?.ok || !r?.fileUrl) throw new Error(r?.error || "PDF-Erzeugung fehlgeschlagen");

      // 4) PDF laden und einmal drucken
      const how = startPdfPrint(r.fileUrl);

      const pages = Number(r?.pages) || recipients.length;
      toastPrintStarted(how, `Druck gestartet (${pages} Seite${pages > 1 ? "n" : ""})`);

      // Refetch serverItem so printCount is current and "Erledigt" can be enabled
      try {
        const rRefetch = await fetch(`/api/protocol/${nrSaved}`, { credentials: "include" }).then(readScopedProtocol);
        if (rRefetch?.ok && rRefetch.item) setServerItem(rRefetch.item);
      } catch {}

      return true;
    } catch (e) {
      showToast?.("error", `Drucken fehlgeschlagen: ${e.message || e}`);
      return false;
    } finally {
      setPrintingKind(null);
      setPrinting(false);
    }
  };

  const handlePrintBlank = async () => {
    if (!isAdmin) return;
    if (printing) return;
    setPrinting(true);
    setPrintingKind("blank");
    try {
      const blankItem = {
        datum: "",
        zeit: "",
        infoTyp: "__blank__",
        uebermittlungsart: { kanalNr: "", ein: false, aus: false },
        anvon: "",
        zu: "",
        information: "",
        rueckmeldung1: "",
        ergehtAn: [],
        ergehtAnText: "",
        massnahmen: Array.from({ length: 5 }, () => ({ massnahme: "", verantwortlich: "", done: false })),
      };
      const r = await fetch(`/api/protocol/blank/print`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ recipients: [""], data: blankItem }),
      }).then((res) => res.json());
      if (!r?.ok || !r?.fileUrl) throw new Error(r?.error || "PDF-Erzeugung fehlgeschlagen");
      const how = startPdfPrint(r.fileUrl);
      const pages = Number(r?.pages) || 1;
      toastPrintStarted(how, `Leeres Formular – Druck gestartet (${pages} Seite${pages > 1 ? "n" : ""})`);
    } catch (e) {
      showToast?.("error", `Leeres Formular konnte nicht gedruckt werden: ${e.message || e}`);
    } finally {
      setPrintingKind(null);
      setPrinting(false);
    }
  };

  // Direct print request (no save first) – used after finalize when DuMeBest is already set server-side
  const doPrintRequest = async (nrSaved) => {
    const rItem = await fetch(`/api/protocol/${nrSaved}`, { credentials: "include" }).then(readScopedProtocol);
    const item = rItem?.item;
    if (!item) throw new Error("Datensatz für Druck nicht gefunden");
    setServerItem(item);

    const recipients = buildRecipients();
    if (!recipients.length) throw new Error("Bitte Empfänger wählen oder 'Sonstiger Empfänger' ausfüllen.");

    showToast?.("info", "PDF wird serverseitig erzeugt …");

    const r = await fetch(`/api/protocol/${nrSaved}/print`, {
      method: "POST",
      headers: scopedHeaders(item),
      credentials: "include",
      body: JSON.stringify(withOperationalRevision({ recipients, data: item },item)),
    }).then((res) => res.json());

    if (!r?.ok || !r?.fileUrl) throw new Error(r?.error || "PDF-Erzeugung fehlgeschlagen");
    const how = startPdfPrint(r.fileUrl);
    const pages = Number(r?.pages) || recipients.length;
    toastPrintStarted(how, `Druck gestartet (${pages} Seite${pages > 1 ? "n" : ""})`);
    return true;
  };

  // Single-copy print for non-MS roles: calls /print-single (no DuMeBest required)
  // Shows confirm only when printing from task in create mode, and only for non-MS / non-LtStb roles
  const handlePrintSingle = async () => {
    if (printing) return false;
    if (allowDirectPrintInCreateFromTask && !isMeldestelle && !isLtStb) {
      try {
        const confirmMsg = "Sind sie sicher? Änderungen sind nur durch die Meldestelle oder den Leiter des Stabes möglich!";
        if (!window.confirm(confirmMsg)) return false;
      } catch {
        return false;
      }
    }
    setPrintingKind("data");
    setPrinting(true);
    try {
      // Save first to get a valid nr
      const nrSaved = await saveCore();
      if (!nrSaved) {
        showToast?.("error", "Drucken benötigt einen gespeicherten Eintrag.");
        return false;
      }
      setNr(nrSaved);

      // Fetch latest item
      const rItem = await fetch(`/api/protocol/${nrSaved}`, { credentials: "include" }).then(readScopedProtocol);
      const item = rItem?.item;
      if (!item) throw new Error("Datensatz für Druck nicht gefunden");

      showToast?.("info", "PDF wird serverseitig erzeugt …");

      const r = await fetch(`/api/protocol/${nrSaved}/print-single`, {
        method: "POST",
        headers: scopedHeaders(item),
        credentials: "include",
        body: JSON.stringify(withOperationalRevision({ data: item },item)),
      }).then((res) => res.json());

      if (!r?.ok || !r?.fileUrl) throw new Error(r?.error || "PDF-Erzeugung fehlgeschlagen");
      const how = startPdfPrint(r.fileUrl);
      toastPrintStarted(how, "Druck gestartet (1 Kopie)");

      try {
        const rRefetch = await fetch(`/api/protocol/${nrSaved}`, { credentials: "include" }).then(readScopedProtocol);
        if (rRefetch?.ok && rRefetch.item) setServerItem(rRefetch.item);
      } catch {}

      return true;
    } catch (e) {
      showToast?.("error", `Drucken fehlgeschlagen: ${e.message || e}`);
      return false;
    } finally {
      setPrintingKind(null);
      setPrinting(false);
    }
  };

  // Core finalize logic: POST /api/protocol/:nr/finalize, optionally with manualLtStbConfirm
  const doFinalize = async (nrSaved, { manualLtStbConfirm = false } = {}) => {
    const res = await fetch(`/api/protocol/${nrSaved}/finalize`, {
      method: "POST",
      headers: scopedHeaders(),
      credentials: "include",
      body: JSON.stringify(scopedRevision({ manualLtStbConfirm })),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error, status: res.status };
    }
    return { ok: true, data };
  };

  // Called when modal OK button is clicked (MS confirms manual LtStb sign-off)
  const handleFinalizeWithManualConfirm = async () => {
    const nrSaved = finalizeNrRef.current;
    if (!nrSaved) return;
    setErledigtModalOpen(false);
    setErledigtLoading(true);
    try {
      const result = await doFinalize(nrSaved, { manualLtStbConfirm: true });
      if (!result.ok) {
        if (result.error === "FINALIZED") showToast("error", "Meldung ist bereits erledigt.");
        else if (result.error === "NOT_MS") showToast("error", "Nur Meldestelle kann erledigen.");
        else showToast("error", result.error || "Finalisieren fehlgeschlagen");
        return;
      }
      await doPrintRequest(nrSaved);
      navigateToOverview();
    } catch (e) {
      showToast("error", "Fehler: " + (e.message || e));
    } finally {
      setErledigtLoading(false);
      finalizeNrRef.current = null;
    }
  };

  const handleErledigt = async () => {
    if (erledigtLoading || printing) return;
    setErledigtLoading(true);
    try {
      // 1) Save (ensures entry exists and is up-to-date)
      const nrSaved = await saveCore();
      if (!nrSaved) {
        showToast("error", "Speichern fehlgeschlagen – Erledigt abgebrochen.");
        return;
      }
      setNr(nrSaved);

      // 2) Finalize (sets DuMeBest=true, handles confirmation logic)
      const result = await doFinalize(nrSaved);
      if (!result.ok) {
        if (result.error === "CONFIRM_REQUIRED") {
          // Server requires MS confirmation that LtStb manually signed off
          finalizeNrRef.current = nrSaved;
          setErledigtModalOpen(true);
          return; // modal will call handleFinalizeWithManualConfirm
        }
        if (result.error === "FINALIZED") showToast("error", "Meldung ist bereits erledigt.");
        else if (result.error === "NOT_MS") showToast("error", "Nur Meldestelle kann erledigen.");
        else showToast("error", result.error || "Finalisieren fehlgeschlagen");
        return;
      }

      // 3) Print (DuMeBest is now true server-side, so /print will succeed)
      await doPrintRequest(nrSaved);
      navigateToOverview();
    } catch (e) {
      showToast("error", "Erledigt fehlgeschlagen: " + (e.message || e));
    } finally {
      setErledigtLoading(false);
    }
  };

  const handleDiscard = async () => {
    setDiscardDialog((d) => ({ ...d, busy: true, error: "" }));
    try {
      const res = await fetch(`/api/protocol/${nr}/discard`, {
        method: "POST",
        headers: scopedHeaders(),
        credentials: "include",
        body: JSON.stringify(scopedRevision({ reason: discardDialog.reason, paperDecision: discardOnPaper })),
      });
      const data = await readScopedProtocol(res);
      if (!data?.ok) {
        const texts = {
          FINALIZED: "Meldung ist bereits erledigt und kann nicht mehr verworfen werden.",
          DISCARDED: "Meldung ist bereits verworfen.",
          CONFIRM_LOCKED: "Der Leiter des Stabes hat diese Meldung in ESAS bestätigt. Verwerfen kann sie nur er selbst.",
          MAIL_SENDING: "Die E-Mail zu dieser Meldung wird gerade versendet. Bitte in einigen Sekunden erneut versuchen.",
          DISCARD_NOT_ALLOWED: "Keine Berechtigung zum Verwerfen.",
          LOCKED: `Gerade in Bearbeitung durch ${data?.lockedBy || "Unbekannt"}.`,
        };
        throw new Error(texts[data?.error] || data?.error || "Verwerfen fehlgeschlagen");
      }
      if (Number.isSafeInteger(data.item?.revision)) editRevisionRef.current = data.item.revision;
      // Offenen Scan-Entwurf lösen, sonst bliebe er statt des gespeicherten Inhalts stehen. Der Scan bleibt im Scan-Eingang.
      scanIdRef.current = null;
      scanAppliedRef.current = false;
      setScanItem(null);
      setScanApplied(false);
      setScanAiFilled([]);
      setScanAccepted(new Set());
      setServerItem(data.item);
      setReloadCount((n) => n + 1); // nicht gespeicherte Eingaben nicht als verworfenen Inhalt stehen lassen
      setDiscardDialog(null);
      showToast("success", `Meldung NR ${nr} verworfen.`);
      emitSaved(nr);
    } catch (e) {
      setDiscardDialog((d) => d && { ...d, busy: false, error: e.message || String(e) });
    }
  };

  const navigateToOverview = () => {
    if (typeof onRequestClose === "function") {
      onRequestClose();
      return;
    }
    if (taskPrefillNewTab) {
      window.close();
      setTimeout(() => {
        if (!window.closed) {
          window.location.hash = "/protokoll";
        }
      }, 150);
    } else {
      window.location.hash = "/protokoll";
    }
  };

  const emitSaved = (nrSaved) => {
    if (!nrSaved) return;
    if (typeof onSaved === "function") {
      try {
        onSaved(nrSaved);
      } catch {}
    }
  };

  const handleCancel = () => {
    try {
      const maybePromise = lockReleaseRef.current?.();
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.catch(() => {});
      }
    } catch {}
    navigateToOverview();
  };

  // ---- Speichern (FormData + State-Merge) ----
  // Nach erfolgreichem Speichern: eingescannten Meldezettel in der Dateiablage ablegen (Scan-Eingang leeren)
  const saveCore = async () => {
    const savedNr = await saveCoreInner();
    const pendingScan = scanIdRef.current;
    if (savedNr && pendingScan) {
      scanIdRef.current = null;
      setScanItem(null);
      try {
        await completeScan(pendingScan, Number(savedNr));
        showToast("success", "Meldezettel-Scan in der Dateiablage abgelegt.", 3000);
      } catch (e) {
        showToast("error", `Gespeichert – Scan konnte nicht abgelegt werden: ${e.message}`, 6000);
      }
    }
    return savedNr;
  };
  const saveCoreInner = async () => {
    if (!canSave) return nr;
    const fd = formRef.current ? new FormData(formRef.current) : null;
    const snapshot = structuredClone(form);

    // Basis
    snapshot.datum = normDate(fd?.get("datum") || form.datum);
    snapshot.zeit  = normTime(fd?.get("zeit")  || form.zeit);

    // Von (Richtung immer "von")
    const domAnvonName = (fd?.get("anvonName") || form.anvon.name || "").toString();
    snapshot.anvon = { richtung: "von", name: domAnvonName };
    snapshot.prioritaet = !!form.prioritaet;

    // Richtung/Kanal
    const domRichtung = (fd?.get("richtung") || form.uebermittlungsart.richtung || "").toString();
    snapshot.uebermittlungsart.richtung = domRichtung;
    snapshot.uebermittlungsart.kanalNr  = (fd?.get("kanalNr") || form.uebermittlungsart.kanalNr || "").toString();

    // Texte
    snapshot.betreff = String(fd?.get("betreff") ?? form.betreff ?? "").trim();
    snapshot.anmerkungen = String(fd?.get("anmerkungen") ?? form.anmerkungen ?? "").trim();
    snapshot.information   = String(form.information ?? "");
    if (fieldsLocked && canEditOriginal("informationAddition")) {
      const prior = String(serverItem.information ?? "");
      if (!snapshot.information.slice(prior.length).trim()) snapshot.information = prior;
    }
    snapshot.rueckmeldung1 = (fd?.get("rueckmeldung1") || form.rueckmeldung1 || "").toString();
    snapshot.ergehtAnText  = (fd?.get("ergehtAnText")  || form.ergehtAnText  || "").toString();
    const domInfoTyp = fd?.get("infoTyp");
    snapshot.infoTyp       = (domInfoTyp !== null && domInfoTyp !== undefined ? domInfoTyp : (form.infoTyp || "")).toString();
    const snapshotConfirm = snapshot.otherRecipientConfirmation || {};
    if (snapshotConfirm.confirmed) {
      const ts = Number.isFinite(snapshotConfirm.at) ? Number(snapshotConfirm.at) : Number(new Date(snapshotConfirm.at).valueOf());
      snapshot.otherRecipientConfirmation = {
        confirmed: true,
        by: snapshotConfirm.by || null,
        byRole: snapshotConfirm.byRole || null,
        at: Number.isFinite(ts) ? ts : Date.now(),
      };
    } else {
      snapshot.otherRecipientConfirmation = defaultConfirmation();
    }

    // „Ergeht an“ (mehrfach)
    // Kontrollierte Checkboxen: der Formular-State ist maßgeblich; FormData
    // lässt deaktivierte Checkboxen weg und kann dadurch Empfänger verlieren.
    snapshot.ergehtAn = snapshot.ergehtAn.map(v => String(v || "").trim()).filter(Boolean);

    // Maßnahmen
    snapshot.massnahmen = snapshot.massnahmen.map((m, i) => {
      const domDone = m.done;
      const domMassnahme = fd?.get(`m_massnahme_${i}`);
      const domResponsible = fd?.get(`m_verantwortlich_${i}`);
      const defaultResponsible = defaultMeasureResponsible(createdViaWeatherMail, i);
      const responsible = domResponsible ?? m.verantwortlich ?? defaultResponsible ?? "";
      return {
        massnahme:      (domMassnahme   ?? m.massnahme   ?? "").toString(),
        verantwortlich: responsible == null ? "" : responsible.toString(),
        done: !!domDone,
      };
    });

    // S2 save-normalization safety: guarantee S2 in massnahmen for incoming Lage
    if (isIncomingLage(snapshot) && normalize(snapshot.anvon?.name).toUpperCase() !== "S2") {
      snapshot.massnahmen = ensureS2InMassnahmen(snapshot.massnahmen);
    }

    snapshot.zu = typeof zu === "string" ? zu : "";

    snapshot.datum = String(snapshot.datum || "").trim();
    snapshot.zeit = String(snapshot.zeit || "").trim();
    snapshot.infoTyp = String(snapshot.infoTyp || "").trim();
    snapshot.anvon.name = String(snapshot.anvon?.name || "").trim();
    snapshot.anvon.richtung = String(snapshot.anvon?.richtung || "").trim();
    snapshot.uebermittlungsart.richtung = String(snapshot.uebermittlungsart?.richtung || "").trim();
    snapshot.uebermittlungsart.kanalNr = String(snapshot.uebermittlungsart?.kanalNr || "").trim();
    snapshot.ergehtAnText = String(snapshot.ergehtAnText || "").trim();
    if (snapshot.otherRecipientConfirmation.confirmed) {
      snapshot.otherRecipientConfirmation.by = snapshot.otherRecipientConfirmation.by || null;
      snapshot.otherRecipientConfirmation.byRole = snapshot.otherRecipientConfirmation.byRole || null;
      snapshot.otherRecipientConfirmation.at = Number.isFinite(snapshot.otherRecipientConfirmation.at)
        ? Number(snapshot.otherRecipientConfirmation.at)
        : Date.now();
    } else {
      snapshot.otherRecipientConfirmation = defaultConfirmation();
    }

    const validationErrors = {};
    if (!snapshot.datum) validationErrors.datum = true;
    if (!snapshot.zeit) validationErrors.zeit = true;
    if (!snapshot.infoTyp) validationErrors.infoTyp = true;
    if (!snapshot.anvon.name && snapshot.uebermittlungsart.richtung !== "intern") validationErrors.anvonName = true;
    if (!snapshot.uebermittlungsart.richtung) validationErrors.richtung = true;
    if (!String(snapshot.information || "").trim()) validationErrors.information = true;
    const recipientsCheck = [...snapshot.ergehtAn];
    if (snapshot.ergehtAnText) recipientsCheck.push(snapshot.ergehtAnText);
    if (!recipientsCheck.length && snapshot.uebermittlungsart.richtung !== "intern") validationErrors.ergehtAn = true;
    if (snapshot.uebermittlungsart.richtung === "aus" && !String(snapshot.ergehtAnText || "").trim()) {
      validationErrors.ergehtAnText = true;
    }

    if (Object.keys(validationErrors).length) {
      setErrors(validationErrors);
      const focusOrder = ["datum", "zeit", "infoTyp", "anvonName", "richtung", "information", "ergehtAn", "ergehtAnText"];
      const firstKey = focusOrder.find((key) => validationErrors[key]);
      const focusMap = {
        datum: datumRef,
        zeit: zeitRef,
        infoTyp: infoTypInfoRef,
        anvonName: anvonInputRef,
        richtung: richtungEinRef,
        information: informationRef,
        ergehtAn: ergehtAnTextRef,
        ergehtAnText: ergehtAnTextRef,
      };
      const targetRef = focusMap[firstKey];
      if (targetRef?.current) setTimeout(() => targetRef.current?.focus(), 0);
      if (validationErrors.ergehtAnText && Object.keys(validationErrors).length === 1) {
        showToast?.("error", "Bei Ausgang: Externer Empfänger ist ein Pflichtfeld.");
      } else {
        showToast?.("error", "Bitte alle Pflichtfelder ausfüllen.");
      }
      return null;
    }

    // Validate local mandatory fields first; even while the scope is loading,
    // an incomplete form must show its field errors. No network write can
    // pass this mandatory scope check.
    if(!formScopeRef.current)throw new Error("Arbeitsbereich noch nicht geladen.");
    setErrors({});

    // Payload
    const payload = {
      ...snapshot,
      zu: snapshot.zu,
      uebermittlungsart: {
        kanalNr: (snapshot.uebermittlungsart.kanalNr || "").trim(),
        ein: snapshot.uebermittlungsart.richtung === "ein",
        aus: snapshot.uebermittlungsart.richtung === "aus",
        ...(snapshot.uebermittlungsart.richtung === "intern" ? { intern: true } : {}),
      },
      // Direkt kommunizierte Postfachausgänge sind bereits inhaltlich gesperrt.
      // Das Postfach speichert „An: …“; die Von-Normalisierung des Formulars
      // darf beim Abschluss keine nachträgliche Kernfeldänderung erzeugen.
      anvon: directCommText && anvonLocked ? serverItem.anvon
        : !snapshot.anvon.name.trim() ? "" : snapshot.anvon.richtung
          ? `${snapshot.anvon.richtung === "an" ? "An" : "Von"}: ${snapshot.anvon.name}`.trim()
          : snapshot.anvon.name.trim(),
    };

    // Vorschläge pflegen
    try {
      const newAnvon = uniqLimit([payload.anvon, ...(JSON.parse(localStorage.getItem(LS_KEYS.anvon) || "[]"))]);
      const newKanal = uniqLimit([payload.uebermittlungsart.kanalNr, ...(JSON.parse(localStorage.getItem(LS_KEYS.kanal) || "[]"))]);
      const alleVer  = [...snapshot.massnahmen.map(m => m.verantwortlich).filter(Boolean), ...(JSON.parse(localStorage.getItem(LS_KEYS.verantwortlich) || "[]"))];
      const newVer   = uniqLimit(alleVer);
      localStorage.setItem(LS_KEYS.anvon, JSON.stringify(newAnvon));
      localStorage.setItem(LS_KEYS.kanal, JSON.stringify(newKanal));
      localStorage.setItem(LS_KEYS.verantwortlich, JSON.stringify(newVer));
      setSuggAnvon(newAnvon); setSuggKanal(newKanal); setSuggVer(newVer);
    } catch {}

    // API
    if (isEditMode) {
      if (scanItem?.kind === "entry" && scanIdRef.current === scanItem.id) payload.scanId = scanItem.id;
      const r = await fetch(`/api/protocol/${nr}`, {
        method: "PUT",
        headers: scopedHeaders(),
        credentials: "include",
        body: JSON.stringify(scopedRevision(payload)),
      }).then(readScopedProtocol);
      if (!r?.ok) {
        if (r?.error === "FINALIZED" || r?.error === "DISCARDED") {
          // Refetch to update serverItem so UI turns read-only
          try {
            const rRefetch = await fetch(`/api/protocol/${nr}`, { credentials: "include" }).then(readScopedProtocol);
            if (rRefetch?.ok && rRefetch.item) setServerItem(rRefetch.item);
          } catch {}
          throw new Error(`Meldung ist ${r.error === "DISCARDED" ? "verworfen" : "erledigt"} und kann nicht mehr bearbeitet werden.`);
        }
        if (r?.error === "CORE_LOCKED") {
          // Inzwischen gedruckt/bestätigt -> Felder sperren (serverItem neu laden)
          try {
            const rRefetch = await fetch(`/api/protocol/${nr}`, { credentials: "include" }).then(readScopedProtocol);
            if (rRefetch?.ok && rRefetch.item) setServerItem(rRefetch.item);
          } catch {}
          throw new Error("Meldung wurde bereits gedruckt oder bestätigt – Inhalt kann nicht mehr geändert werden.");
        }
        throw new Error(r?.error || "Speichern fehlgeschlagen");
      }
      if(Number.isSafeInteger(r.revision)) editRevisionRef.current=r.revision;
      setNr(r.nr); setId(r.id || id || null); setZu(typeof r.zu === "string" ? r.zu : zu);
      return r.nr;
    } else {
      const headers = {
        ...scopedHeaders(),
        ...(taskOverrideActive ? { [PROTOCOL_TASK_OVERRIDE_HEADER]: "1" } : {}),
      };
      // Include taskId in payload so server can auto-link protocol to task
      if (taskOverrideActive && taskPrefill?.taskId) {
        payload.taskId = taskPrefill.taskId;
      }
      // Idempotenz: gleicher Inhalt => gleiche clientRequestId (auch beim erneuten
      // Speichern nach Fehler/Timeout), geänderter Inhalt => neue ID.
      const sig = JSON.stringify(payload);
      if (!createRequestRef.current.id || createRequestRef.current.sig !== sig) {
        createRequestRef.current = { id: newClientRequestId(), sig };
      }
      const postProtocol = (extra = {}) =>
        fetch("/api/protocol", {
          method: "POST",
          headers,
          credentials: "include",
          body: JSON.stringify({ ...payload, clientRequestId: createRequestRef.current.id, ...extra }),
        }).then(readScopedProtocol);

      let r = await postProtocol();
      if (!r?.ok && r?.error === "DUPLICATE_SUSPECT") {
        const wann = [r.existingDatum, r.existingZeit].filter(Boolean).join(" ");
        let proceed = false;
        try {
          proceed = window.confirm(
            `Eine gleichlautende Meldung wurde bereits als NR ${r.existingNr}${wann ? ` (${wann})` : ""} erfasst.\n\n` +
            "Trotzdem als NEUE Meldung speichern?"
          );
        } catch { proceed = false; }
        if (!proceed) {
          showToast("info", `Nicht gespeichert – Meldung existiert bereits als NR ${r.existingNr}.`, 4000);
          return null;
        }
        r = await postProtocol({ confirmDuplicate: true });
      }
      if (!r?.ok) throw new Error(r?.error || "Speichern fehlgeschlagen");
      createRequestRef.current = { id: null, sig: null }; // nächster Neu-Eintrag bekommt neue ID
      if(Number.isSafeInteger(r.revision)) editRevisionRef.current=r.revision;
      setNr(r.nr); setId(r.id || null); setZu(typeof r.zu === "string" ? r.zu : zu);
      return r.nr;
    }
  };

  const confirmBeforeSave = () => {
    if (!createdViaTask) return true;
    // MS and LtStb never see the confirm dialog
    if (isMeldestelle || isLtStb) return true;
    try {
      return window.confirm("Sind sie sicher? Änderungen sind nur durch die Meldestelle oder den Leiter des Stabes möglich!");
    } catch {
      return true;
    }
  };

  // Sperre sofort setzen (Ref) – verhindert zwei parallele Speichervorgänge,
  // egal ob durch Doppelklick, Klick + Tastenkürzel oder Enter + Klick ausgelöst.
  const beginSave = () => {
    if (savingRef.current) return false;
    savingRef.current = true;
    setSaving(true);
    return true;
  };
  const endSave = () => {
    savingRef.current = false;
    setSaving(false);
  };

  const handleSaveClose = async () => {
    if (!canSave) { showModificationDenied(); return; }
    if (savingRef.current) return;
    if (!confirmBeforeSave()) return;
    if (!beginSave()) return;
    try {
      const nrSaved = await saveCore();
      if (nrSaved) {
        emitSaved(nrSaved);
        navigateToOverview();
      }
    } catch (e) {
      showToast("error", "Fehler beim Speichern: " + e.message, 4000);
    } finally {
      endSave();
    }
  };

  const handleSaveNew = async () => {
    if (!canSave) { showModificationDenied(); return; }
    if (savingRef.current) return;
    if (!confirmBeforeSave()) return;
    if (!beginSave()) return;
    try {
      const nrSaved = await saveCore();
      if (nrSaved) {
        if (typeof onSaveNew === "function") {
          // Modal-Kontext: Aufrufer definiert was nach Speichern/Neu passiert
          emitSaved(nrSaved);
          onSaveNew(nrSaved);
        } else {
          // Immer Formular leeren — closeAfterSave gilt nur für handleSaveClose
          showToast("success", `Gespeichert (NR ${nrSaved}) – neuer Eintrag`);
          // Keep the captured workspace for the next blank form; nr may stay null.
          // A later workspace change is still rejected by the scoped server write.
          editRevisionRef.current=null;
          setForm(initialForm()); setErrors({}); setNr(null); setId(null); setZu("");
          setTimeout(() => infoTypInfoRef.current?.focus(), 0); // Erstfokus nach Neu
        }
      }
    } catch (e) {
      showToast("error", "Fehler beim Speichern: " + e.message, 4000);
    } finally { endSave(); }
  };

  // ---- Aufgabe aus Maßnahme anlegen (LtStb / S3-Fallback) -------------------
  const canCreateTaskFromMeasure = useMemo(() => {
    const isLtStb = userRoleIds.has("LTSTB") || userRoleIds.has("LTSTBSTV");
    if (isLtStb) return true;
    return userRoleIds.has("S3") && !ltStbOnline;
  }, [userRoleIds, ltStbOnline]);

  // Priorität darf LtStb/LtStbStv immer ändern, S3 wenn LtStb nicht online
  const canEditPrioritaet = useMemo(() => {
    if (userRoleIds.has("LTSTB") || userRoleIds.has("LTSTBSTV")) return true;
    return userRoleIds.has("S3") && !ltStbOnline;
  }, [userRoleIds, ltStbOnline]);

  // Save without closing/navigating – used by createTaskFromMeasure
  const saveForTaskCreation = async () => {
    if (!canModify) { showModificationDenied(); return null; }
    if (savingRef.current) return null;
    if (!confirmBeforeSave()) return null;
    if (!beginSave()) return null;
    try {
      const nrSaved = await saveCore();
      if (nrSaved) {
        showToast("success", `Gespeichert (NR ${nrSaved})`);
      }
      return nrSaved;
    } catch (e) {
      showToast("error", "Fehler beim Speichern: " + e.message, 4000);
      return null;
    } finally {
      endSave();
    }
  };

  const createTaskFromMeasure = async (index) => {
    if (saving || creatingTask) return;
    const row = form.massnahmen?.[index];
    if (!row) return;
    const massnahmeText = normalize(row.massnahme);
    const targetRole = normalize(row.verantwortlich);
    if (!massnahmeText || !targetRole) {
      showToast?.("error", "Maßnahme und Verantwortlich müssen ausgefüllt sein.");
      return;
    }
    if (!canCreateTaskFromMeasure) {
      showToast?.("error", "Keine Berechtigung (nur LtStb oder S3 bei Abwesenheit des LtStb).");
      return;
    }
    // Always save first to persist current changes and ensure nr exists
    const savedNr = await saveForTaskCreation();
    if (!savedNr) return; // validation failed or save error – abort
    setCreatingTask(true);
    try {
      const res = await fetch("/api/aufgaben/ensure", {
        method: "POST",
        headers: scopedHeaders(),
        credentials: "include",
        body: JSON.stringify({ protoNr: savedNr, roleId: targetRole, text: massnahmeText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Fehler ${res.status}`);
      if (data.created) {
        showToast?.("success", `Aufgabe für ${targetRole} angelegt.`);
      } else {
        showToast?.("info", `Aufgabe für ${targetRole} existiert bereits.`);
      }
    } catch (e) {
      showToast?.("error", `Aufgabe anlegen fehlgeschlagen: ${e.message}`);
    } finally {
      setCreatingTask(false);
    }
  };

  // Fallback am <form>
  const onFormKeyDown = (e) => {
    const key = (e.key || "").toLowerCase();
    const isCtrl = e.ctrlKey || e.metaKey;
    if (e.repeat) return;
    if (isCtrl && !e.shiftKey && key === "s") { e.preventDefault(); e.stopPropagation(); handleSaveClose(); }
    else if (isCtrl && ((e.shiftKey && key === "s") || key === "enter")) { e.preventDefault(); e.stopPropagation(); handleSaveNew(); }
  };
  const onSubmit = (e) => { e.preventDefault(); if (!canSave) { showModificationDenied(); return; } handleSaveClose(); };

  if (loading) return <div className="p-4">Lade…</div>;

  // „Alle“-Checkbox (in Tabreihenfolge)
  const allSelected = ERGEHT_OPTIONS.every((k) => form.ergehtAn.includes(k));
  const toggleAll = (checked) => {
    if (!canModify) return;
    clearError("ergehtAn");
    set("ergehtAn", checked ? [...ERGEHT_OPTIONS] : []);
  };

  return (
    <div className="protokoll-page-wrapper mx-auto w-full max-w-[1100px] relative">
      {/* Sticky Actionbar */}
      <div className="prot-actionbar sticky top-0 z-30 -mx-2 md:mx-0 px-2 md:px-0">
        <div className="bg-white/95 backdrop-blur border-b rounded-t-xl px-3 py-2 flex items-center justify-between shadow-sm">
          <div className="text-sm font-semibold flex items-center gap-2">
            {simulationActive && <SimulationActiveIcon className="h-5 w-5" />}
            <span>
              {isEditMode
                ? `Protokoll – Bearbeiten (NR ${nr ?? "—"}${zu ? ` · ZU ${zu}` : ""})`
                : "Protokoll – Neuer Eintrag"}
            </span>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={handleCancel} className="header-btn !bg-gradient-to-br !from-slate-500 !to-slate-600" title="Maske schließen und zur Übersicht wechseln (ESC)">Abbrechen</button>
            {effectiveCanEdit && !s3BlockedByLtStb && <><button type="button" onClick={handleSaveNew} disabled={saving || !canSave} className="header-btn disabled:opacity-60" title="Speichern und neue Maske (Strg+Shift+S oder Strg+Enter)">Speichern/Neu</button>
            <button type="button" onClick={handleSaveClose} disabled={saving || !canSave} className="header-btn disabled:opacity-60" title="Speichern und schließen (Strg+S)">{saving ? "Speichern…" : "Speichern"}</button></>}
            {(effectiveCanEdit || canPrintAsTaskCreator || (isEditMode && nr != null && !isMeldestelle)) && <button
              type="button"
              onClick={isMeldestelle && msPrintMode !== "single" ? handlePrint : handlePrintSingle}
              disabled={printDisabled}
              className="header-btn disabled:opacity-60"
              title={printDisabledReason}
            >
              {printing && printingKind === "data"
                ? "Drucken…"
                : isMeldestelle && msPrintMode !== "single" ? "Drucken" : "Drucken (1 Kopie)"}
            </button>}
            {canDiscard && (
              <button
                type="button"
                onClick={() => setDiscardDialog({ reason: "", busy: false, error: "" })}
                disabled={!!discardBlockedReason || saving || printing || erledigtLoading}
                className="header-btn !bg-gradient-to-br !from-red-600 !to-red-700 disabled:opacity-60"
                title={discardBlockedReason || "Meldung verwerfen: Sie bleibt erhalten, wird aber vollständig gesperrt"}
              >
                Verwerfen
              </button>
            )}
            {serverItem?.id && serverItem?.nr > 0 && !discardNote && <EtbTransferButton className="header-btn" reference={{gz:serverItem.nr,gzId:serverItem.id,label:"GZ "+serverItem.nr,prefill:protocolEtbPrefill(form)}} />}
            {isAdmin && (
              <button
                type="button"
                onClick={handlePrintBlank}
                disabled={printing}
                className="header-btn disabled:opacity-60"
                title="Leeres Formular drucken"
              >
                {printing && printingKind === "blank" ? "Drucken…" : "Leer drucken"}
              </button>
            )}
            {isMeldestelle && canEdit && (
              <button
                type="button"
                onClick={handleErledigt}
                disabled={
                  printing ||
                  erledigtLoading ||
                  !!discardNote ||
                  serverItem?.DuMeBest === true
                }
                className="header-btn !bg-gradient-to-br !from-emerald-600 !to-emerald-700 disabled:opacity-60"
                title={
                  discardNote ? "Verworfene Meldung" : serverItem?.DuMeBest === true
                    ? "Bereits erledigt"
                    : "Als Meldestelle erledigt markieren (druckt automatisch)"
                }
              >
                {erledigtLoading ? "Erledigt…" : "Erledigt"}
              </button>
            )}
          </div>
        </div>
      </div>

      {taskPrefill && (
        <div className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border border-sky-300 bg-sky-50 text-sky-900 text-sm">
          Meldung aus Aufgabe vorbereitet{taskPrefill?.title ? `: ${taskPrefill.title}` : ""}.
        </div>
      )}

      {lockedByOtherUser && lockBlockedInfoText && (
        <div className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border border-amber-300 bg-amber-50 text-amber-900 text-sm">
          {lockBlockedInfoText} – Änderungen sind derzeit gesperrt.
        </div>
      )}

      {awaitingConfirmationInfoText && (
        <div className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border border-amber-300 bg-amber-50 text-amber-900 text-sm">
          {awaitingConfirmationInfoText}
        </div>
      )}

      {lockedByOtherRole && lockInfoText && !discardNote && !serverItem?.DuMeBest && (
        <div className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border border-amber-300 bg-amber-50 text-amber-900 text-sm">
          {lockInfoText} – Änderungen nur durch diese Rolle möglich.
        </div>
      )}

      {discardNote && (
        <div role="status" data-testid="discarded-banner" className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border-2 border-red-600 bg-red-50 text-red-900 text-sm">
          <strong className="tracking-wide">VERWORFEN</strong> – {discardNote}
          <div>Die Meldung bleibt erhalten, ist aber vollständig gesperrt.</div>
        </div>
      )}

      {serverItem?.DuMeBest && (
        <div className="mx-2 md:mx-0 mt-3 px-3 py-2 rounded border border-emerald-300 bg-emerald-50 text-emerald-900 text-sm">
          Diese Meldung wurde durch die Meldestelle als erledigt markiert und kann nicht mehr bearbeitet werden.
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed right-3 top-3 z-40">
          <div className={"px-3 py-2 rounded shadow text-white " + (toast.type === "success" ? "bg-emerald-600" : toast.type === "error" ? "bg-rose-600" : "bg-slate-600")}>
            <div className="flex items-center gap-3">
              <span>{toast.text}</span>
              <button className="opacity-80 hover:opacity-100" onClick={() => setToast(null)} title="Meldung schließen">✕</button>
            </div>
          </div>
        </div>
      )}

      {/* ➕ Lokales Print-CSS */}
      <style>{`
        @media print {
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .prot-actionbar { display: none !important; }
          html, body { margin: 0 !important; }
          @page { size: A4; margin: 12mm; }
        }
      `}</style>

      {scanItem && <ScanReferencePanel item={scanItem} applied={scanApplied ? scanCheckboxSummary(form,scanItem.prefill) : []} aiFilled={scanAiFilled}
        suggestions={scanItem.ai?.suggestions || {}}
        existingInformation={serverItem?.information ?? form.information} canEditOriginal={canEditOriginal}
        accepted={scanAccepted} isSuggestionMatched={isScanSuggestionMatched} onUseSuggestion={canModify && scanApplied ? applyScanSuggestion : null} onRetryAi={retryScanAiNow} />}

      {/* Formular */}
      <form ref={formRef} onKeyDown={onFormKeyDown} onSubmit={onSubmit} className={`relative bg-white border-2 rounded-b-xl overflow-hidden shadow ${discardNote ? "border-red-600" : ""}`}>
        {discardNote && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 z-10 -rotate-12 text-center text-7xl font-black tracking-widest text-red-600/30">VERWORFEN</div>}
        <fieldset disabled={!canSave} className="contents">
          <div className="grid grid-cols-12">
          {/* Kopf */}
          <div className="col-span-9 px-6 py-4 border-b-2">
            <div className="text-3xl font-extrabold tracking-wide">MELDUNG/INFORMATION</div>
          </div>
          <div className="col-span-3 border-l-2">
            <div className="grid grid-cols-2">
              <div className="border-b-2">
                <div className="px-2 py-1 text-[10px] text-gray-600 border-b-2">PROTOKOLL-NR</div>
                <div className="px-2 py-1.5 text-center text-xl font-bold">{nr ?? "—"}</div>
              </div>
              <div className="border-l-2 border-b-2">
                <div className="px-2 py-1 text-[10px] text-gray-600 border-b-2">ZU</div>
                <div className="px-2 py-1">
                  <select
                    value={zu}
                    onChange={e => setZu(e.target.value)}
                    disabled={zuOptionsLoading || !canModify}
                    className="border rounded px-1 h-7 text-sm w-full text-center"
                    title="Verknüpfte Protokollnummer (nur bereits vergebene)"
                  >
                    <option value="">—</option>
                    {zuOptions.map(opt => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                    {zu && !zuOptions.includes(zu) && (
                      <option value={zu}>{zu}</option>
                    )}
                  </select>
                  {zuOptionsLoading && (
                    <div className="text-[10px] text-gray-400 text-center mt-0.5">lädt…</div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Datum/Uhrzeit + Typ (6/3/3) */}
          <div className="col-span-12 border-y-2 p-2">
            <div className="grid grid-cols-12 gap-0">
              {/* Datum */}
              <div className="col-span-6 border-r-2 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Datum</div>
                <input
                  ref={datumRef}
                  name="datum" type="text"
                  className={`border rounded px-2 h-6 text-[13px] w-full ${errors.datum ? "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500" : ""}${fieldsLocked ? " bg-gray-50 cursor-default" : ""}`}
                  placeholder="yyyy-mm-dd"
                  value={form.datum}
                  onChange={(e) => { if (!fieldsLocked) { clearError("datum"); set("datum", e.target.value); } }}
                  onBlur={(e) => { if (!fieldsLocked) set("datum", normDate(e.target.value)); }}
                  readOnly={fieldsLocked}
                  title={fieldsLocked ? "Datum nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : "Datum (auch 101025 oder 10.10.2025 möglich)"}
                />
              </div>
              {/* Uhrzeit */}
              <div className="col-span-3 border-r-2 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Uhrzeit</div>
                <input
                  ref={zeitRef}
                  name="zeit" type="text"
                  className={`border rounded px-2 h-6 text-[13px] w-full ${errors.zeit ? "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500" : ""}${fieldsLocked ? " bg-gray-50 cursor-default" : ""}`}
                  placeholder="hh:mm"
                  value={form.zeit}
                  onChange={(e) => { if (!fieldsLocked) { clearError("zeit"); set("zeit", e.target.value); } }}
                  onBlur={(e) => { if (!fieldsLocked) set("zeit", normTime(e.target.value)); }}
                  readOnly={fieldsLocked}
                  title={fieldsLocked ? "Uhrzeit nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : "Uhrzeit (915, 09:15 oder 0915 möglich)"}
                />
              </div>
              {/* Typ → exakt über Richtung */}
              <div className="col-span-3 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Typ</div>
                <div className={`grid grid-cols-3 gap-x-4 h-6 items-center text-[13px] ${errors.infoTyp ? "outline outline-2 outline-red-500 rounded-md" : ""}${fieldsLocked ? " opacity-60" : ""}`}>
                  <label className="inline-flex items-center gap-1.5" title={fieldsLocked ? "Typ nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : ""}>
                    <input
                      ref={infoTypInfoRef}
                      type="radio" name="infoTyp" value="Information" required
                      checked={form.infoTyp === "Information"}
                      onChange={() => { if (!fieldsLocked) { clearError("infoTyp"); set("infoTyp", "Information"); } }}
                      disabled={fieldsLocked}
                    />
                    <span>Info</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5" title={fieldsLocked ? "Typ nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : ""}>
                    <input
                      type="radio" name="infoTyp" value="Auftrag"
                      checked={form.infoTyp === "Auftrag"}
                      onChange={() => { if (!fieldsLocked) { clearError("infoTyp"); set("infoTyp", "Auftrag"); } }}
                      disabled={fieldsLocked}
                    />
                    <span>Auftrag</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5" title={fieldsLocked ? "Typ nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : ""}>
                    <input
                      type="radio" name="infoTyp" value="Lagemeldung"
                      checked={form.infoTyp === "Lagemeldung"}
                      onChange={() => { if (!fieldsLocked) { clearError("infoTyp"); set("infoTyp", "Lagemeldung"); } }}
                      disabled={fieldsLocked}
                    />
                    <span>Lage</span>
                  </label>
                </div>
              </div>

            </div>
          </div>

          {/* An/Von – Kanal – Richtung (6/3/3), Richtung unter Typ */}
          <div className="col-span-12 border-y-2 p-2">
            <div className="grid grid-cols-12 gap-0 items-end">
              {/* Von */}
              <div className="col-span-6 border-r-2 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Von</div>
                <div className="flex items-center gap-2.5">
                  <input
                    ref={anvonInputRef}
                    name="anvonName"
                    className={`border rounded px-2 h-6 text-[13px] w-full flex-1 ${errors.anvonName ?
                    "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500" : ""}${anvonLocked ? " bg-gray-50 cursor-default" : ""}`}
                    placeholder="Name / Stelle"
                    list="dl-anvon"
                    value={form.anvon.name}
                    onChange={(e) => {
                      if (!anvonLocked) { clearError("anvonName"); set(["anvon","name"], e.target.value); }
                    }}
                    title={anvonLocked ? "Von-Feld nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : "Name / Stelle der meldenden Person oder Stelle"}
                    readOnly={anvonLocked || !canModify}
                  />
                  <label
                    className={`inline-flex items-center gap-2 pl-2 shrink-0 text-[13px] font-semibold text-orange-600 ${(!canEditPrioritaet && isEditMode) ? "opacity-60 cursor-default" : "cursor-pointer"}`}
                    title={
                      !canEditPrioritaet && isEditMode
                        ? "Priorität kann nur durch LtStb geändert werden"
                        : "Eintrag als Priorität markieren – wird in der Übersicht oben angezeigt"
                    }
                  >
                    <input
                      type="checkbox"
                      name="prioritaet"
                      checked={!!form.prioritaet}
                      onChange={(e) => {
                        if (canEditPrioritaet || !isEditMode) set("prioritaet", e.target.checked);
                      }}
                      disabled={(!canEditPrioritaet && isEditMode) || !canModify}
                      className="w-4 h-4 accent-orange-500"
                    />
                    <span>Priorität</span>
                  </label>
                </div>
                <datalist id="dl-anvon">{suggAnvon.map((v) => <option key={v} value={v} />)}</datalist>
              </div>

              {/* Kanal */}
              <div className="col-span-3 border-r-2 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Kanal</div>
                <input
                  name="kanalNr"
                  className={`border rounded px-2 h-6 text-[13px] w-full${kanalLocked ? " bg-gray-50 cursor-default" : ""}`}
                  list="dl-kanal"
                  value={form.uebermittlungsart.kanalNr}
                  onChange={(e) => { if (!kanalLocked) set(["uebermittlungsart","kanalNr"], e.target.value); }}
                  readOnly={kanalLocked}
                  title={kanalLocked ? "Kanal nach dem Speichern gesperrt (Meldestelle: leeren Kanal bis „Erledigt“ ergänzen)" : "z. B. Funkkanal, Telefonnummer, E-Mail-Kürzel …"}
                />
                <datalist id="dl-kanal">{suggKanal.map((v) => <option key={v} value={v} />)}</datalist>
              </div>

              {/* Richtung → exakt unter „Typ“ */}
              <div className="col-span-3 p-2">
                <div className="text-[11px] text-gray-600 mb-1">Richtung</div>
                <div className={`grid grid-cols-3 gap-x-2 min-h-6 items-center text-[13px] ${errors.richtung ? "outline outline-2 outline-red-500 rounded-md" : ""}${fieldsLocked ? " opacity-60" : ""}`}>
                  <label className="inline-flex items-center gap-1.5" title={fieldsLocked ? "Richtung nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : "Meldung wurde empfangen"}>
                    <input
                      ref={richtungEinRef}
                      type="radio" name="richtung" value="ein"
                      checked={form.uebermittlungsart.richtung === "ein"}
                      onChange={() => { if (!fieldsLocked) { clearError("richtung"); set(["uebermittlungsart","richtung"], "ein"); } }}
                      disabled={fieldsLocked}
                    />
                    <span>Eingang</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5" title={fieldsLocked ? "Richtung nach dem Speichern gesperrt (Meldestelle: bis zum 1. Druck bzw. bis zur Bestätigung änderbar)" : "Meldung wurde gesendet"}>
                    <input
                      type="radio" name="richtung" value="aus"
                      checked={form.uebermittlungsart.richtung === "aus"}
                      onChange={() => { if (!fieldsLocked) { clearError("richtung"); set(["uebermittlungsart","richtung"], "aus"); } }}
                      disabled={fieldsLocked}
                    />
                    <span>Ausgang</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input type="radio" name="richtung" value="intern" checked={form.uebermittlungsart.richtung === "intern"} disabled={fieldsLocked}
                      onChange={() => { if (!fieldsLocked) { clearError("richtung"); set(["uebermittlungsart","richtung"], "intern"); } }} />
                    <span>Intern</span>
                  </label>
                </div>
              </div>
            </div>
          </div>

          <div className="col-span-12 p-2 border-t-2">
            <label className="block text-xs text-gray-600" htmlFor="gz-betreff">Betreff (Geschäftsbuch)</label>
            <input id="gz-betreff" name="betreff" className="border rounded px-2 h-9 w-full" value={form.betreff || ""} readOnly={fieldsLocked}
              onChange={e => set("betreff", e.target.value)} placeholder="Kurze Bezeichnung; sonst wird der Beginn des Meldungstextes verwendet" />
            <p className="text-xs text-gray-600 mt-2">Weiterleitung und Bearbeitungsverantwortliche werden aus „ergeht an“ und den Maßnahmen ins Geschäftsbuch übernommen.</p>
            {form.anmerkungen && <div className="mt-2 text-sm whitespace-pre-wrap"><span className="font-medium">Bisherige Anmerkungen: </span>{form.anmerkungen}</div>}
          </div>
          {/* Information/Auftrag */}
          <div className="col-span-12 border-y-2 p-2">
            <div className="text-[11px] text-gray-600 mb-1">Information/Auftrag</div>
            <ThesaurusTextarea
              ref={informationRef}
              speech
              name="information"
              className={`border rounded px-2 py-2 w-full min-h-[420px] md:min-h-[520px] text-[15px] leading-relaxed ${errors.information ?
              "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500" : ""}${informationLocked ? " bg-gray-50 cursor-default" : ""}`}
              value={form.information}
              onChange={(e) => {
                if (informationLocked) return;
                const next = fieldsLocked ? editScanInformation(serverItem?.information, e.target.value) : e.target.value;
                if (next !== null) { clearError("information"); set("information", next); }
              }}
              readOnly={informationLocked}
              title={informationLocked ? "Inhalt nach dem Speichern gesperrt – kann nicht mehr bearbeitet werden" : (fieldsLocked ? "Nur neue Ergänzung unter dem bisherigen Meldungstext bearbeiten" : "Sachverhalt / Meldetext")}
            />
          </div>

          {/* Rückmeldungen untereinander */}
          <div className="col-span-12 border-t-2 p-2">
            <div className="text-xs text-gray-600 mb-1">Rückmeldung 1</div>
            <input
              name="rueckmeldung1"
              disabled={msChannelOnly}
              className="border rounded px-2 h-9 w-full"
              value={form.rueckmeldung1}
              onChange={(e) => set("rueckmeldung1", e.target.value)}
              title="erste Rückmeldung"
            />
          </div>
          {/* ergeht an */}
          <div className="col-span-12 border-t-2 p-2">
            <div className="text-xs text-gray-600 mb-2">ergeht an:</div>
            <div className={`flex flex-wrap items-center gap-3 rounded-md ${errors.ergehtAn ? "ring-2 ring-red-500" : ""}`}>
              {/* Alle */}
              <label className="inline-flex items-center gap-2 mr-3 text-sm" title="Alle Empfänger auswählen / abwählen">
                <input type="checkbox" checked={allSelected} onChange={(e) => toggleAll(e.target.checked)} disabled={!canModify} />
                <span>Alle</span>
              </label>

              {/* Einzelne */}
              {ERGEHT_OPTIONS.map((key) => (
                <label key={key} className="inline-flex items-center gap-2 mr-3 text-sm">
                  <input
                    tabIndex={-1}
                    type="checkbox"
                    name="ergehtAn"
                    value={key}
                    checked={form.ergehtAn.includes(key)}
                    onChange={() => {
                      clearError("ergehtAn");
                      const s = new Set(form.ergehtAn);
                      s.has(key) ? s.delete(key) : s.add(key);
                      set("ergehtAn", [...s]);
                    }}
                    disabled={!canModify}
                    title={`Empfänger ${key} ${form.ergehtAn.includes(key) ? "entfernen" : "hinzufügen"}`}
                  />
                  <span>{key}</span>
                </label>
              ))}

              <span className="ml-2 text-xs text-gray-600 shrink-0">
                Externer Empfänger:
                {form.uebermittlungsart.richtung === "aus" && (
                  <span className="text-red-500 ml-0.5" title="Pflichtfeld bei Ausgang">*</span>
                )}
              </span>
              <input
                ref={ergehtAnTextRef}
                name="ergehtAnText"
                className={`border rounded px-2 h-9 flex-1 min-w-0 ${
                  errors.ergehtAn || errors.ergehtAnText
                    ? "border-red-500 focus:border-red-500 focus:ring-1 focus:ring-red-500"
                    : ""
                }`}
                value={form.ergehtAnText}
                onChange={(e) => {
                  clearError("ergehtAn");
                  clearError("ergehtAnText");
                  set("ergehtAnText", e.target.value);
                }}
                placeholder={form.uebermittlungsart.richtung === "aus" ? "Pflichtfeld bei Ausgang" : "Name/Gruppe"}
                readOnly={!canModify}
              />
            </div>
          </div>

          {/* Maßnahmen */}
          <div className="col-span-12 border-t-2">
            <div className="grid grid-cols-12 bg-gray-50 border-b-2">
              <div className="col-span-6 p-2 font-semibold border-r">Maßnahme</div>
              <div className="col-span-5 p-2 font-semibold border-r">Verantwortlich</div>
              <div className="col-span-1 p-2 font-semibold text-center">Erledigt</div>
            </div>
            {form.massnahmen.map((m, i) => (
              <div
                key={i}
                className="grid grid-cols-12 border-t"
              >
                <div className="col-span-6 p-2 border-r">
                  <input
                    name={`m_massnahme_${i}`}
                    disabled={msChannelOnly}
                    className="w-full border rounded px-2 h-9"
                    value={m.massnahme}
                    onChange={(e) => {
                      const arr = [...form.massnahmen];
                      arr[i] = { ...m, massnahme: e.target.value };
                      set("massnahmen", arr);
                    }}
                    title={`Maßnahme ${i + 1}`}
                  />
                </div>
<div className="col-span-5 p-2 border-r">
  <div className="flex items-center gap-2">
    <input
      name={`m_verantwortlich_${i}`}
      disabled={msChannelOnly}
      className="w-full border rounded px-2 h-9"
      list="dl-ver"
      value={m.verantwortlich}
      onChange={(e) => {
        const arr = [...form.massnahmen];
        arr[i] = { ...m, verantwortlich: e.target.value };
        set("massnahmen", arr);
      }}
      title={`Verantwortlich ${i + 1}`}
    />
    {canCreateTaskFromMeasure && (
      <button
        type="button"
        className="px-2 h-9 text-xs rounded border bg-white hover:bg-gray-50 disabled:opacity-40"
        title="Aufgabe anlegen"
        onClick={() => createTaskFromMeasure(i)}
        disabled={msChannelOnly || creatingTask || saving || !normalize(m.massnahme) || !normalize(m.verantwortlich)}
      >
        →
      </button>
    )}
  </div>
</div>

                <div className="col-span-1 p-2 flex items-center justify-center">
                  <input
                    tabIndex={-1}
                    type="checkbox"
                    name={`m_done_${i}`}
                    disabled={msChannelOnly}
                    value="1"
                    checked={!!m.done}
                    onChange={(e) => {
                      const arr = [...form.massnahmen];
                      arr[i] = { ...m, done: e.target.checked };
                      set("massnahmen", arr);
                    }}
                    title="Erledigt umschalten"
                  />
                </div>
              </div>
            ))}
            <datalist id="dl-ver">{suggVer.map((v) => <option key={v} value={v} />)}</datalist>
          </div>

          <div className="col-span-12 border-t-2 p-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {showConfirmationControl ? (
                <>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={entryConfirmed}
                      onChange={(e) => handleConfirmationToggle(e.target.checked)}
                      disabled={!canEdit || !canToggleConfirmation}
                      title={confirmationToggleTitle}
                    />
                    <span>bestätigt:</span>
                  </label>
                  {entryConfirmed && confirmationDisplayLines.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-red-600">
                      {confirmationDisplayLines.map((line, idx) => (
                        <span key={idx} className={idx === 0 ? "text-sm font-semibold" : undefined}>
                          {line}
                        </span>
                      ))}
                    </div>
                  )}
                  {/* MS manual LtStb confirmation (shown when no otherRecipientConfirmation) */}
                  {!entryConfirmed && msManualConfirmText && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-700">
                      <span className="font-semibold">{msManualConfirmText}</span>
                    </div>
                  )}
                  {/* Direkt durch Stabsstelle kommuniziert (E-Mail oder Eingang der Stabsstelle) */}
                  {!entryConfirmed && !msManualConfirmText && directCommText && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-700">
                      <span className="font-semibold">{directCommText}</span>
                    </div>
                  )}
                </>
              ) : entryConfirmed && confirmationDisplayLines.length > 0 ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-red-600 text-xs">
                  {confirmationDisplayLines.map((line, idx) => (
                    <span key={idx} className={idx === 0 ? "font-semibold" : undefined}>
                      {line}
                    </span>
                  ))}
                </div>
              ) : msManualConfirmText ? (
                /* MS manual LtStb confirmation (non-confirm-role view) */
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-700">
                  <span className="font-semibold">{msManualConfirmText}</span>
                </div>
              ) : directCommText ? (
                /* Direkt durch Stabsstelle kommuniziert (E-Mail oder Eingang der Stabsstelle) */
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-emerald-700">
                  <span className="font-semibold">{directCommText}</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
                  <span className="font-medium text-gray-700">{DEFAULT_CONFIRM_ROLE_TEXT}</span>
                  <span>Bestätigung nur durch berechtigte Rolle möglich</span>
                </div>
              )}
            </div>
          </div>
          </div>

          {/* Unsichtbarer Submit (Enter) */}
          <button type="submit" className="hidden">submit</button>
        </fieldset>
      </form>

      {discardDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" role="dialog" aria-modal="true" aria-labelledby="discard-title">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 flex flex-col gap-3 text-sm text-gray-800">
            <h3 id="discard-title" className="text-lg font-semibold">Meldung NR {nr} verwerfen?</h3>
            {discardOnPaper && <p>Die Meldestelle bestätigt, dass der Leiter des Stabes diese Meldung am Ausdruck verworfen hat und das originale Meldungsformular dem Archiv beiliegt.</p>}
            <p>Die Meldung wird nicht gelöscht. Sie wird als „VERWORFEN“ gekennzeichnet und vollständig gesperrt. Das lässt sich nicht rückgängig machen. Nicht gespeicherte Änderungen gehen verloren, bereits angelegte Aufgaben bleiben bestehen.</p>
            <label className="flex flex-col gap-1">
              Grund (optional)
              <textarea className="border rounded px-2 py-1" rows={2} maxLength={500} value={discardDialog.reason} disabled={discardDialog.busy}
                onChange={(e) => setDiscardDialog((d) => ({ ...d, reason: e.target.value }))} />
            </label>
            {discardDialog.error && <p role="alert" className="text-red-700">{discardDialog.error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" className="px-4 py-2 rounded border hover:bg-gray-50" onClick={() => setDiscardDialog(null)} disabled={discardDialog.busy}>Abbrechen</button>
              <button type="button" className="px-4 py-2 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50" onClick={handleDiscard} disabled={discardDialog.busy}>
                {discardDialog.busy ? "Bitte warten…" : "Meldung verwerfen"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Erledigt-Bestätigungsmodal (Ausgehende Meldung ohne LtStb-Bestätigung via otherRecipientConfirmation) */}
      {erledigtModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6 flex flex-col gap-4">
            <p className="text-sm text-gray-800 leading-relaxed">
              Die Meldestelle bestätigt, dass diese Meldung bereits durch LtStb manuell abgezeichnet wurde und das originale Meldungsformular dem Archiv beiliegt!
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                className="px-4 py-2 rounded border hover:bg-gray-50 text-sm"
                onClick={() => { setErledigtModalOpen(false); finalizeNrRef.current = null; }}
                disabled={erledigtLoading}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="px-4 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 text-sm"
                onClick={handleFinalizeWithManualConfirm}
                disabled={erledigtLoading}
              >
                {erledigtLoading ? "Bitte warten…" : "Ok"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
