// client/src/components/admin/AdminSave.jsx
//
// Adminpanel: EIN "Speichern" + "Abbrechen" je Bereich.
//
// Jeder Abschnitt eines Bereichs meldet sich mit useAdminSave() (oder <SaveSlot/>) an:
//   value/setValue  – aktueller Entwurf (z. B. Formularwerte)
//   baseKey         – ändert sich, wenn der Stand vom Server neu geladen wurde (dann gilt der Entwurf als unverändert)
//   save()          – speichert den Abschnitt; Fehler werfen (oder über errorProbe melden)
//   dirty/reset     – optional eigene Logik (z. B. Benutzer in Bearbeitung)
// Der Speichern-Knopf unten speichert alle geänderten Abschnitte des Bereichs nacheinander,
// "Abbrechen" setzt sie auf den zuletzt gespeicherten Stand zurück.
// Es sind immer nur die Abschnitte des offenen Bereichs angemeldet (die anderen sind nicht eingehängt).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AdminPanelHelp } from "./AdminHelp.jsx";

const Ctx = createContext(null);

/** JSON mit sortierten Schlüsseln – gleiche Inhalte = gleicher Text, unabhängig von der Reihenfolge */
export function stableJson(v) {
  return JSON.stringify(v, (_k, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      return Object.keys(val).sort().reduce((o, k) => { o[k] = val[k]; return o; }, {});
    }
    return val;
  });
}

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

export function AdminSaveProvider({ children, errorProbe }) {
  const entries = useRef(new Map());   // id -> optsRef (aktuelle Optionen des Abschnitts)
  const baselines = useRef(new Map()); // id -> { baseKey, json }  (bleibt beim Bereichswechsel erhalten)
  const [dirtyMap, setDirtyMap] = useState({}); // id -> label (nur geänderte)
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Nach erfolgreichem Speichern: Ausgangsstand beim ersten Rendern NACH dem Speicherlauf übernehmen.
  // Während des Speicherns sind die Eingaben gesperrt (AdminBusyGuard) – der dann sichtbare Stand ist also
  // genau das Ergebnis des Speicherns (z. B. geleertes Passwortfeld), keine neue Benutzereingabe.
  const pendingClean = useRef(new Set());
  const [result, setResult] = useState(null); // { ok, text }

  const getBaseline = useCallback((id, baseKey, json) => {
    if (pendingClean.current.has(id) && !busyRef.current) {
      pendingClean.current.delete(id);
      baselines.current.set(id, { baseKey, json });
      return json;
    }
    const b = baselines.current.get(id);
    if (!b || b.baseKey !== baseKey) {
      baselines.current.set(id, { baseKey, json });
      return json;
    }
    return b.json;
  }, []);

  const register = useCallback((id, optsRef) => { entries.current.set(id, optsRef); }, []);
  const unregister = useCallback((id) => {
    entries.current.delete(id);
    setDirtyMap((m) => { if (!(id in m)) return m; const n = { ...m }; delete n[id]; return n; });
  }, []);
  const setDirty = useCallback((id, dirty, label) => {
    setDirtyMap((m) => {
      if (dirty) return m[id] === (label || id) ? m : { ...m, [id]: label || id };
      if (!(id in m)) return m;
      const n = { ...m }; delete n[id]; return n;
    });
    if (dirty) setResult((r) => (r && !r.ok ? r : null));
  }, []);

  const markClean = useCallback((id) => {
    pendingClean.current.add(id);
    const o = entries.current.get(id)?.current;
    if (!o) { baselines.current.delete(id); return; }
    const prev = baselines.current.get(id);
    baselines.current.set(id, { baseKey: prev ? prev.baseKey : o.baseKey, json: o.value === undefined ? undefined : stableJson(o.value) });
  }, []);

  const dirtyIds = Object.keys(dirtyMap);

  const saveAll = useCallback(async () => {
    const ids = Object.keys(dirtyMap);
    if (!ids.length) return;
    // Alle geänderten Abschnitte VOR dem ersten Speichern festhalten (Codex #834): jede save()-Funktion
    // schließt die Werte zum Zeitpunkt des Klicks ein. Ein früherer Abschnitt, der beim Speichern neu lädt
    // (z. B. loadAll()/refresh()), kann so die Werte eines späteren Abschnitts nicht mehr überschreiben.
    const batch = ids.map((id) => ({ id, o: { ...(entries.current.get(id)?.current || {}) } }));
    busyRef.current = true;
    setBusy(true); setResult(null);
    const failed = [];
    for (const { id, o } of batch) {
      if (!o?.save) continue;
      errorProbe?.reset?.();
      try {
        await o.save();
        await tick();                         // State-Änderungen aus save() abwarten
        const probeErr = errorProbe?.get?.();
        if (probeErr) throw new Error(probeErr);
        markClean(id);
      } catch (e) {
        failed.push(`${o.label || id}: ${e?.message || e}`);
      }
    }
    await tick();
    busyRef.current = false;
    setVersion((v) => v + 1);                 // Abschnitte neu bewerten (dirty) – übernimmt pendingClean
    setBusy(false);
    setResult(failed.length
      ? { ok: false, text: `Nicht gespeichert – ${failed.join(" · ")}` }
      : { ok: true, text: `Gespeichert (${ids.length} ${ids.length === 1 ? "Abschnitt" : "Abschnitte"}).` });
  }, [dirtyMap, errorProbe, markClean]);

  const resetAll = useCallback(() => {
    for (const id of Object.keys(dirtyMap)) {
      const o = entries.current.get(id)?.current;
      if (!o) continue;
      if (o.reset) { o.reset(); continue; }
      const b = baselines.current.get(id);
      if (b && b.json !== undefined && o.setValue) o.setValue(JSON.parse(b.json));
    }
    setResult(null);
    setVersion((v) => v + 1);
  }, [dirtyMap]);

  const clearResult = useCallback(() => setResult(null), []);

  const value = useMemo(() => ({
    register, unregister, setDirty, getBaseline, saveAll, resetAll, clearResult,
    dirtyIds, dirtyLabels: dirtyIds.map((id) => dirtyMap[id]), busy, result, version,
  }), [register, unregister, setDirty, getBaseline, saveAll, resetAll, clearResult, dirtyMap, busy, result, version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Browser schließen/neu laden mit ungespeicherten Änderungen: nachfragen
  useEffect(() => {
    if (!dirtyIds.length) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirtyIds.length]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAdminSaveState() {
  return useContext(Ctx);
}

/** Abschnitt beim Speichern/Abbrechen des Bereichs anmelden */
export function useAdminSave(id, opts) {
  const ctx = useContext(Ctx);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const enabled = opts.enabled !== false;
  const json = opts.value === undefined ? undefined : stableJson(opts.value);
  const base = ctx && enabled ? ctx.getBaseline(id, opts.baseKey, json) : json;
  const dirty = enabled && (opts.dirty !== undefined ? !!opts.dirty : json !== base);

  useEffect(() => {
    if (!ctx || !enabled) return undefined;
    ctx.register(id, optsRef);
    return () => ctx.unregister(id);
  }, [id, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ctx && enabled) ctx.setDirty(id, dirty, opts.label);
  }, [dirty, opts.label, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { dirty, inArea: !!ctx };
}

/** Variante als Komponente (für Abschnitte, deren Zustand im Elternteil liegt) */
export function SaveSlot({ id, ...opts }) {
  useAdminSave(id, opts);
  return null;
}

/**
 * Sperrt alle Eingaben darunter, solange gespeichert wird (Codex #834): sonst könnte eine Änderung während des
 * Speicherns als "gespeichert" gelten, obwohl sie nicht mitgeschickt wurde. inert sperrt Maus UND Tastatur.
 */
export function AdminBusyGuard({ children, className = "", ...rest }) {
  const ctx = useContext(Ctx);
  const ref = useRef(null);
  const busy = !!ctx?.busy;
  useEffect(() => {
    if (!ref.current) return;
    if (busy) ref.current.setAttribute("inert", ""); else ref.current.removeAttribute("inert");
  }, [busy]);
  return (
    <div ref={ref} aria-busy={busy || undefined} className={`${className} ${busy ? "pointer-events-none opacity-60" : ""}`} {...rest}>
      {children}
    </div>
  );
}

/** Fußleiste des Bereichs: genau ein Speichern + Abbrechen */
export function AdminSaveBar({ locked = false }) {
  const ctx = useContext(Ctx);
  if (!ctx) return null;
  const { dirtyIds, dirtyLabels, busy, result, saveAll, resetAll } = ctx;
  const has = dirtyIds.length > 0;
  return (
    <div className="sticky bottom-0 z-20 mt-4 flex flex-wrap items-center gap-3 rounded-lg border bg-white/95 px-4 py-2 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] backdrop-blur">
      <div className="min-w-0 flex-1 text-sm">
        {busy ? <span className="text-gray-600">Speichere …</span>
          : result && !result.ok ? <span className="text-rose-700">{result.text}</span>
          : has ? <span className="text-amber-800">Ungespeicherte Änderungen: <b>{dirtyLabels.join(", ")}</b></span>
          : result ? <span className={result.ok ? "text-emerald-700" : "text-rose-700"}>{result.text}</span>
          : <span className="text-gray-500">Keine Änderungen</span>}
      </div>
      <button data-help="admin.resetAll" type="button" className="rounded-md border bg-white px-4 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50"
        disabled={!has || busy} onClick={resetAll}>
        Abbrechen
      </button>
      <button data-help="admin.saveAll" type="button" className="rounded-md px-5 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        style={{ background: "var(--col-accent, #1e40af)" }}
        disabled={!has || busy || locked} onClick={saveAll} title={locked ? "Gesperrt (Master-Lock aktiv)" : undefined}>
        {busy ? "Speichere …" : "Speichern"}
      </button>
    </div>
  );
}

/** Kompakte Variante für die Kopfleiste der Inhaltskarte: Status + genau ein Abbrechen/Speichern */
export function AdminSaveToolbar({ locked = false }) {
  const ctx = useContext(Ctx);
  if (!ctx) return null;
  const { dirtyIds, dirtyLabels, busy, result, saveAll, resetAll } = ctx;
  const has = dirtyIds.length > 0;
  const status = busy ? <span className="text-gray-600">Speichere …</span>
    : result && !result.ok ? <span className="text-rose-700">{result.text}</span>
    : has ? <span className="text-amber-800" title={dirtyLabels.join(", ")}>● Ungespeichert: {dirtyLabels.join(", ")}</span>
    : result ? <span className="text-emerald-700">{result.text}</span>
    : null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" role="toolbar" aria-label="Speichern">
      {status && <span className="max-w-[28rem] truncate text-xs" aria-live="polite">{status}</span>}
      <button data-help="admin.resetAll" type="button" className="inline-flex items-center gap-1 rounded-md border bg-white px-3 py-1 text-sm hover:bg-gray-50 disabled:opacity-40"
        disabled={!has || busy} onClick={resetAll} title="Änderungen verwerfen">
        <span aria-hidden="true">✕</span> Abbrechen
      </button>
      <button data-help="admin.saveAll" type="button" className="inline-flex items-center gap-1 rounded-md px-4 py-1 text-sm font-medium text-white disabled:opacity-40"
        style={{ background: "var(--col-accent, #1e40af)" }}
        disabled={!has || busy || locked} onClick={saveAll} title={locked ? "Gesperrt (Master-Lock aktiv)" : "Alle Änderungen dieses Bereichs speichern"}>
        <span aria-hidden="true">✓</span> {busy ? "Speichere …" : "Speichern"}
      </button>
    </div>
  );
}

// Ein-/Ausklappen der Abschnitte (Anforderung 06.12.2026, geändert 07.12.2026):
// Beim Öffnen eines Bereichs sind IMMER alle Abschnitte eingeklappt. Der Zustand wird
// bewusst NICHT im Browser gespeichert. Ausnahme: `forceOpen` (z. B. „Master entsperren“,
// solange der Master-Lock aktiv ist) öffnet den Abschnitt beim Einhängen und sobald die
// Bedingung wahr wird. Eingeklappte Inhalte bleiben eingehängt (nur verborgen), damit
// ungespeicherte Entwürfe und angemeldete Speichern-Slots nicht verloren gehen.
export const ADMIN_SECTIONS_EVENT = "einfo-admin-sections";
/** Alle Abschnitte auf- (true) oder zuklappen (false), oder einen Bereich öffnen ({open: domId}). */
export function setAdminSections(detail) {
  try { window.dispatchEvent(new CustomEvent(ADMIN_SECTIONS_EVENT, { detail })); } catch { /* ohne Fenster */ }
}
// Altlast: früher gespeicherte Aufklapp-Zustände einmalig entfernen (kein Einfluss mehr).
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith("einfo.admin.collapsed.")) localStorage.removeItem(k);
  }
} catch { /* privat / ohne Fenster */ }

/**
 * Abschnitt (Karte) innerhalb eines Bereichs – per Kopfzeile ein-/ausklappbar, Standard eingeklappt.
 * helpId: Schlüssel der ausführlichen Panel-Hilfe (adminHelpPanels.js); Pflicht für jeden Abschnitt (CI-Prüfung).
 */
export function AdminSection({ id, helpId, title, description, children, actions, forceOpen = false }) {
  const key = id || String(title || "");
  const ref = useRef(null);
  const [collapsed, setCollapsed] = useState(() => !forceOpen);
  // forceOpen wechselt auf true (z. B. Master-Lock erst nach dem Laden erkannt) → öffnen.
  useEffect(() => { if (forceOpen) setCollapsed(false); }, [forceOpen]);
  useEffect(() => {
    const onEvent = (e) => {
      const d = e.detail || {};
      if (typeof d.expanded === "boolean") setCollapsed(!d.expanded);
      else if (d.open) {
        const target = document.getElementById(d.open), el = ref.current;
        // Sprung über die Navigation: Ziel-Abschnitt und umschließende Abschnitte öffnen.
        if (target && el && (target === el || target.contains(el) || el.contains(target))) setCollapsed(false);
      }
    };
    window.addEventListener(ADMIN_SECTIONS_EVENT, onEvent);
    return () => window.removeEventListener(ADMIN_SECTIONS_EVENT, onEvent);
  }, []);
  const bodyId = (id || "admin-section-" + key.replace(/[^A-Za-z0-9_-]+/g, "-")) + "-body";
  return (
    <section ref={ref} id={id} className="scroll-mt-20 rounded-lg border bg-white p-4 shadow-sm">
      <div className={"flex flex-wrap items-center gap-2" + (collapsed ? "" : " mb-3 border-b pb-2")}>
        <button data-help="admin.sectionToggle" type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left"
          aria-expanded={!collapsed} aria-controls={bodyId} onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? (description || "Aufklappen") : "Einklappen"}>
          <span aria-hidden="true" className={"inline-block text-gray-500 transition-transform" + (collapsed ? "" : " rotate-90")}>▶</span>
          <h2 className="text-base font-semibold text-gray-800">{title}</h2>
        </button>
        {helpId && <AdminPanelHelp helpId={helpId} title={typeof title === "string" ? title : undefined} />}
        {actions && !collapsed && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      <div id={bodyId} hidden={collapsed}>
        {description && <p className="mb-3 text-xs text-gray-500">{description}</p>}
        {children}
      </div>
    </section>
  );
}
