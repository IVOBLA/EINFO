import { acquireLiveSocket } from "../utils/liveSocket.js";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
// client/src/pages/FilesPage.jsx
//
// Zentrale Dateiablage (Route #/dateien).
// Rechte je Ordner und Rolle: kein Zugriff / Lesen / Schreiben (+ "alle übrigen Stabsstellen"); Unterordner erben.
// Admin/LtStb/LtStbStv dürfen immer alles.
// Anzeige: Ordnersymbol farbig = von der eigenen Rolle angelegt; Abzeichen am Symbol = eigenes Recht
// (✎ Schreiben, 👁 nur Lesen); Schloss = eingeschränkte Freigabe.
// Aufbau wie der Windows-Explorer: Adressleiste (Zurück/Vor/Hoch/Aktualisieren + Pfad), Befehlsleiste (Neu, Umbenennen,
// Löschen, Freigabe, Herunterladen, Sortieren), links der Navigationsbereich (Meine / Alle / angelegt von Stabsstelle),
// rechts die Detailliste – Ordner per Klick öffnen, Checkbox zur Auswahl; Dateien per Doppelklick öffnen.
// Ordner, Hochladen (Button oder Dateien auf die Liste ziehen), Herunterladen, PDF/Bilder ansehen,
// Umbenennen/Löschen (wer angelegt hat, LtStb, LtStbStv, Admin – nur mit Schreibrecht im Ordner).
// Im Ordner der eigenen Stabsstelle (und darunter) gilt immer Lesen & Schreiben.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

async function api(url, opts = {}) {
  const res = await fetch(url, { credentials: "include", cache: "no-store", ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) throw new Error(data?.error || (res.status === 413 ? "Datei zu groß" : `Fehler ${res.status}`));
  return data;
}
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const join = (a, b) => (a ? `${a}/${b}` : b);
const viewable = (name) => /\.(pdf|png|jpe?g|gif|webp)$/i.test(name);
const postJson = (url, body) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const OWN_COLOR = "var(--col-accent, #1e40af)"; // eigene Stabsstelle
const OTHER_COLOR = "#f59e0b";                   // andere

/** Ordnersymbol: Farbe = eigene Rolle / andere; Abzeichen = eigenes Recht (✎ Schreiben, 👁 Lesen) */
export function FolderIcon({ mine, level, restricted, detail = "", size = 30 }) {
  const write = level === "write";
  const title = `${mine ? "Ordner der eigenen Stabsstelle" : "Ordner"} – ${write ? "Lesen & Schreiben" : "nur Lesen"}`
    + (restricted ? ` – eingeschränkte Freigabe${detail ? `: ${detail}` : ""}` : "");
  return (
    <span className="relative inline-block shrink-0 align-middle" style={{ width: size + 6, height: size }} title={title} aria-label={title} role="img">
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"
          fill={mine ? OWN_COLOR : OTHER_COLOR} stroke={mine ? OWN_COLOR : "#d97706"} strokeWidth="0.8" />
        {restricted && <path d="M9.5 12.5v-1a2.5 2.5 0 0 1 5 0v1h.5v4h-6v-4zm1.2 0h2.6v-1a1.3 1.3 0 0 0-2.6 0z" fill="#fff" />}
      </svg>
      <span className={`absolute -bottom-1 right-0 flex items-center justify-center rounded-full border border-white leading-none text-white ${write ? "bg-emerald-600" : "bg-slate-500"}`}
        style={{ width: Math.round(size * 0.6), height: Math.round(size * 0.6), fontSize: Math.round(size * 0.38) }}
        aria-hidden="true">{write ? "✎" : "👁"}</span>
    </span>
  );
}

/** Kurztext einer Freigabe, z. B. "S2 ✎ · S3 👁 · übrige –" */
function accessSummary(acc, roleLabel) {
  if (!acc) return "";
  const sym = { write: "✎", read: "👁", none: "–" };
  const parts = Object.entries(acc.roles || {}).map(([r, l]) => `${roleLabel(r)} ${sym[l]}`);
  parts.push(`übrige ${sym[acc.others || "none"]}`);
  return parts.join(" · ");
}

/** Auswahl kein Zugriff / Lesen / Schreiben */
function Sel({ value, onChange, label, disabled = false, title }) {
  return (
    <select className="rounded border px-1.5 py-0.5 text-sm disabled:bg-gray-100" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
      disabled={disabled} title={title}>
      <option value="none">kein Zugriff</option><option value="read">👁 Lesen</option><option value="write">✎ Schreiben</option>
    </select>
  );
}

/**
 * Freigabe bearbeiten. value: null = wie übergeordneter Ordner, sonst { others, roles: { id: level } }.
 * Pro Rolle: kein Zugriff / Lesen / Schreiben; "alle übrigen" gilt für nicht aufgeführte Rollen.
 */
function AccessEditor({ roles, value, onChange, myRoles, parentAccess, roleLabel, ownerRoles = [] }) {
  const own = !!value;
  // Anlegende Stabsstelle: im eigenen Ordner immer Lesen & Schreiben (nicht änderbar)
  const owners = new Set(ownerRoles.map((r) => String(r).toLowerCase()));
  const acc = value || { others: "none", roles: {} };
  const levelOf = (id) => acc.roles?.[id] ?? acc.others ?? "none";
  const setRole = (id, lvl) => onChange({ ...acc, roles: { ...acc.roles, [id]: lvl } });
  const startOwn = () => {
    // Start: eigene Rolle(n) schreiben, übrige wie bisher geerbt (oder kein Zugriff)
    const base = parentAccess ? { others: parentAccess.others, roles: { ...parentAccess.roles } } : { others: "none", roles: {} };
    (myRoles || []).filter((r) => r !== "Admin").forEach((r) => { base.roles[r] = "write"; });
    onChange(base);
  };
  return (
    <div className="grid gap-1.5 text-sm">
      <label className="flex items-center gap-2"><input type="radio" checked={!own} onChange={() => onChange(null)} />
        {parentAccess ? `Wie übergeordneter Ordner (${accessSummary(parentAccess, roleLabel)}) – Änderungen dort gelten mit` : "Für alle Stabsstellen: Lesen & Schreiben"}
      </label>
      <label className="flex items-center gap-2"><input type="radio" checked={own} onChange={() => !own && startOwn()} /> Eigene Freigabe je Rolle:</label>
      {own && (
        <div className="ml-6 grid gap-1">
          <div className="grid max-w-xl grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4 gap-y-1">
            {roles.map((r) => (
              <label key={r.id} className="flex items-center justify-between gap-2 rounded border bg-gray-50 px-2 py-1">
                <span className="truncate">{r.label}</span>
                {owners.has(r.id.toLowerCase())
                  ? <Sel value="write" onChange={() => {}} disabled label={`Recht für ${r.label}`} title="Eigene Stabsstelle: immer Lesen & Schreiben" />
                  : <Sel value={levelOf(r.id)} onChange={(l) => setRole(r.id, l)} label={`Recht für ${r.label}`} />}
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2">Alle übrigen Stabsstellen:
            <Sel value={acc.others || "none"} onChange={(l) => onChange({ ...acc, others: l })} label="Recht für alle übrigen" />
          </label>
          <span className="text-xs text-gray-500">LtStb, LtStbStv und Admin dürfen immer alles. Die Stabsstelle, die den Ordner angelegt hat, hat darin immer Lesen &amp; Schreiben.</span>
        </div>
      )}
    </div>
  );
}

export default function FilesPage() {
  const {user,authEpoch}=useUserAuth()||{};
  const [dir, setDirState] = useState(() => decodeURIComponent((window.location.hash.split("?path=")[1] || "")));
  const [data, setData] = useState({ folders: [], files: [], level: "read", loadedDir: null });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [drag, setDrag] = useState(false);
  const [moveTarget, setMoveTarget] = useState(null);
  const draggedFile = useRef(null);
  const [roles, setRoles] = useState([]);
  const [newFolder, setNewFolder] = useState(null);   // { name, access }
  const [editAccess, setEditAccess] = useState(null); // { name, access }
  const [selected, setSelected] = useState(null);     // { kind: "d"|"f", name }
  const [menu, setMenu] = useState(null);             // "neu" | "sort" | null
  const [sort, setSort] = useState({ key: "name", dir: 1 });
  const [query, setQuery] = useState("");             // Suche im Kopfbereich (Name, Von)
  // Standard beim Öffnen immer "Meine" (Ordner/Dateien der eigenen Stabsstelle); gilt, bis die Seite verlassen wird
  const [filter, setFilter] = useState("mine");
  // Verlauf für Zurück/Vor (wie im Explorer)
  const [hist, setHist] = useState(() => ({ list: [dir], pos: 0 }));
  const setDir = useCallback((d, fromHistory = false) => {
    setDirState(d);
    setSelected(null);
    if (!fromHistory) setHist((h) => (h.list[h.pos] === d ? h : { list: [...h.list.slice(0, h.pos + 1), d], pos: h.pos + 1 }));
  }, []);
  const goHist = (delta) => setHist((h) => {
    const pos = Math.min(h.list.length - 1, Math.max(0, h.pos + delta));
    if (pos !== h.pos) setDir(h.list[pos], true);
    return { ...h, pos };
  });

  useEffect(() => {
    fetch("/api/user/roles", { credentials: "include" }).then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d) => setRoles((d.roles || []).map((x) => ({ id: x.id, label: x.label || x.id })).filter((x) => x.id !== "Admin")))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);
  const input = useRef(null);
  const loadSequence = useRef(0);
  const dirRef = useRef(dir);
  dirRef.current = dir;

  const load = useCallback(async () => {
    const requestedDir = dirRef.current;
    const seq = ++loadSequence.current;
    try {
      const result = await api(`/api/files?path=${encodeURIComponent(requestedDir)}`);
      if (seq !== loadSequence.current || requestedDir !== dirRef.current) return;
      setData({ ...result, loadedDir: requestedDir }); setErr("");
    } catch (e) {
      if (seq !== loadSequence.current || requestedDir !== dirRef.current) return;
      setErr(e.message); if (requestedDir) setDir("");
    }
  }, [setDir]);

  useEffect(() => {
    const base = window.location.hash.split("?")[0] || "#/dateien";
    const want = dir ? `${base}?path=${encodeURIComponent(dir)}` : base;
    if (window.location.hash !== want) window.history.replaceState(null, "", want);
    load();
  }, [dir, load]);

  useEffect(() => {
    let socket = null, destroyed = false;
    (async () => {
      try {
        if(!user)return;
        socket=await acquireLiveSocket();
        if(destroyed){socket.disconnect();return;}
        socket.on("files:changed", (d) => { if (d?.refresh || (d?.path || "") === dirRef.current) load(); });
        socket.on("connect",()=>load());
        socket.connect();
      } catch { /* ohne Socket */ }
    })();
    return () => { destroyed = true; socket?.disconnect(); };
  }, [load,user,authEpoch]);

  const loadedHere = data.loadedDir === dir;
  const canWriteHere = loadedHere && (data.level || "write") === "write";

  const uploadFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    if (!canWriteHere) { setErr("In diesem Ordner haben Sie nur Leserecht."); return; }
    setBusy(true); setErr(""); setMsg("");
    try {
      const form = new FormData();
      files.forEach((f) => form.append("files", f, f.name));
      const r = await api(`/api/files/upload?path=${encodeURIComponent(dir)}`, { method: "POST", body: form });
      setMsg(`${r.files.length} Datei(en) hochgeladen.`);
      await load();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  const mkdir = async () => {
    if (!newFolder?.name?.trim()) return;
    try { await postJson("/api/files/folder", { path: dir, name: newFolder.name, access: newFolder.access }); setNewFolder(null); await load(); }
    catch (e) { setErr(e.message); }
  };
  const saveAccess = async () => {
    try { await postJson("/api/files/access", { path: join(dir, editAccess.name), access: editAccess.access }); setEditAccess(null); await load(); }
    catch (e) { setErr(e.message); }
  };
  const roleLabel = useCallback((id) => roles.find((r) => r.id === id)?.label || id, [roles]);
  const rename = async (name) => {
    // eslint-disable-next-line no-alert
    const next = window.prompt("Neuer Name:", name);
    if (!next || next === name) return;
    try { await api("/api/files/rename", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: join(dir, name), name: next }) }); setSelected(null); await load(); }
    catch (e) { setErr(e.message); }
  };
  const remove = async (name, isFolder) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`${isFolder ? "Ordner" : "Datei"} „${name}“ wirklich löschen?`)) return;
    try { await api(`/api/files?path=${encodeURIComponent(join(dir, name))}`, { method: "DELETE" }); setSelected(null); await load(); }
    catch (e) { setErr(e.message); }
  };

  // Filtern (linker Bereich): Meine / Alle / angelegt von Stabsstelle
  const createdBy = (x) => String(x.createdRole ?? x.role ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  const applyFilter = useCallback((list) => {
    const q = query.trim().toLowerCase();
    const hit = (x) => !q || `${x.name} ${x.by || ""} ${x.createdRole || x.role || ""}`.toLowerCase().includes(q);
    if (filter === "mine") return list.filter((x) => x.mine && hit(x));
    if (filter.startsWith("role:")) { const id = filter.slice(5).toLowerCase(); return list.filter((x) => createdBy(x).includes(id) && hit(x)); }
    return list.filter(hit);
  }, [filter, query]);
  // Sortieren wie im Explorer: Ordner immer zuerst, dann nach Spalte
  const typeOf = (f) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(f.name); return m ? `${m[1].toUpperCase()}-Datei` : "Datei"; };
  const sorter = useCallback((kind) => (a, b) => {
    const k = sort.key;
    let va, vb;
    if (k === "modified") { va = a.modified || ""; vb = b.modified || ""; }
    else if (k === "size") { va = a.size || 0; vb = b.size || 0; }
    else if (k === "type") { va = kind === "f" ? typeOf(a) : ""; vb = kind === "f" ? typeOf(b) : ""; }
    else if (k === "by") { va = a.by || ""; vb = b.by || ""; }
    else { va = a.name; vb = b.name; }
    const c = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "de", { numeric: true });
    return (c || a.name.localeCompare(b.name, "de", { numeric: true })) * sort.dir;
  }, [sort]);
  const folders = useMemo(() => loadedHere ? applyFilter(data.folders).sort(sorter("d")) : [], [loadedHere, data.folders, applyFilter, sorter]);
  const files = useMemo(() => loadedHere ? applyFilter(data.files).sort(sorter("f")) : [], [loadedHere, data.files, applyFilter, sorter]);
  const hiddenByFilter = loadedHere ? data.folders.length - folders.length + data.files.length - files.length : 0;
  const myRoleText = (data.myRoles || []).filter((r) => r !== "Admin").map(roleLabel).join(", ");

  const crumbs = dir ? dir.split("/") : [];
  const helpText = [
    canWriteHere ? "Ihr Recht hier: Lesen & Schreiben" : "Ihr Recht hier: nur Lesen (Hochladen und neue Ordner nicht möglich)",
    data.access ? `Freigabe dieses Ordners: ${accessSummary(data.access, roleLabel)}` : "Freigabe: alle Stabsstellen",
    "",
    "Symbole:",
    "Ordner blau = eigene Stabsstelle (dort immer Lesen & Schreiben), orange = andere",
    "✎ = Lesen & Schreiben · 👁 = nur Lesen · Schloss = eingeschränkte Freigabe",
    "Details zur Freigabe: Maus auf das Ordnersymbol",
    "",
    "Ordner: Klick = öffnen, Checkbox = auswählen (Umbenennen/Freigabe/Löschen)",
    "Dateien: Klick = auswählen, Doppelklick = öffnen; Dateien hierher ziehen = hochladen",
  ].join("\n");

  // Ausgewählter Eintrag + was damit möglich ist (Befehlsleiste)
  // Nur sichtbare Einträge gelten als ausgewählt (durch Filter/Suche ausgeblendete nicht – Codex #842)
  const selFolder = selected?.kind === "d" ? folders.find((f) => f.name === selected.name) : null;
  const selFile = selected?.kind === "f" ? files.find((f) => f.name === selected.name) : null;
  const sel = selFolder || selFile;
  const canRename = selFolder ? selFolder.canEdit : selFile ? selFile.canManage : false;
  const hrefOf = (name) => `/api/files/download?path=${encodeURIComponent(join(dir, name))}`;
  const openEntry = (kind, name) => {
    if (kind === "d") setDir(join(dir, name));
    else if (viewable(name)) window.open(`${hrefOf(name)}&inline=1`, "_blank", "noopener");
    else window.location.href = hrefOf(name);
  };

  const moveTo = async (source, targetFolder) => {
    if (!source || busy) return;
    if (!window.confirm("Datei verschieben? Sie übernimmt die Zugriffsrechte des Zielordners.")) return;
    setBusy(true); setErr(""); setMsg("");
    try {
      await postJson("/api/files/move",{path:source,targetFolder,confirm:true});
      setSelected(null); await load(); setMsg("Datei verschoben.");
    } catch(e) { setErr(e.message); } finally {setBusy(false);}
  };
  const folderDrop = (f) => ({
    onDragOver:e=> {
      if (!draggedFile.current || f.level !== "write" || busy) return;
      e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect="move"; setMoveTarget(f.name);
    },
    onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget))setMoveTarget(null);},
    onDrop:e=>{
      if(!draggedFile.current)return;
      e.preventDefault(); e.stopPropagation();
      const source=draggedFile.current; draggedFile.current=null; setMoveTarget(null);
      if(f.level === "write")void moveTo(source,join(dir,f.name));
    }
  });

  const dropProps = canWriteHere ? {
    onDragOver: (e) => { if (Array.from(e.dataTransfer?.types || []).includes("Files")) { e.preventDefault(); setDrag(true); } },
    onDragLeave: (e) => { if (e.currentTarget === e.target) setDrag(false); },
    onDrop: (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); setDrag(false); uploadFiles(e.dataTransfer.files); },
  } : {};

  const NavBtn = ({ title, onClick, disabled, children }) => (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled}
      className="flex h-8 w-8 items-center justify-center rounded text-lg text-gray-700 hover:bg-gray-200 disabled:text-gray-300 disabled:hover:bg-transparent">{children}</button>
  );
  const CmdBtn = ({ title, onClick, disabled, children, label }) => (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled}
      className="flex h-8 items-center gap-1.5 rounded px-2 text-sm text-gray-800 hover:bg-gray-200 disabled:text-gray-300 disabled:hover:bg-transparent">
      <span className="text-base leading-none" aria-hidden="true">{children}</span>{label && <span>{label}</span>}
    </button>
  );
  const SideItem = ({ value, icon, children }) => (
    // Wie im Explorer: Klick im linken Bereich springt an den Anfang der Dateiablage (oberste Ebene) mit dieser Auswahl
    <button type="button" onClick={() => { setFilter(value); if (dir) setDir(""); }} aria-current={filter === value ? "true" : undefined}
      className={`flex w-full items-center gap-2 rounded px-3 py-1.5 text-left text-sm ${filter === value ? "bg-blue-100 font-medium text-gray-900" : "text-gray-700 hover:bg-gray-100"}`}>
      <span className="w-5 text-center" aria-hidden="true">{icon}</span><span className="truncate">{children}</span>
    </button>
  );
  const Th = ({ k, children, className = "" }) => (
    <th className={`select-none border-r border-gray-100 px-2 py-1.5 font-normal ${className}`}>
      <button type="button" className="flex w-full items-center gap-1 text-left hover:text-gray-900"
        onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? -s.dir : 1 }))}>
        {children}{sort.key === k && <span className="text-[10px] text-gray-500">{sort.dir > 0 ? "▲" : "▼"}</span>}
      </button>
    </th>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Kopfbereich wie Aufgabenboard (aufg-header) */}
      <header className="aufg-header !mb-0">
        <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Dateiablage</h1>
        <div className="flex w-full flex-wrap items-center gap-2.5 md:ml-auto md:w-auto md:justify-end">
          <input className="search-input w-full max-w-full sm:w-64 md:w-72" placeholder="Suche Name / Von…" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Im Ordner suchen" />
          {canWriteHere&&<button type="button" className="btn-primary" disabled={busy} title={canWriteHere ? "Dateien hochladen" : "Nur Leserecht in diesem Ordner"}
            onClick={() => input.current?.click()}>{busy ? "Lade hoch …" : "+ Hochladen"}</button>}
          <button type="button" className="btn-secondary" onClick={load}>Aktualisieren</button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-white shadow-sm">
      {/* Adressleiste */}
      <div className="flex items-center gap-1 border-b px-2 py-1.5">
        <NavBtn title="Zurück" onClick={() => goHist(-1)} disabled={hist.pos <= 0}>←</NavBtn>
        <NavBtn title="Vor" onClick={() => goHist(1)} disabled={hist.pos >= hist.list.length - 1}>→</NavBtn>
        <NavBtn title="Eine Ebene höher" onClick={() => setDir(crumbs.slice(0, -1).join("/"))} disabled={!dir}>↑</NavBtn>
        <NavBtn title="Aktualisieren" onClick={load}>↻</NavBtn>
        <nav aria-label="Pfad" className="ml-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-md border bg-gray-50 px-2 py-1 text-sm">
          <button type="button" className="flex shrink-0 items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-gray-200" onClick={() => setDir("")}>
            <span aria-hidden="true">🗂</span> Dateiablage
          </button>
          {crumbs.map((c, i) => (
            <React.Fragment key={i}>
              <span className="text-gray-400" aria-hidden="true">›</span>
              <button type="button" className="shrink-0 rounded px-1.5 py-0.5 hover:bg-gray-200" onClick={() => setDir(crumbs.slice(0, i + 1).join("/"))}>{c}</button>
            </React.Fragment>
          ))}
          <span tabIndex={0} className={`ml-auto shrink-0 cursor-help select-none rounded-full px-1.5 text-xs ${canWriteHere ? "text-gray-400 hover:text-gray-700" : "bg-slate-200 text-slate-700"}`}
            title={helpText} aria-label={helpText}>{canWriteHere ? "ⓘ" : "👁 ⓘ"}</span>
        </nav>
      </div>

      {/* Befehlsleiste */}
      <div className="flex flex-wrap items-center gap-0.5 border-b px-2 py-1">
        <div className="relative">
          {canWriteHere&&<><button type="button" disabled={busy} title={canWriteHere ? "Neu" : "Nur Leserecht in diesem Ordner"}
            onClick={(e) => { e.stopPropagation(); setMenu(menu === "neu" ? null : "neu"); }}
            className="flex h-8 items-center gap-1.5 rounded px-2 text-sm text-gray-800 hover:bg-gray-200 disabled:text-gray-300">
            <span className="text-lg leading-none" aria-hidden="true">⊕</span> {busy ? "Lade hoch …" : "Neu"} <span className="text-[10px]">▾</span>
          </button>
          {menu === "neu" && (
            <div className="absolute left-0 top-full z-30 mt-1 w-48 rounded-md border bg-white py-1 text-sm shadow-lg" role="menu">
              <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-gray-100" onClick={() => setNewFolder({ name: "", access: null })}>
                <FolderIcon mine level="write" size={16} /> Ordner
              </button>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-gray-100" onClick={() => input.current?.click()}>
                <span className="w-[22px] text-center">⤒</span> Dateien hochladen …
              </button>
            </div>
          )}</>}
          <input ref={input} type="file" multiple hidden onChange={(e) => { const f = e.target.files; uploadFiles(f); e.target.value = ""; }} />
        </div>
        <span className="mx-1 h-5 w-px bg-gray-200" />
        <CmdBtn title="Öffnen" onClick={() => sel && openEntry(selected.kind, sel.name)} disabled={!sel}>📂</CmdBtn>
        <CmdBtn title="Herunterladen" onClick={() => { if (selFile) window.location.href = hrefOf(selFile.name); }} disabled={!selFile}>⤓</CmdBtn>
        <CmdBtn title="Als E-Mail-Anhang versenden" onClick={() => { if(selFile) window.location.hash = "/postfach?attach=" + encodeURIComponent(join(dir,selFile.name)); }} disabled={!selFile}>✉</CmdBtn>
        {(sel?canRename:canWriteHere)&&<CmdBtn title="Umbenennen" onClick={() => sel && rename(sel.name)} disabled={!canRename}>✎</CmdBtn>}
        {(sel?selFolder?.canManage:canWriteHere)&&<CmdBtn title="Freigabe" onClick={() => selFolder && setEditAccess({ name: selFolder.name, access: selFolder.access || null })} disabled={!selFolder?.canManage}>🔒</CmdBtn>}
        {(sel?canRename:canWriteHere)&&<CmdBtn title="Löschen" onClick={() => sel && remove(sel.name, !!selFolder)} disabled={!canRename}>🗑</CmdBtn>}
        <span className="mx-1 h-5 w-px bg-gray-200" />
        <div className="relative">
          <button type="button" onClick={(e) => { e.stopPropagation(); setMenu(menu === "sort" ? null : "sort"); }}
            className="flex h-8 items-center gap-1.5 rounded px-2 text-sm text-gray-800 hover:bg-gray-200">
            <span aria-hidden="true">⇅</span> Sortieren <span className="text-[10px]">▾</span>
          </button>
          {menu === "sort" && (
            <div className="absolute left-0 top-full z-30 mt-1 w-48 rounded-md border bg-white py-1 text-sm shadow-lg" role="menu">
              {[["name", "Name"], ["modified", "Änderungsdatum"], ["type", "Typ"], ["size", "Größe"], ["by", "Von"]].map(([k, l]) => (
                <button key={k} type="button" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-gray-100" onClick={() => setSort((s) => ({ ...s, key: k }))}>
                  <span className="w-4">{sort.key === k ? "●" : ""}</span>{l}
                </button>
              ))}
              <div className="my-1 border-t" />
              <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-gray-100" onClick={() => setSort((s) => ({ ...s, dir: 1 }))}><span className="w-4">{sort.dir > 0 ? "●" : ""}</span>Aufsteigend</button>
              <button type="button" className="flex w-full items-center gap-2 px-3 py-1.5 hover:bg-gray-100" onClick={() => setSort((s) => ({ ...s, dir: -1 }))}><span className="w-4">{sort.dir < 0 ? "●" : ""}</span>Absteigend</button>
            </div>
          )}
        </div>
        {(err || msg) && <span className={`ml-auto truncate px-2 text-sm ${err ? "text-red-700" : "text-green-700"}`}>{err || msg}</span>}
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Navigationsbereich links: was angezeigt wird */}
        <aside className="w-52 shrink-0 overflow-y-auto border-r py-2" aria-label="Anzeigen">
          <SideItem value="mine" icon="🏠">Meine{myRoleText ? ` (${myRoleText})` : ""}</SideItem>
          <SideItem value="all" icon="🗂">Alle Ordner &amp; Dateien</SideItem>
          <div className="mt-3 px-3 pb-1 text-xs text-gray-500">Angelegt von Stabsstelle</div>
          {roles.map((r) => <SideItem key={r.id} value={`role:${r.id}`} icon="👥">{r.label}</SideItem>)}
        </aside>

        {/* Detailliste */}
        <div className={`relative min-w-0 flex-1 overflow-auto ${drag ? "ring-2 ring-inset ring-blue-500" : ""}`} {...dropProps}
          onClick={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          {drag && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-blue-50/80 text-blue-800">Dateien hier ablegen – werden in „{dir || "Dateiablage"}“ hochgeladen</div>}
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-[5] bg-white text-left text-xs text-gray-600 shadow-[0_1px_0_#e5e7eb]">
              <tr>
                <Th k="name" className="pl-4">Name</Th>
                <Th k="modified" className="w-40">Änderungsdatum</Th>
                <Th k="type" className="w-32">Typ</Th>
                <Th k="size" className="w-24 text-right">Größe</Th>
                <Th k="by" className="w-44">Von</Th>
              </tr>
            </thead>
            <tbody>
              {folders.map((f) => {
                const isSel = selected?.kind === "d" && selected.name === f.name;
                return (
                  <tr key={`d-${f.name}`} tabIndex={0} aria-selected={isSel} {...folderDrop(f)}
                    onClick={() => openEntry("d", f.name)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter") { e.preventDefault(); openEntry("d", f.name); }
                      if (e.key === " ") { e.preventDefault(); setSelected(isSel ? null : { kind: "d", name: f.name }); }
                    }}
                    className={`cursor-pointer outline-none ${moveTarget === f.name ? "bg-green-100 ring-2 ring-green-500" : isSel ? "bg-blue-100" : "hover:bg-blue-50"} focus-visible:ring-1 focus-visible:ring-blue-400`}>
                    <td className="py-1 pl-4 pr-2">
                      <span className={`inline-flex items-center gap-2 ${f.mine ? "font-medium text-blue-900" : "text-gray-900"}`}>
                        <label className="inline-flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center"
                          title="Ordner auswählen (Umbenennen, Freigabe, Löschen)" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={isSel}
                            aria-label={`Ordner „${f.name}“ auswählen`}
                            onChange={(e) => setSelected(e.target.checked ? { kind: "d", name: f.name } : null)} />
                        </label>
                        <FolderIcon mine={f.mine} level={f.level} restricted={f.restricted} detail={accessSummary(f.access || f.effective, roleLabel)} />
                        {f.name}
                      </span>
                    </td>
                    <td className="px-2 text-gray-600">{fmtDate(f.modified)}</td>
                    <td className="px-2 text-gray-600">Dateiordner</td>
                    <td className="px-2" />
                    <td className="truncate px-2 text-gray-600">{f.by}{f.createdRole ? ` (${f.createdRole})` : ""}</td>
                  </tr>
                );
              })}
              {files.map((f) => {
                const isSel = selected?.kind === "f" && selected.name === f.name;
                return (
                  <tr key={`f-${f.name}`} tabIndex={0} aria-selected={isSel}
                    draggable={!!f.canManage && canWriteHere && !busy}
                    onDragStart={e=>{ if(!f.canManage || !canWriteHere || busy){e.preventDefault();return;} draggedFile.current=join(dir,f.name); e.dataTransfer.effectAllowed="move"; e.dataTransfer.setData("application/x-einfo-file",draggedFile.current); }}
                    onDragEnd={()=>{draggedFile.current=null;setMoveTarget(null);}}
                    onClick={() => setSelected({ kind: "f", name: f.name })} onDoubleClick={() => openEntry("f", f.name)}
                    onKeyDown={(e) => { if (e.key === "Enter") openEntry("f", f.name); }}
                    className={`cursor-default outline-none ${isSel ? "bg-blue-100" : "hover:bg-blue-50"} focus-visible:ring-1 focus-visible:ring-blue-400`}>
                    <td className="py-1 pl-4 pr-2">
                      <span className="inline-flex items-center gap-2 text-gray-900">
                        <span className="w-9 text-center text-2xl leading-none" aria-hidden="true">📄</span>{f.name}
                      </span>
                    </td>
                    <td className="px-2 text-gray-600">{fmtDate(f.modified)}</td>
                    <td className="px-2 text-gray-600">{typeOf(f)}</td>
                    <td className="px-2 text-right text-gray-600">{fmtSize(f.size)}</td>
                    <td className="truncate px-2 text-gray-600">{f.by}{f.role ? ` (${f.role})` : ""}</td>
                  </tr>
                );
              })}
              {!folders.length && !files.length && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">
                  {!loadedHere ? "Ordner wird geladen …" : hiddenByFilter ? "Keine Einträge für diese Auswahl." : canWriteHere ? "Dieser Ordner ist leer – Dateien hierher ziehen oder „Neu“." : "Dieser Ordner ist leer."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Statusleiste wie im Explorer */}
      <div className="flex items-center gap-3 border-t px-3 py-1 text-xs text-gray-600">
        <span>{folders.length + files.length} {folders.length + files.length === 1 ? "Element" : "Elemente"}</span>
        {sel && <span>1 Element ausgewählt{selFile ? ` · ${fmtSize(selFile.size)}` : ""}</span>}
        {hiddenByFilter > 0 && (
          <span className="ml-auto" title="Durch die Auswahl links ausgeblendet">
            {hiddenByFilter} ausgeblendet – <button type="button" className="underline" onClick={() => setFilter("all")}>alle anzeigen</button>
          </span>
        )}
      </div>

      </div>

      {/* Dialoge */}
      {(newFolder || editAccess) && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30" onClick={() => { setNewFolder(null); setEditAccess(null); }}>
          <div className="grid max-h-[85vh] w-[min(720px,95vw)] gap-3 overflow-auto rounded-lg bg-white p-4 text-sm shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            {newFolder && (<>
              <div className="text-base font-semibold">Neuer Ordner in „{dir || "Dateiablage"}“</div>
              <input autoFocus className="w-full rounded border px-2 py-1" placeholder="Name" value={newFolder.name} onChange={(e) => setNewFolder((f) => ({ ...f, name: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && mkdir()} />
              <AccessEditor roles={roles} myRoles={data.myRoles} parentAccess={data.access} roleLabel={roleLabel} ownerRoles={(data.myRoles || []).filter((r) => r !== "Admin")}
                value={newFolder.access} onChange={(access) => setNewFolder((f) => ({ ...f, access }))} />
              <div className="flex justify-end gap-2"><button type="button" className="rounded border px-3 py-1" onClick={() => setNewFolder(null)}>Abbrechen</button><button type="button" className="rounded bg-blue-600 px-3 py-1 text-white" onClick={mkdir}>Anlegen</button></div>
            </>)}
            {editAccess && (<>
              <div className="text-base font-semibold" title="Gilt auch für alle Unterordner und Dateien darin (sofern diese keine eigene Freigabe haben)">Freigabe für Ordner „{editAccess.name}“</div>
              <AccessEditor roles={roles} myRoles={data.myRoles} parentAccess={data.access} roleLabel={roleLabel}
                ownerRoles={String(data.folders.find((x) => x.name === editAccess.name)?.createdRole || "").split(",").map((x) => x.trim()).filter(Boolean)}
                value={editAccess.access} onChange={(access) => setEditAccess((f) => ({ ...f, access }))} />
              <div className="flex justify-end gap-2"><button type="button" className="rounded border px-3 py-1" onClick={() => setEditAccess(null)}>Abbrechen</button><button type="button" className="rounded bg-blue-600 px-3 py-1 text-white" onClick={saveAccess}>Speichern</button></div>
            </>)}
          </div>
        </div>
      )}
    </div>
  );
}
