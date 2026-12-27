import { attachOperationalScope, operationalHeaders, newLifecycleRequestId } from "../utils/operationalScope.js";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import {hasRole} from "../auth/roleUtils.js";
import BBoxPickerModal from "../components/BBoxPickerModal.jsx";
import {
  getLastChangeInfo,
  loadSeenEntries,
  resolveSeenStorageKey,
  updateSeenEntry,
} from "../utils/protokollSeen.js";
import { requiresOtherRecipientConfirmation, directCommunicationText, isDiscarded, discardedText } from "../utils/protocolRecipients.js";
import { DEFAULT_SORT, normalizeSort, nextSort, isDefaultSort, sortProtocols } from "../utils/protokollSort.js";
import { filterProtocols } from "../utils/protokollFilter.js";
import { useProtocolLive } from "../utils/useProtocolLive.js";

const TOKEN_SEPARATOR = "||";
const DONE_TOKEN_PREFIX = "done:";

function normalizeNameValue(value) {
  if (value == null) return "";
  try {
    return String(value)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return String(value)
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }
}

function short200NoBreak(s) {
  if (!s) return "";
  const t = s.replace(/\s+/g, " ").trim(); // linefeeds + doppelte Spaces entfernen
  return t.length > 200 ? t.slice(0, 200) + "…" : t;
}

function describeHistoryPath(path) {
  const p = String(path || "");

  if (p === "information" || p.startsWith("information.")) return "Information";
  if (p === "rueckmeldung1" || p.startsWith("rueckmeldung1.")) return "Rückmeldung";
  if (p === "lagebericht" || p.startsWith("lagebericht.")) return "Lagebericht";
  if (p.startsWith("otherRecipientConfirmation")) return "Empfängerbestätigung";
  if (p.startsWith("ergehtAn")) return "Verteiler (ergeht an)";
  if (p.startsWith("uebermittlungsart")) return "Übermittlungsart";
  if (p === "datum" || p === "zeit") return "Datum/Zeit";
  if (p === "zu") return "Zu-Nummer";

  // Maßnahmen inkl. Index hübsch darstellen
  const m = /^massnahmen\.(\d+)(?:\.(.+))?$/.exec(p);
  if (m) {
    const idx = Number(m[1]) + 1;
    const sub = m[2] || "";
    if (sub === "text") return `Maßnahme ${idx} Text`;
    if (sub === "done") return `Maßnahme ${idx} Status`;
    return `Maßnahme ${idx}${sub ? ` (${sub})` : ""}`;
  }

  // Fallback: rohen Pfad verwenden
  return p || "Feld";
}

function formatChangeValueForTooltip(value) {
  if (value === null || typeof value === "undefined") return "—";

  if (typeof value === "string") {
    const t = value.replace(/\s+/g, " ").trim();
    if (!t) return "—";
    return t.length > 80 ? t.slice(0, 77) + "…" : t;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    const len = value.length;
    return len === 0 ? "[]" : `[${len} Einträge]`;
  }

  if (typeof value === "object") {
    if (typeof value.text === "string") {
      return formatChangeValueForTooltip(value.text);
    }
    if (typeof value.name === "string") {
      return formatChangeValueForTooltip(value.name);
    }
    try {
      const json = JSON.stringify(value);
      return json.length > 80 ? json.slice(0, 77) + "…" : json;
    } catch {
      return "[Objekt]";
    }
  }

  return String(value);
}

function buildLastUpdateChangeDetails(item) {
  const history = Array.isArray(item?.history) ? item.history : [];
  if (!history.length) return null;

  // letzte UPDATE-History finden
  let entry = null;
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h && h.action === "update" && Array.isArray(h.changes)) {
      entry = h;
      break;
    }
  }
  if (!entry) return null;

  const changes = Array.isArray(entry.changes) ? entry.changes : [];
  if (!changes.length) return null;

  // Wenn ALLE Änderungen zur Bestätigung gehören → eine leserliche Zeile
  const allConfirmation = changes.every(
    (ch) => String(ch?.path || "").startsWith("otherRecipientConfirmation")
  );
  if (allConfirmation) {
    const after = entry?.after?.otherRecipientConfirmation
      || item?.otherRecipientConfirmation
      || {};
    if (after.confirmed) {
      const who = after.by || after.byRole || "Unbekannt";
      return `Empfängerbestätigung: gesetzt durch ${who}`;
    }
    return "Empfängerbestätigung: entfernt";
  }

  const lines = [];
  for (const ch of changes) {
    // Confirmation-Unterfelder in gemischten Änderungen überspringen
    if (String(ch?.path || "").startsWith("otherRecipientConfirmation")) continue;
    const label = describeHistoryPath(ch.path);
    const beforeStr = formatChangeValueForTooltip(ch.before);
    const afterStr = formatChangeValueForTooltip(ch.after);
    if (beforeStr === afterStr) continue;
    lines.push(`${label}: ${beforeStr} → ${afterStr}`);
  }

  if (!lines.length) return null;

  const MAX_LINES = 5;
  if (lines.length > MAX_LINES) {
    const visible = lines.slice(0, MAX_LINES);
    const remaining = lines.length - MAX_LINES;
    visible.push(`(+${remaining} weitere Änderungen)`);
    return visible.join("\n");
  }

  return lines.join("\n");
}


function collectNameVariants(value) {
  const variants = new Set();
  if (value == null) return variants;

  const raw = String(value);
  const normalized = normalizeNameValue(raw);
  if (normalized) {
    variants.add(normalized);
    const collapsed = normalized.replace(/\s+/g, "");
    if (collapsed && collapsed !== normalized) variants.add(collapsed);
  }

  const parts = raw.split(/[/()[\]|]+/);
  for (const part of parts) {
    const norm = normalizeNameValue(part);
    if (!norm) continue;
    variants.add(norm);
    const collapsed = norm.replace(/\s+/g, "");
    if (collapsed && collapsed !== norm) variants.add(collapsed);
  }

  return variants;
}

function collectUserNameVariants(user) {
  const variants = new Set();
  const add = (value) => {
    if (value == null) return;
    for (const variant of collectNameVariants(value)) {
      variants.add(variant);
    }
  };

  if (user && typeof user === "object") {
    add(user.displayName);
    add(user.username);
    add(user.name);
    add(user.userId);
    if (user.id != null) add(user.id);
    add(user.role);
    if (user.role && typeof user.role === "object") {
      add(user.role.id);
      add(user.role.name);
      add(user.role.label);
      add(user.role.displayName);
    }
  }

  return variants;
}

function parseHighlightToken(token) {
  if (typeof token !== "string" || !token) {
    return { raw: token ?? null, base: token ?? null, doneSignature: null };
  }

  const parts = token.split(TOKEN_SEPARATOR);
  const base = parts[0] || token;
  let doneSignature = null;

  for (let i = 1; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.startsWith(DONE_TOKEN_PREFIX)) {
      const raw = part.slice(DONE_TOKEN_PREFIX.length);
      if (!raw) {
        doneSignature = "";
      } else {
        try {
          doneSignature = decodeURIComponent(raw);
        } catch {
          doneSignature = raw;
        }
      }
    }
  }

  return { raw: token, base, doneSignature };
}

function short30(s) {
  const t = (s ?? "").toString();
  return t.length > 30 ? t.slice(0, 30) + "…" : t;
}

function sumPrintHistory(history) {
  if (!Array.isArray(history)) return { sum: 0, hasPrintEntries: false };
  return history.reduce(
    (acc, entry) => {
      if (!entry || entry.action !== "print") return acc;
      const value = Number(entry?.printCount ?? entry?.pages ?? 0);
      if (!Number.isFinite(value)) return acc;
      acc.sum += Math.max(0, value);
      acc.hasPrintEntries = true;
      return acc;
    },
    { sum: 0, hasPrintEntries: false }
  );
}


function getTotalPrints(item) {
  if (!item) return 0;
  const hist = Array.isArray(item.history) ? item.history : [];
  const sum = hist.reduce((acc, h) => {
    if (h?.action === "print") {
      const val = Number(h.printCount ?? h.pages ?? 0);
      if (Number.isFinite(val)) acc += val;
    }
    return acc;
  }, 0);
  // falls History fehlt, fallback auf backend-Wert
  return sum > 0 ? sum : Number(item.printCount ?? 0);
}

function resolvePrintCount(item) {
  const { sum: historyPrints, hasPrintEntries } = sumPrintHistory(item?.history);
  if (hasPrintEntries) return historyPrints;
  const direct = Number(item?.printCount);
  return Number.isFinite(direct) ? Math.max(0, direct) : 0;
}

// ---- Sortierbarer Spaltenkopf ------------------------------------------------
function SortHeader({ label, sortKey, sort, onSort, className = "", title }) {
  const active = sort?.key === sortKey;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  return (
    <th className={className} aria-sort={ariaSort}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 font-semibold hover:underline ${active ? "text-blue-700" : ""}`}
        title={title || `Nach „${label}“ sortieren`}
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-[10px] leading-none">
          {active ? (sort.dir === "asc" ? "▲" : "▼") : ""}
        </span>
      </button>
    </th>
  );
}

// ---- Einsatz-Panel (collapsible) ------------------------------------------
function EinsatzPanel({ canInteract, canReissue, onProtocolReload }) {
  const [open, setOpen] = useState(false);
  const [einsatztitel, setEinsatztitel] = useState("");
  const [dienststelle, setDienststelle] = useState("");
  const [ausgangslage, setAusgangslage] = useState("");
  const [katastrophenkategorie,setKatastrophenkategorie]=useState("");
  const [disasterCategories,setDisasterCategories]=useState(null);
  const [typesError,setTypesError]=useState(false);
  const [stabActive,setStabActive]=useState(false);
  const [wetter, setWetter] = useState("");
  const [bbox, setBbox] = useState(null);
  const [bboxModalOpen, setBboxModalOpen] = useState(false);
  const [bboxSaving, setBboxSaving] = useState(false);
  const [loadingAction, setLoadingAction] = useState(false);
  const [message, setMessage] = useState(null);
  const scenarioContext=useRef(null);
  const startRequest=useRef(null);

  const loadScenario = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/filtering-rules/scenario", { credentials: "include" });
      if (!res.ok) return;
      const cfg = attachOperationalScope(await res.json(),res.headers);
      scenarioContext.current=cfg;startRequest.current=null;
      setEinsatztitel(cfg.einsatztitel ?? "");
      setDienststelle(cfg.dienststelle ?? cfg.stab ?? "");
      setAusgangslage(cfg.ausgangslage ?? "");
      setKatastrophenkategorie(cfg.artDesEreignisses==="Unbekannt"?"":cfg.artDesEreignisses??"");
      setWetter(cfg.wetter ?? "");
      setBbox(cfg.bbox ?? null);
      const status=await fetch("/api/operational/status",{credentials:"include"});
      if(status.ok)setStabActive(!!(await status.json()).active);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadScenario(); }, [loadScenario]);
  useEffect(()=>{
    let live=true;
    fetch("/api/disaster-categories",{credentials:"include"}).then(async r=>{
      if(!r.ok)throw Error("Katastrophenkategorien nicht verfügbar");
      const items=await r.json();if(!Array.isArray(items))throw Error("Katastrophenkategorien nicht verfügbar");
      if(live)setDisasterCategories(items);
    }).catch(()=>{if(live)setTypesError(true);});
    return ()=>{live=false;};
  },[]);

  const doHochfahren = useCallback(async () => {
    setLoadingAction(true);
    setMessage(null);
    try {
      if(!scenarioContext.current)throw new Error("Arbeitsbereich noch nicht geladen.");
      if(!disasterCategories||disasterCategories.length&&!disasterCategories.includes(katastrophenkategorie))throw Error("Bitte Katastrophenkategorie auswählen.");
      const payload={einsatztitel,katastrophenkategorie:disasterCategories.length?katastrophenkategorie:null,ausgangslage,wetter,dienststelle};
      const signature=JSON.stringify([scenarioContext.current.operationalScope,payload]);
      if(startRequest.current?.signature!==signature)startRequest.current={signature,id:newLifecycleRequestId()};
      const res = await fetch("/api/protocol/stab/hochfahren", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...operationalHeaders(scenarioContext.current), "X-EINFO-Lifecycle-Request":startRequest.current.id },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        const hint = data.code === "EINFO_DATABASE_UNAVAILABLE"
          ? " Datenbank nicht betriebsbereit. Administration: DB-Installation und Startkonfiguration prüfen (npm run db:check)."
          : "";
        throw new Error((data.error || "Fehler") + hint);
      }
      await loadScenario();
      onProtocolReload?.();
      setMessage({ type: data.checklistWarning?"err":"ok", text: data.checklistWarning || data.message || "Stab hochgefahren" });
    } catch (err) {
      setMessage({ type: "err", text: err.message });
    } finally {
      setLoadingAction(false);
    }
  }, [einsatztitel, katastrophenkategorie, disasterCategories, ausgangslage, wetter, dienststelle, loadScenario, onProtocolReload]);

  const reissue=async()=>{
    setLoadingAction(true);setMessage(null);
    try{
      const res=await fetch("/api/protocol/stab/checkliste",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json",...operationalHeaders(scenarioContext.current)},body:"{}"});
      const data=await res.json();if(!res.ok)throw Error(data.error||"Checkliste konnte nicht ausgegeben werden");
      setMessage({type:"ok",text:`Checkliste ausgegeben: ${data.issued} neue Aufgaben.`});onProtocolReload?.();
    }catch(error){setMessage({type:"err",text:error.message});}
    finally{setLoadingAction(false);}
  };
  const doBeenden = useCallback(async () => {
    if (!window.confirm("Einsatz wirklich beenden?")) return;
    setLoadingAction(true);
    setMessage(null);
    try {
      if(!scenarioContext.current)throw new Error("Arbeitsbereich noch nicht geladen.");
      const res = await fetch("/api/protocol/einsatz/beenden", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...operationalHeaders(scenarioContext.current) },
      });
      const data = await res.json();
      if (!res.ok) {
        const hint = data.code === "EINFO_DATABASE_UNAVAILABLE"
          ? " Datenbank nicht betriebsbereit. Administration: DB-Installation und Startkonfiguration prüfen (npm run db:check)."
          : "";
        throw new Error((data.error || "Fehler") + hint);
      }
      onProtocolReload?.();
      setMessage({ type: "ok", text: "Einsatz beendet" });
    } catch (err) {
      setMessage({ type: "err", text: err.message });
    } finally {
      setLoadingAction(false);
    }
  }, [onProtocolReload]);

  const updateScenario = useCallback(async (payload) => {
    if(!scenarioContext.current)throw new Error("Arbeitsbereich noch nicht geladen.");
    const res = await fetch("/api/admin/filtering-rules/scenario", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...operationalHeaders(scenarioContext.current) },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Fehler");
    return data;
  }, []);

  const handleSaveBBox = useCallback(async (newBbox) => {
    setBboxSaving(true);
    setMessage(null);
    try {
      await updateScenario({ bbox: newBbox });
      await loadScenario();
      setBboxModalOpen(false);
      setMessage({ type: "ok", text: "BBox gespeichert" });
    } catch (err) {
      setMessage({ type: "err", text: err.message });
      throw err;
    } finally {
      setBboxSaving(false);
    }
  }, [loadScenario, updateScenario]);

  const handleDeleteBBox = useCallback(async () => {
    setBboxSaving(true);
    setMessage(null);
    try {
      await updateScenario({ bbox: null });
      await loadScenario();
      setMessage({ type: "ok", text: "BBox gelöscht" });
    } catch (err) {
      setMessage({ type: "err", text: err.message });
    } finally {
      setBboxSaving(false);
    }
  }, [loadScenario, updateScenario]);

  const formattedBbox = useMemo(() => {
    if (!Array.isArray(bbox) || bbox.length !== 4) return null;
    return bbox.map((value) => Number(value).toFixed(5)).join(",");
  }, [bbox]);

  const disabledTitle = !canInteract ? "Nur LtStB oder S3 (wenn LtStB nicht angemeldet)" : undefined;
  const deleteDisabledTitle = !bbox ? "Keine BBox gesetzt" : disabledTitle;

  return (
    <div className="mb-3 border rounded-lg bg-white/90 shadow-sm">
      {/* Header – always visible */}
      <button
        type="button"
        className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-gray-50 rounded-t-lg"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`transition-transform ${open ? "rotate-90" : ""}`}>&#9654;</span>
        <span className="flex-1 flex items-center gap-2">
          <span className="whitespace-nowrap">Einsatztitel:</span>
          <input
            className="flex-1 border rounded px-2 py-1 text-sm font-normal"
            value={einsatztitel}
            onChange={(e) => setEinsatztitel(e.target.value)}
            disabled={!canInteract}
            title={disabledTitle}
            placeholder="Einsatztitel eingeben…"
            onClick={(e) => e.stopPropagation()}
          />
        </span>
      </button>

      {/* Collapsible body */}
      {open && (
        <div className="px-3 pb-3 space-y-2 border-t">
          <label className="block text-sm font-medium mt-2">
            Dienststelle (Geschäftsbuch):
            <input className="mt-1 w-full border rounded px-2 py-1 text-sm" value={dienststelle} onChange={e => setDienststelle(e.target.value)} disabled={!canInteract} placeholder="Bezeichnung des Stabes" />
          </label>
          <label className="block text-sm font-medium mt-2">
            Katastrophenkategorie:
            <select aria-label="Katastrophenkategorie" className="mt-1 w-full border rounded px-2 py-1 text-sm" required={!!disasterCategories?.length}
              disabled={!canInteract||!disasterCategories} value={disasterCategories?.includes(katastrophenkategorie)?katastrophenkategorie:""} onChange={e=>setKatastrophenkategorie(e.target.value)}>
              <option value="">{disasterCategories?.length===0?"Keine Katastrophenkategorie":"Bitte wählen"}</option>
              {disasterCategories?.map(type=><option key={type} value={type}>{type}</option>)}
            </select>
          </label>
          {disasterCategories?.length===0&&<p className="text-sm text-amber-800">Im Adminpanel unter Stammdaten → Katastrophenkategorien anlegen.</p>}
          {typesError&&<p className="text-sm text-red-700">Katastrophenkategorien konnten nicht geladen werden.</p>}
          <label className="block text-sm font-medium mt-2">
            Ausgangslage:
            <textarea
              className="mt-1 w-full border rounded px-2 py-1 text-sm min-h-[80px]"
              value={ausgangslage}
              onChange={(e) => setAusgangslage(e.target.value)}
              disabled={!canInteract}
              title={disabledTitle}
              placeholder="Ausgangslage beschreiben…"
            />
          </label>
          <label className="block text-sm font-medium">
            Wetter:
            <textarea
              className="mt-1 w-full border rounded px-2 py-1 text-sm min-h-[80px]"
              value={wetter}
              onChange={(e) => setWetter(e.target.value)}
              disabled={!canInteract}
              title={disabledTitle}
              placeholder="Wetterlage beschreiben…"
            />
          </label>
          {canInteract&&<div className="flex gap-2 pt-1">
            <button
              className="px-3 py-1.5 text-sm rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
              disabled={!canInteract || loadingAction || !disasterCategories || (disasterCategories.length>0&&!disasterCategories.includes(katastrophenkategorie))}
              title={disabledTitle}
              onClick={doHochfahren}
            >
              {loadingAction ? "Läuft…" : "Stab hochfahren"}
            </button>
            <button
              className="px-3 py-1.5 text-sm rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              disabled={!canInteract || loadingAction}
              title={disabledTitle}
              onClick={doBeenden}
            >
              Einsatz beenden
            </button>
          </div>}
          {canReissue&&stabActive&&<button type="button" className="px-3 py-1.5 rounded border text-sm" disabled={loadingAction} onClick={reissue}>Checkliste erneut ausgeben</button>}
          {canInteract&&<div className="flex flex-wrap gap-2 pt-1">
            <button
              className="px-3 py-1.5 text-sm rounded bg-gray-200 hover:bg-gray-300 disabled:opacity-50"
              disabled={!canInteract || bboxSaving}
              title={disabledTitle}
              onClick={() => setBboxModalOpen(true)}
            >
              Bereich auf Karte auswählen
            </button>
            <button
              className="px-3 py-1.5 text-sm rounded border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-50"
              disabled={!canInteract || bboxSaving || !bbox}
              title={deleteDisabledTitle}
              onClick={handleDeleteBBox}
            >
              BBox löschen
            </button>
          </div>}
          {formattedBbox && (
            <div className="text-xs text-gray-600">
              BBox: {formattedBbox.split(",").slice(0, 2).join(",")} → {formattedBbox.split(",").slice(2).join(",")}
            </div>
          )}
          {message && (
            <div className={`text-sm mt-1 ${message.type === "ok" ? "text-green-700" : "text-red-700"}`}>
              {message.text}
            </div>
          )}
        </div>
      )}
      <BBoxPickerModal
        open={bboxModalOpen}
        initialBbox={bbox}
        onCancel={() => setBboxModalOpen(false)}
        onSave={handleSaveBBox}
      />
    </div>
  );
}

const OVERVIEW_FILTER_LS_KEY = "prot.overview.filter.show";
// Stable row props avoid recomputing change details and cell trees on sort-only updates.
const ProtocolOverviewRow = memo(function ProtocolOverviewRow({ r, seenToken, seenStorageKey, userNameVariants, handleRowClick }) {
              const u = r?.uebermittlungsart || {};
              const kanal = u.kanal ?? u.kanalNr ?? u.art ?? "";
              const richtungen = []
                .concat(u.ein ? "Eingang" : [])
                .concat(u.aus ? "Ausgang" : []);
              const richtung = richtungen.join(" / ");
              const printCount = resolvePrintCount(r);
              const printed = printCount > 0;
              const massnahmen = Array.isArray(r?.massnahmen) ? r.massnahmen : [];
              const relevantMeasures = massnahmen.filter((m) => {
                const text = `${m?.massnahme ?? ""} ${m?.verantwortlich ?? ""}`.trim();
                return text.length > 0;
              });
              const openTasks = relevantMeasures.some((m) => !m?.done);
              const confirmation = r?.otherRecipientConfirmation || {};
              const confirmedRole = String(confirmation?.byRole || "").toUpperCase();
              const confirmedByLtStbOrS3 = !!confirmation?.confirmed && (confirmedRole === "LTSTB" || confirmedRole === "S3");
              const requiresConfirmation = requiresOtherRecipientConfirmation(r);
              // Auch die bei „Erledigt“ bestätigte manuelle Abzeichnung durch den LtStb erfüllt die Bestätigungspflicht
              const manuallyConfirmed = !!r?.msManualLtStbConfirmation?.confirmed;
              const awaitingConfirmation = requiresConfirmation && !confirmation?.confirmed && !manuallyConfirmed;
              const changeInfo = getLastChangeInfo(r);
              const entryToken = changeInfo.token;
              
              
              const hasSeenStorage = !!seenStorageKey;
              const tokenChanged = hasSeenStorage && entryToken && seenToken !== entryToken;
              const entryTokenInfo = parseHighlightToken(entryToken);
              const seenTokenInfo = parseHighlightToken(seenToken);
              const entryHasDoneSignature = !!entryTokenInfo.doneSignature;
              const seenHasDoneSignature = !!seenTokenInfo.doneSignature;
              const doneAcknowledged =
                entryHasDoneSignature &&
                seenHasDoneSignature &&
                entryTokenInfo.doneSignature === seenTokenInfo.doneSignature;
              const actorRawName = typeof changeInfo.by === "string" ? changeInfo.by : null;
              let changeByCurrentUser = false;
              if (actorRawName && userNameVariants.size) {
                const variants = collectNameVariants(actorRawName);
                for (const variant of variants) {
                  if (userNameVariants.has(variant)) {
                    changeByCurrentUser = true;
                    break;
                  }
                }
              }
              const highlightDueToDone = entryHasDoneSignature && (!hasSeenStorage || !doneAcknowledged);
              const highlightByOthers = tokenChanged && !changeByCurrentUser;
              const isHighlighted = highlightDueToDone || highlightByOthers;
 const fallbackActor = actorRawName && actorRawName.trim() ? actorRawName.trim() : "Unbekannt";
 const rawDoneSig = entryTokenInfo.doneSignature && String(entryTokenInfo.doneSignature).trim();
 // NUR den *letzten* Bearbeiter aus der Done-Signatur nehmen, "#<index>" entfernen
 const lastDoneActor = rawDoneSig
   ? (() => {
       const parts = rawDoneSig.split(",").map(p => p.trim()).filter(Boolean);
       const last = parts[parts.length - 1] || "";
       return last.replace(/\s*#\d+\s*$/, "").trim() || null;
     })()
   : null;

const lastActor = lastDoneActor || fallbackActor;

// Nur bei markierten (gelben) Einträgen die Detail-Änderungen anhängen
const changeDetails = isHighlighted ? buildLastUpdateChangeDetails(r) : null;

const hoverBase = isHighlighted
  ? `Erstellt/geändert durch ${lastActor}`
  : `Geändert durch ${lastActor}`;

const hoverTitle = changeDetails
  ? `${hoverBase}\n${changeDetails}`
  : hoverBase;
   
   
   
              // --- Anzeige-Logik Druckanzeige ---
              const showPrintCircle = !!confirmation?.confirmed; // Kreis nur bei bestätigten Einträgen
              const discarded = isDiscarded(r);
              const printTitleParts = [`${printCount}× gedruckt`];
              if (discarded) printTitleParts.push(discardedText(r));

              if (openTasks) {
                printTitleParts.push("Offene Aufgaben vorhanden");
              }
              if (awaitingConfirmation) {
                printTitleParts.push("Bestätigung ausstehend");
              }
              if (manuallyConfirmed && !confirmation?.confirmed) {
                printTitleParts.push("Manuell durch LtStb abgezeichnet (bestätigt durch Meldestelle)");
              }
              if (confirmation?.confirmed) {
                const label = confirmedRole || "Bestätigt";
                printTitleParts.push(`Bestätigt durch ${label}`);
              } else if (directCommunicationText(r)) {
                printTitleParts.push(directCommunicationText(r));
              }

              const printTitle = printTitleParts.join(" • ");

              // Farbe abhängig vom Zustand
              const printCircleClass = openTasks
                ? "border-red-500 text-red-600"
                : "border-emerald-500 text-emerald-600";
              // auch ohne Kreis rot färben, wenn offene Aufgaben existieren
              const printPlainTextClass = awaitingConfirmation
                ? "text-gray-400"
                : openTasks
                  ? "text-red-600"
                  : "";
              const confirmedByLtStb = !!confirmation?.confirmed && (confirmedRole === "LTSTB" || confirmedRole === "LTSTBSTV");
              const isPriority = !!r?.prioritaet;
              const rowClasses = [
                "border-b cursor-pointer",
                isPriority && isHighlighted
                  ? "bg-red-50 hover:bg-red-100"
                  : isHighlighted
                    ? "bg-yellow-50 hover:bg-yellow-100"
                    : "hover:bg-gray-50",
                awaitingConfirmation || discarded ? "text-gray-400 [&>td]:text-gray-400" : "",
              ].join(" ");
              return (
                <tr
                  key={r.nr}
                  className={rowClasses}
                  onClick={() => handleRowClick(r, entryToken)}
                  title={hoverTitle}
                  aria-label={hoverTitle}
                >
                  <td className="align-middle text-center">
  {discarded ? (
    <span className="inline-flex items-center justify-center text-red-600 text-lg font-bold" title={discardedText(r)} aria-label={discardedText(r)}>
      ✕
    </span>
  ) : r.DuMeBest === true ? (
    <span
      className="inline-flex items-center justify-center text-emerald-600 text-lg font-semibold"
      title="Durch Meldestelle erledigt"
    >
      ✓
    </span>
  ) : confirmedByLtStb ? (
    <span
      className="inline-flex items-center justify-center text-amber-600 text-lg font-semibold"
      title="Durch LtStb bestätigt"
    >
      ★
    </span>
  ) : null}
                  </td>
                  <td className="align-middle text-center font-semibold whitespace-nowrap">
                    {(() => {
                      const nrLabel = r.nr ?? "—";
                      const hasZu = r.zu !== null && r.zu !== undefined && String(r.zu).trim() !== "";
                      const zuLabel = hasZu ? String(r.zu) : "";
                      const display = hasZu ? `${nrLabel}/${zuLabel}` : `${nrLabel}`;
                      return showPrintCircle ? (
                        <span
                          className={`inline-flex items-center justify-center px-3 h-8 rounded-full border-2 text-sm font-semibold ${printCircleClass}`}
                          title={printTitle}
                          aria-label={printTitle}
                        >
                          {display}
                        </span>
                      ) : (
                        <span
                          className={`inline-block text-sm font-semibold ${printPlainTextClass}`}
                          title={printTitle}
                          aria-label={printTitle}
                        >
                          {display}
                        </span>
                      );
                    })()}
                  </td>
 <td className="font-semibold whitespace-nowrap">{printCount}</td>
 <td className="whitespace-nowrap">{r.datum}</td>
 <td className="whitespace-nowrap">{r.zeit}</td>
 <td className="whitespace-nowrap" title={kanal}>{kanal}</td>
 <td className="whitespace-nowrap" title={richtung}>{richtung}</td>
 <td className="whitespace-nowrap">{r.anvon}</td>
 <td className="whitespace-pre-wrap">
   {discarded && <span className="mr-2 inline-block rounded border border-red-600 px-1.5 text-[11px] font-bold tracking-wide text-red-600" title={discardedText(r)}>VERWORFEN</span>}
   <span className={discarded ? "line-through" : undefined}>{short200NoBreak(r.information)}</span>
 </td>
 <td className="whitespace-nowrap">{r.infoTyp || "—"}</td>
                </tr>
              );

});

const OVERVIEW_SORT_LS_KEY = "prot.overview.sort";

export default function ProtokollOverview({ searchTerm = "", protocolCanEdit = false, protocolS3Blocked = false, roleFilter = null, onOpenEntry = null }) {
  const canInteract = protocolCanEdit && !protocolS3Blocked;


  // Filter: "open" = weder erledigt (DuMeBest) noch verworfen, "all" = alle
  const [showFilter, setShowFilter] = useState(() => {
    try { return localStorage.getItem(OVERVIEW_FILTER_LS_KEY) ?? "open"; } catch { return "open"; }
  });
  useEffect(() => {
    try { localStorage.setItem(OVERVIEW_FILTER_LS_KEY, showFilter); } catch {}
  }, [showFilter]);

  // Sortierung (Spaltenkopf anklicken); Auswahl bleibt im Browser gespeichert
  const [sort, setSort] = useState(() => {
    try { return normalizeSort(JSON.parse(localStorage.getItem(OVERVIEW_SORT_LS_KEY))); }
    catch { return { ...DEFAULT_SORT }; }
  });
  useEffect(() => {
    try { localStorage.setItem(OVERVIEW_SORT_LS_KEY, JSON.stringify(sort)); } catch {}
  }, [sort]);
  const toggleSort = useCallback((key) => setSort((cur) => nextSort(cur, key)), []);
  const { user, authEpoch } = useUserAuth() || {};
  const userNameVariants = useMemo(() => collectUserNameVariants(user), [user]);
  const seenStorageKey = useMemo(() => resolveSeenStorageKey(user), [user]);
  const liveScope = seenStorageKey ? `${seenStorageKey}:${authEpoch}` : null;
  const { items:data, loaded:loadedOnce, loading, error:fetchError, refresh:triggerReload } = useProtocolLive(liveScope, "overview");
  const [seenEntries, setSeenEntries] = useState({});

  useEffect(() => {
    if (!seenStorageKey) {
      setSeenEntries({});
      return;
    }
    setSeenEntries(loadSeenEntries(seenStorageKey));
  }, [seenStorageKey]);

  useEffect(() => {
    if (!seenStorageKey || typeof window === "undefined") return () => {};
    const handleStorage = (event) => {
      if (event?.key === seenStorageKey) {
        setSeenEntries(loadSeenEntries(seenStorageKey));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  }, [seenStorageKey]);

  const markEntrySeen = useCallback(
    (nr, token) => {
      if (!seenStorageKey) return;
      setSeenEntries((prev) => updateSeenEntry(seenStorageKey, nr, token, prev));
    },
    [seenStorageKey]
  );

  const handleRowClick = useCallback(
    (item, token) => {
      markEntrySeen(item.nr, token);
      if(onOpenEntry){onOpenEntry(item);return;}
      const currentHash = window.location.hash.replace(/^#/, "");
      const returnTo = encodeURIComponent(currentHash);
      const scopeParam=item.operationalScope?"&coreScope="+encodeURIComponent(JSON.stringify(item.operationalScope)):"";
      window.location.hash = `/protokoll/edit/${item.nr}?returnTo=${returnTo}${scopeParam}`;
    },
    [markEntrySeen,onOpenEntry]
  );

  const searchNeedle = useMemo(() => normalizeNameValue(searchTerm), [searchTerm]);
  const hasSearch = searchNeedle.length > 0;

  const rows = useMemo(() => {
    // Offen/Alle ("open" = nur nicht erledigte, DuMeBest != true) UND Rollenfilter – beide gelten gleichzeitig
    let filtered = filterProtocols(data, { showFilter, roleFilter });

    // Sortierung (Standard: Nr. absteigend). Priorisierte Einträge stehen ganz oben,
    // aber nur bis zu ihrer Erledigung (DuMeBest) – danach sortieren sie normal.
    filtered = sortProtocols(filtered, sort, { printCount: resolvePrintCount });

    if (!hasSearch) return filtered;

    const match = (value) => normalizeNameValue(value).includes(searchNeedle);

    return filtered.filter((item) => {
      const u = item?.uebermittlungsart || {};
      const directions = []
        .concat(u.ein ? "Eingang" : [])
        .concat(u.aus ? "Ausgang" : []);

      const searchableFields = [
        item?.nr,
        item?.zu,
        item?.datum,
        item?.zeit,
        item?.anvon,
        item?.information,
        item?.infoTyp,
        u.kanal,
        u.kanalNr,
        u.art,
        directions.join(" / "),
        ...(Array.isArray(item?.ergehtAn) ? item.ergehtAn : []),
        item?.ergehtAnText,
        item?.createdByRole,
      ];

      if (Array.isArray(item?.massnahmen)) {
        for (const m of item.massnahmen) {
          searchableFields.push(m?.massnahme, m?.verantwortlich);
        }
      }

      return searchableFields.some((field) => match(field));
    });
  }, [data, showFilter, hasSearch, searchNeedle, roleFilter, sort]);

return (
  <div className="p-3 md:p-4 h-full flex flex-col w-full protokoll-overview-wrapper">
    {/* Einsatz-Panel */}
    <EinsatzPanel canInteract={canInteract} canReissue={hasRole("LTSTB",user)||hasRole("ADMIN",user)} onProtocolReload={triggerReload} />
    {/* Filter-Toolbar: Offen / Alle */}
    <div className="flex items-center gap-2 mb-2">
      <button
        type="button"
        onClick={() => setShowFilter("open")}
        className={`px-3 py-1 rounded text-sm font-medium border transition-colors ${showFilter === "open" ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"}`}
        title="Nur offene Meldungen anzeigen (ohne erledigte und verworfene)"
      >
        Offen
      </button>
      <button
        type="button"
        onClick={() => setShowFilter("all")}
        className={`px-3 py-1 rounded text-sm font-medium border transition-colors ${showFilter === "all" ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"}`}
        title="Alle Meldungen anzeigen (inkl. erledigte und verworfene)"
      >
        Alle
      </button>
      <span className="text-xs text-gray-400 ml-1">
        {showFilter === "open" ? "Nur offene" : "Alle"} Meldungen ({rows.length})
      </span>
      {!isDefaultSort(sort) && (
        <button
          type="button"
          onClick={() => setSort({ ...DEFAULT_SORT })}
          className="px-2 py-1 rounded text-xs border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          title="Zurück zur Standardsortierung (Nr. absteigend)"
        >
          Standardsortierung
        </button>
      )}
    </div>

    {fetchError && loadedOnce && (
      <div className="text-xs bg-amber-100 text-amber-900 border border-amber-300 rounded px-2 py-1 mb-1">
        Verbindung zum Server gestört – es werden die zuletzt geladenen Daten angezeigt.
      </div>
    )}

    {/* Tabelle */}
    <div className="flex-1 min-h-0 overflow-auto border rounded-lg bg-white/80 watermark-panel">
      {loading || !loadedOnce ? (
        <div className="p-4 text-gray-500">
          {fetchError ? "Verbindung zum Server gestört – Protokolle werden erneut geladen…" : "Lade…"}
        </div>
      ) : (
        <table className="min-w-[1100px] w-full text-sm">
          <thead className="bg-gray-50 sticky top-0 z-10">
            <tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:text-left [&>th]:font-semibold border-b">
              <SortHeader label="✓" sortKey="done" sort={sort} onSort={toggleSort} className="text-center whitespace-nowrap w-1" title="Nach Status sortieren (verworfen / erledigt / bestätigt)" />
              <SortHeader label="NR." sortKey="nr" sort={sort} onSort={toggleSort} className="text-center whitespace-nowrap w-1" title="Nach Protokollnummer sortieren" />
              <SortHeader label="Druck" sortKey="druck" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" />
              <SortHeader label="Datum" sortKey="datum" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" title="Nach Datum und Uhrzeit sortieren" />
              <SortHeader label="Zeit" sortKey="zeit" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" title="Nach Uhrzeit sortieren" />
              <SortHeader label="Kanal" sortKey="kanal" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" />
              <SortHeader label="Richtung" sortKey="richtung" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" />
              <SortHeader label="Von" sortKey="von" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" />
              <SortHeader label="Information" sortKey="information" sort={sort} onSort={toggleSort} />
              <SortHeader label="Meldungstyp" sortKey="typ" sort={sort} onSort={toggleSort} className="whitespace-nowrap w-1" />
            </tr>
          </thead>
          <tbody className="[&>tr>td]:px-2 [&>tr>td]:py-2 [&>tr>td]:align-middle">
            {rows.map((r) => (
              <ProtocolOverviewRow key={r.nr} r={r} seenToken={seenEntries?.[String(r?.nr ?? "")]} seenStorageKey={seenStorageKey} userNameVariants={userNameVariants} handleRowClick={handleRowClick} />
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={10} className="p-4 text-gray-500 italic">— keine Einträge —</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  </div>
);

}
