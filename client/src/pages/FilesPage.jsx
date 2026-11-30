// client/src/pages/FilesPage.jsx
//
// Zentrale Dateiablage (Route #/dateien).
// Rechte je Ordner und Rolle: kein Zugriff / Lesen / Schreiben (+ "alle übrigen Stabsstellen"); Unterordner erben.
// Admin/LtStb/LtStbStv dürfen immer alles.
// Anzeige: Ordnersymbol farbig = von der eigenen Rolle angelegt; Abzeichen am Symbol = eigenes Recht
// (✎ Schreiben, 👁 nur Lesen); Schloss = eingeschränkte Freigabe. Auswahlbox am Pfadanfang: Alle / Meine / Rolle X.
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
  const [dir, setDir] = useState(() => decodeURIComponent((window.location.hash.split("?path=")[1] || "")));
  const [data, setData] = useState({ folders: [], files: [] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [drag, setDrag] = useState(false);
  const [roles, setRoles] = useState([]);
  const [newFolder, setNewFolder] = useState(null);   // { name, access }
  const [editAccess, setEditAccess] = useState(null); // { name, access }
  // Filter: "all" | "mine" | "role:<id>" (Ordner, die von dieser Rolle angelegt wurden)
  // Standard beim Öffnen immer "Meine" (Ordner/Dateien der eigenen Stabsstelle); gilt, bis die Seite verlassen wird
  const [filter, setFilter] = useState("mine");
  useEffect(() => {
    fetch("/api/user/roles", { credentials: "include" }).then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d) => setRoles((d.roles || []).map((x) => ({ id: x.id, label: x.label || x.id })).filter((x) => x.id !== "Admin")))
      .catch(() => {});
  }, []);
  const input = useRef(null);
  const dirRef = useRef(dir);
  dirRef.current = dir;

  const load = useCallback(async () => {
    try { setData(await api(`/api/files?path=${encodeURIComponent(dirRef.current)}`)); setErr(""); }
    catch (e) { setErr(e.message); if (dirRef.current) setDir(""); }
  }, []);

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
        const { io } = await import("socket.io-client");
        if (destroyed) return;
        socket = io({ path: "/socket.io", transports: ["websocket", "polling"], withCredentials: true });
        socket.on("files:changed", (d) => { if ((d?.path || "") === dirRef.current) load(); });
      } catch { /* ohne Socket */ }
    })();
    return () => { destroyed = true; socket?.disconnect(); };
  }, [load]);

  const canWriteHere = (data.level || "write") === "write";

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
    try { await api("/api/files/rename", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: join(dir, name), name: next }) }); await load(); }
    catch (e) { setErr(e.message); }
  };
  const remove = async (name, isFolder) => {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`${isFolder ? "Ordner" : "Datei"} „${name}“ wirklich löschen?`)) return;
    try { await api(`/api/files?path=${encodeURIComponent(join(dir, name))}`, { method: "DELETE" }); await load(); }
    catch (e) { setErr(e.message); }
  };

  // Filtern: Alle / Meine (eigene Rolle hat angelegt bzw. hochgeladen) / von einer bestimmten Rolle
  const createdBy = (x) => String(x.createdRole ?? x.role ?? "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  const applyFilter = useCallback((list) => {
    if (filter === "mine") return list.filter((x) => x.mine);
    if (filter.startsWith("role:")) { const id = filter.slice(5).toLowerCase(); return list.filter((x) => createdBy(x).includes(id)); }
    return list;
  }, [filter]);
  const folders = useMemo(() => applyFilter(data.folders), [data.folders, applyFilter]);
  const files = useMemo(() => applyFilter(data.files), [data.files, applyFilter]);
  const hiddenByFilter = data.folders.length - folders.length + data.files.length - files.length;
  const myRoleText = (data.myRoles || []).filter((r) => r !== "Admin").map(roleLabel).join(", ");

  const crumbs = dir ? dir.split("/") : [];
  const dropProps = canWriteHere ? {
    onDragOver: (e) => { if (Array.from(e.dataTransfer?.types || []).includes("Files")) { e.preventDefault(); setDrag(true); } },
    onDragLeave: (e) => { if (e.currentTarget === e.target) setDrag(false); },
    onDrop: (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); setDrag(false); uploadFiles(e.dataTransfer.files); },
  } : {};

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      <header className="flex flex-wrap items-center gap-2 rounded border bg-white p-2 shadow-sm">
        <h1 className="mr-2 text-lg font-bold">Dateiablage</h1>
        {/* Pfad: Auswahlbox statt "Alle Dokumente" (Filter), danach die Unterordner */}
        <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Pfad">
          {dir && (
            <button type="button" className="rounded px-1 text-blue-700 hover:bg-blue-50" title="Zur obersten Ebene" aria-label="Zur obersten Ebene" onClick={() => setDir("")}>⌂</button>
          )}
          <select className={`rounded border px-2 py-1 ${filter !== "all" ? "border-amber-400 bg-amber-100 text-amber-900" : "text-blue-700"}`}
            value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Anzeigen" title="Welche Ordner und Dateien angezeigt werden">
            <option value="all">Alle Ordner &amp; Dateien</option>
            <option value="mine">Meine{myRoleText ? ` (${myRoleText})` : ""}</option>
            <optgroup label="Angelegt von Stabsstelle">
              {roles.map((r) => <option key={r.id} value={`role:${r.id}`}>{r.label}</option>)}
            </optgroup>
          </select>
          {crumbs.map((c, i) => (
            <React.Fragment key={i}>
              <span className="text-gray-400">/</span>
              <button type="button" className="text-blue-700 hover:underline" onClick={() => setDir(crumbs.slice(0, i + 1).join("/"))}>{c}</button>
            </React.Fragment>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">

          <button type="button" className="rounded border bg-white px-2 py-1 disabled:opacity-50" disabled={!canWriteHere}
            title={canWriteHere ? undefined : "Nur Leserecht in diesem Ordner"} onClick={() => setNewFolder({ name: "", access: null })}>Neuer Ordner</button>
          <input ref={input} type="file" multiple hidden onChange={(e) => { const f = e.target.files; uploadFiles(f); e.target.value = ""; }} />
          <button type="button" className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50" disabled={busy || !canWriteHere}
            title={canWriteHere ? undefined : "Nur Leserecht in diesem Ordner"} onClick={() => input.current?.click()}>
            {busy ? "Lade hoch …" : "Hochladen"}
          </button>
        </div>
      </header>

      {/* Legende */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs text-gray-600">
        <span className="flex items-center gap-1"><FolderIcon mine level="write" size={20} /> eigene Stabsstelle</span>
        <span className="flex items-center gap-1"><FolderIcon mine={false} level="write" size={20} /> andere</span>
        <span className="flex items-center gap-1"><span className="rounded-full bg-emerald-600 px-1.5 text-[11px] text-white">✎</span> Lesen &amp; Schreiben</span>
        <span className="flex items-center gap-1"><span className="rounded-full bg-slate-500 px-1.5 text-[11px] text-white">👁</span> nur Lesen</span>
        <span className="flex items-center gap-1"><FolderIcon mine={false} level="read" restricted size={20} /> eingeschränkte Freigabe</span>
      </div>

      {data.access && (
        <div className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-900">
          🔒 Freigabe dieses Ordners: {accessSummary(data.access, roleLabel)}
          {!canWriteHere && <b className="ml-2">– Sie haben hier nur Leserecht.</b>}
        </div>
      )}
      {newFolder && (
        <div className="grid gap-2 rounded border bg-white p-3 text-sm shadow-sm">
          <div className="font-semibold">Neuer Ordner in „{dir || "Alle Dokumente"}“</div>
          <input autoFocus className="w-72 rounded border px-2 py-1" placeholder="Name" value={newFolder.name} onChange={(e) => setNewFolder((f) => ({ ...f, name: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && mkdir()} />
          <AccessEditor roles={roles} myRoles={data.myRoles} parentAccess={data.access} roleLabel={roleLabel} ownerRoles={(data.myRoles || []).filter((r) => r !== "Admin")}
            value={newFolder.access} onChange={(access) => setNewFolder((f) => ({ ...f, access }))} />
          <div className="flex gap-2"><button type="button" className="rounded bg-blue-600 px-3 py-1 text-white" onClick={mkdir}>Anlegen</button><button type="button" className="underline" onClick={() => setNewFolder(null)}>Abbrechen</button></div>
        </div>
      )}
      {editAccess && (
        <div className="grid gap-2 rounded border bg-white p-3 text-sm shadow-sm">
          <div className="font-semibold">Freigabe für Ordner „{editAccess.name}“</div>
          <AccessEditor roles={roles} myRoles={data.myRoles} parentAccess={data.access} roleLabel={roleLabel}
            ownerRoles={String(data.folders.find((x) => x.name === editAccess.name)?.createdRole || "").split(",").map((x) => x.trim()).filter(Boolean)}
            value={editAccess.access} onChange={(access) => setEditAccess((f) => ({ ...f, access }))} />
          <div className="text-xs text-gray-500">Gilt auch für alle Unterordner und Dateien darin (sofern diese keine eigene Freigabe haben).</div>
          <div className="flex gap-2"><button type="button" className="rounded bg-blue-600 px-3 py-1 text-white" onClick={saveAccess}>Speichern</button><button type="button" className="underline" onClick={() => setEditAccess(null)}>Abbrechen</button></div>
        </div>
      )}
      {(err || msg) && <div className={`rounded px-2 py-1 text-sm ${err ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{err || msg}</div>}

      <div className={`relative min-h-0 flex-1 overflow-auto rounded border bg-white ${drag ? "ring-2 ring-blue-500" : ""}`} {...dropProps}>
        {drag && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-blue-50/80 text-blue-800">Dateien hier ablegen – werden in „{dir || "Alle Dokumente"}“ hochgeladen</div>}
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-600">
            <tr><th className="px-3 py-1.5">Name</th><th className="px-2">Größe</th><th className="px-2">Geändert</th><th className="px-2">Von</th><th className="px-2" /></tr>
          </thead>
          <tbody>
            {dir && (
              <tr className="border-t hover:bg-gray-50">
                <td className="px-3 py-1.5" colSpan={5}><button type="button" className="text-blue-700" onClick={() => setDir(crumbs.slice(0, -1).join("/"))}>⬑ übergeordneter Ordner</button></td>
              </tr>
            )}
            {folders.map((f) => (
              <tr key={`d-${f.name}`} className={`border-t hover:bg-gray-50 ${f.mine ? "bg-blue-50/60" : ""}`}>
                <td className="px-3 py-1.5">
                  <button type="button" className={`inline-flex items-center gap-2 font-medium ${f.mine ? "text-blue-900" : "text-gray-900"}`} onClick={() => setDir(join(dir, f.name))}>
                    <FolderIcon mine={f.mine} level={f.level} restricted={f.restricted} detail={accessSummary(f.access || f.effective, roleLabel)} />
                    {f.name}
                  </button>
                </td>
                <td className="px-2" /><td className="px-2 text-gray-500">{fmtDate(f.modified)}</td>
                <td className="px-2 text-gray-600">{f.by}{f.createdRole ? ` (${f.createdRole})` : ""}</td>
                <td className="px-2 text-right">
                  {f.canManage && <button type="button" className="mr-2 text-xs underline" onClick={() => setEditAccess({ name: f.name, access: f.access || null })}>Freigabe</button>}
                  {f.canEdit && (<>
                    <button type="button" className="mr-2 text-xs underline" onClick={() => rename(f.name)}>Umbenennen</button>
                    <button type="button" className="text-xs text-red-700 underline" onClick={() => remove(f.name, true)}>Löschen</button>
                  </>)}
                </td>
              </tr>
            ))}
            {hiddenByFilter > 0 && (
              <tr className="border-t"><td colSpan={5} className="px-3 py-1 text-xs text-gray-500">
                {hiddenByFilter} Einträge durch den Filter ausgeblendet – <button type="button" className="underline" onClick={() => setFilter("all")}>alle anzeigen</button>
              </td></tr>
            )}
            {files.map((f) => {
              const href = `/api/files/download?path=${encodeURIComponent(join(dir, f.name))}`;
              return (
                <tr key={`f-${f.name}`} className="border-t hover:bg-gray-50">
                  <td className="px-3 py-1.5">
                    <a className="inline-flex items-center gap-2 text-gray-900 hover:underline" href={href}><span className="text-2xl leading-none" aria-hidden="true">📄</span>{f.name}</a>
                    {viewable(f.name) && <a className="ml-2 text-xs text-blue-700 underline" href={`${href}&inline=1`} target="_blank" rel="noreferrer">ansehen</a>}
                  </td>
                  <td className="px-2 text-gray-600">{fmtSize(f.size)}</td>
                  <td className="px-2 text-gray-500">{fmtDate(f.modified)}</td>
                  <td className="px-2 text-gray-600">{f.by}{f.role ? ` (${f.role})` : ""}</td>
                  <td className="px-2 text-right">{f.canManage && (<>
                    <button type="button" className="mr-2 text-xs underline" onClick={() => rename(f.name)}>Umbenennen</button>
                    <button type="button" className="text-xs text-red-700 underline" onClick={() => remove(f.name, false)}>Löschen</button>
                  </>)}</td>
                </tr>
              );
            })}
            {!folders.length && !files.length && !hiddenByFilter && (
              <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-500">{canWriteHere ? "Leer – Dateien hochladen oder hierher ziehen." : "Leer."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
