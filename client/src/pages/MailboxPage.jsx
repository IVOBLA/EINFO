import {operationalHeaders} from "../utils/operationalScope.js";
import { acquireLiveSocket } from "../utils/liveSocket.js";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
// client/src/pages/MailboxPage.jsx
//
// E-Mail-Postfach je Stabsstelle (Route #/postfach). Eigene Rolle; LtStb/LtStbStv sehen alle Postfächer.
//   - Eingang / Gesendet, Lesen, Antworten, Neue E-Mail (WYSIWYG mit Farben), Löschen, Anhänge
//   - Vorlage der Stabsstelle (eine je Postfach, Adminpanel) wird beim Schreiben/Antworten automatisch eingesetzt
//   - Postfach mit "Versand nach Bestätigung" (Meldestelle): Mail wartet, bis der LtStb den Protokolleintrag bestätigt
//   - "Ins Protokoll" bei empfangenen und gesendeten Mails (Infotyp wählbar)
//   - Beim Senden: Schalter "Ins Protokoll" -> Eintrag "aus"; Antworten darauf legt der Server
//     automatisch als Eintrag "ein" an (ZU = Nummer des Sende-Eintrags)
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import RichTextEditor from "../components/RichTextEditor.jsx";
import { contactsList } from "../api";
import {mailDeletionPrompt,toggleMailSelection,visibleMailboxes} from "../utils/mailboxSelection.mjs";

const INFOTYPES = [["Information", "Info"], ["Auftrag", "Auftrag"], ["Lagemeldung", "Lage"]];

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { "Content-Type": "application/json", ...(opts.headers || {}) } : opts.headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) throw Object.assign(new Error(data?.error || `Fehler ${res.status}`), { status: res.status, data });
  return data;
}

const fmtAddr = (a) => (a?.name ? `${a.name} <${a.address}>` : a?.address || "");
const fmtDate = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("de-AT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
};
const escapeHtml = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const textToHtml = (t) => String(t || "").split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");

/** Platzhalter in Vorlagen: {{datum}} {{zeit}} {{stabsstelle}} {{absender}} */
function fillTemplate(str, box) {
  const d = new Date();
  const map = {
    datum: d.toLocaleDateString("de-AT"), zeit: d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" }),
    stabsstelle: box?.displayName || box?.role || "", absender: box?.address || "",
  };
  return String(str || "").replace(/\{\{\s*(datum|zeit|stabsstelle|absender)\s*\}\}/gi, (_m, k) => map[k.toLowerCase()]);
}

/** Empfangenes/gesendetes HTML anzeigen: bereinigt vom Server UND im abgeschotteten Rahmen (keine Skripte) */
function HtmlView({ html }) {
  const doc = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
    <style>body{font-family:system-ui,sans-serif;font-size:14px;line-height:1.5;margin:8px;color:#111;word-wrap:break-word}
    blockquote{border-left:3px solid #ccc;margin:0 0 .6em;padding-left:.8em;color:#555}img{max-width:100%}</style></head><body>${html}</body></html>`;
  return <iframe title="E-Mail" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} className="h-[60vh] w-full rounded border bg-white" />;
}

const protoLink = (nr,scope) => `/#/protokoll/edit/${nr}?returnTo=${encodeURIComponent("/postfach")}${scope?"&coreScope="+encodeURIComponent(JSON.stringify(scope)):""}`;

function InfoTypPicker({ value, onChange, name }) {
  return (
    <span className="inline-flex items-center gap-3">
      {INFOTYPES.map(([v, label]) => (
        <label key={v} className="inline-flex items-center gap-1">
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </span>
  );
}

function ProtocolBadge({ m }) {
  const pending = m.status === "pending"
    ? <span className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900" title={m.sendError || "Wird versendet, sobald der LtStb den Protokolleintrag bestätigt hat"}>⏳ wartet auf Bestätigung LtStb</span>
    : null;
  if (m.protocolNr) {
    return (<>{pending}
      <a href={protoLink(m.protocolNr,m.protocolScope)} className="rounded bg-green-100 px-1.5 py-0.5 text-[11px] text-green-800 hover:underline"
        title={m.protocolAuto ? `Automatisch protokolliert (Antwort zu Nr. ${m.protocolZu})` : "Im Protokoll"}>
        Prot. {m.protocolNr}{m.protocolAuto ? " (auto)" : ""}
      </a></>
    );
  }
  if (m.protocolError) return <>{pending}<span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] text-red-800" title={m.protocolError}>Protokoll: Fehler</span></>;
  return pending;
}

/** "Ins Protokoll" für eine Nachricht (mit Rückfrage bei möglicher Doppelerfassung) */
function LogToProtocol({ role, m, onDone }) {
  const [open, setOpen] = useState(false);
  const [infoTyp, setInfoTyp] = useState("Information");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (m.protocolNr) return null;
  const submit = async (confirmDuplicate = false) => {
    setBusy(true); setErr("");
    try {
      const r = await api(`/api/mailbox/${role}/messages/${m.id}/protocol`, { method: "POST", body: JSON.stringify({ infoTyp, confirmDuplicate }),headers:operationalHeaders(m) });
      setOpen(false);
      onDone?.(r.nr,r.protocolScope);
    } catch (e) {
      if (e.data?.error === "DUPLICATE_SUSPECT" || e.message === "DUPLICATE_SUSPECT") {
        // eslint-disable-next-line no-alert
        if (window.confirm(`Eine gleichlautende Meldung ist bereits als Nr. ${e.data?.existingNr ?? "?"} erfasst.\n\nTrotzdem als NEUE Meldung ins Protokoll?`)) return submit(true);
      } else setErr(e.message);
    } finally { setBusy(false); }
  };
  if (!open) {
    return <button type="button" className="rounded border border-blue-600 bg-blue-600 px-3 py-1 text-sm text-white" onClick={() => setOpen(true)}>Ins Protokoll</button>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2 rounded border border-blue-300 bg-blue-50 px-2 py-1 text-sm">
      <span className="font-medium">{m.folder === "sent" ? "Ausgang" : "Eingang"} ins Protokoll:</span>
      <InfoTypPicker value={infoTyp} onChange={setInfoTyp} name={`it-${m.id}`} />
      <button type="button" className="rounded bg-blue-600 px-2 py-0.5 text-white disabled:opacity-50" disabled={busy} onClick={() => submit(false)}>Eintragen</button>
      <button type="button" className="underline" onClick={() => setOpen(false)}>Abbrechen</button>
      {err && <span className="text-red-700">{err}</span>}
    </span>
  );
}

/**
 * E-Mail-Adressen aus "Kontakte" (nur aktive, für die Rolle sichtbare Kontakte mit E-Mail-Kanal).
 * Je Kontakt und E-Mail-Adresse ein Eintrag; primäre Adresse zuerst.
 */
function useMailContacts() {
  const [entries, setEntries] = useState([]);
  useEffect(() => {
    let alive = true;
    contactsList({ activeOnly: true }).then((d) => {
      if (!alive) return;
      const out = [];
      for (const c of Array.isArray(d?.items) ? d.items : []) {
        const mails = (c.channels || []).filter((ch) => ch?.type === "email" && String(ch.value || "").includes("@"));
        mails.sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary));
        for (const ch of mails) {
          // Komma/Semikolon/Spitzklammern im Namen würden die Empfängerliste zerlegen -> entfernen
          const name = String(c.display_name || "").replace(/[,;<>"]/g, " ").replace(/\s+/g, " ").trim();
          const address = String(ch.value).trim();
          out.push({
            key: `${c.id}-${address}`,
            name,
            address,
            info: [c.role_function, c.organization, ch.label].filter(Boolean).join(" · "),
            search: [c.display_name, c.role_function, c.organization, address, ch.label].join(" ").toLowerCase(),
          });
        }
      }
      setEntries(out);
    }).catch(() => { if (alive) setEntries([]); });
    return () => { alive = false; };
  }, []);
  return entries;
}

/**
 * Empfängerfeld (An/Cc): freie Eingabe wie bisher + Vorschläge aus "Kontakte".
 * Beim Tippen wird der Teil nach dem letzten Komma/Semikolon gesucht; "Kontakte" zeigt die ganze Liste.
 * Auswahl ersetzt diesen Teil durch "Name <adresse>".
 */
function AddressField({ label, value, onChange, contacts, placeholder }) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const token = String(value || "").split(/[,;]/).pop().trim().toLowerCase();
  const already = useMemo(() => new Set(
    String(value || "").toLowerCase().match(/[^\s<>,;"]+@[^\s<>,;"]+/g) || []
  ), [value]);
  const matches = useMemo(() => {
    const list = contacts.filter((c) => !already.has(c.address.toLowerCase()));
    if (showAll && !token) return list.slice(0, 200);
    if (token.length < 2) return [];
    const terms = token.split(/\s+/);
    return list.filter((c) => terms.every((t) => c.search.includes(t))).slice(0, 50);
  }, [contacts, already, token, showAll]);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (!wrapRef.current?.contains(e.target)) { setOpen(false); setShowAll(false); } };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  useEffect(() => { setActive(0); }, [token, showAll]);

  const pick = (c) => {
    const parts = String(value || "").split(/([,;])/);
    // letzten (Such-)Teil ersetzen, bereits fertige Adressen bleiben
    const head = parts.length > 1 ? parts.slice(0, -1).join("") : "";
    const entry = c.name ? `${c.name} <${c.address}>` : c.address;
    onChange(`${head}${head ? " " : ""}${entry}, `);
    setOpen(false);
    setShowAll(false);
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (!open || !matches.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, matches.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(matches[active]); }
    else if (e.key === "Escape") { setOpen(false); setShowAll(false); }
  };

  return (
    <div className="relative grid gap-1" ref={wrapRef}>
      <span>{label}</span>
      <div className="flex gap-1">
        <input ref={inputRef} className="min-w-0 flex-1 rounded border px-2 py-1" value={value} placeholder={placeholder}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)} onKeyDown={onKeyDown} autoComplete="off" />
        <button type="button" className="shrink-0 rounded border px-2 py-1 text-xs" disabled={!contacts.length}
          title={contacts.length ? "Empfänger aus Kontakte wählen" : "Keine Kontakte mit E-Mail-Adresse vorhanden"}
          onClick={() => { setShowAll((v) => !v || !open); setOpen(true); inputRef.current?.focus(); }}>
          Kontakte
        </button>
      </div>
      {open && matches.length > 0 && (
        <ul className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded border bg-white shadow-lg">
          {matches.map((c, i) => (
            <li key={c.key}>
              <button type="button" className={`block w-full px-2 py-1 text-left ${i === active ? "bg-blue-100" : "hover:bg-gray-100"}`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c)}>
                <span className="font-medium">{c.name || c.address}</span>{" "}
                <span className="text-gray-600">&lt;{c.address}&gt;</span>
                {c.info && <div className="truncate text-xs text-gray-500">{c.info}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Compose({ box, draft, onClose, onSent }) {
  const mailContacts = useMailContacts();
  const [to, setTo] = useState(draft.to || "");
  const [cc, setCc] = useState(draft.cc || "");
  const [subject, setSubject] = useState(draft.subject || "");
  const [html, setHtml] = useState(draft.html || "");
  const [localFiles,setLocalFiles]=useState([]);
  const [filePaths,setFilePaths]=useState(draft.filePaths || []);
  const [picker,setPicker]=useState(null);
  const [pickerData,setPickerData]=useState(null);
  const [pickerError,setPickerError]=useState("");
  useEffect(()=>{
    if(picker===null)return;
    let alive=true;setPickerData(null);setPickerError("");
    api("/api/files?path="+encodeURIComponent(picker)).then(d=>{if(alive)setPickerData(d);}).catch(e=>{if(alive)setPickerError(e.message);});
    return ()=>{alive=false;};
  },[picker]);
  const mustLog = !!box.confirmBeforeSend;
  const [logIt, setLogIt] = useState(mustLog || !!draft.logIt);
  const [infoTyp, setInfoTyp] = useState(draft.infoTyp || "Information");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hasTemplate, setHasTemplate] = useState(false);
  // Senden erst, wenn die Vorlage geladen ist (sonst fehlt sie in der Mail – Codex #832)
  const [templateLoading, setTemplateLoading] = useState(true);

  // Vorlage der Stabsstelle automatisch einsetzen (einmal beim Öffnen).
  // Neue Mail: An/Cc/Betreff/Text/Infotyp aus der Vorlage. Antwort: Empfänger und "AW:"-Betreff bleiben,
  // der Vorlagentext kommt vor das Zitat; Cc nur, wenn noch leer.
  useEffect(() => {
    let alive = true;
    setTemplateLoading(true);
    api(`/api/mailbox/${box.role}/template`).then((d) => {
      const t = d.template;
      if (!alive || !t) return;
      setHasTemplate(true);
      const reply = !!draft.replyTo;
      if (!reply && t.to) setTo((v) => v || fillTemplate(t.to, box));
      if (t.cc) setCc((v) => v || fillTemplate(t.cc, box));
      if (!reply && t.subject) setSubject((v) => v || fillTemplate(t.subject, box));
      if (t.html) {
        const tpl = fillTemplate(t.html, box);
        // Unverändert (nur Zitat/leer): Vorlage + Zitat. Hat der Benutzer schon getippt: Vorlage davor, nichts überschreiben.
        setHtml((cur) => ((cur || "") === (draft.html || "") ? tpl + (draft.quoteHtml || "") : tpl + (cur || "")));
      }
      // Infotyp der Vorlage nur, wenn die Antwort nicht schon den Typ der ursprünglichen Mail übernimmt
      if (t.infoTyp && !(reply && draft.logIt)) { setInfoTyp(t.infoTyp); setLogIt(true); }
    }).catch(() => {}).finally(() => { if (alive) setTemplateLoading(false); });
    return () => { alive = false; };
  }, [box.role]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setBusy(true); setErr("");
    try {
      const message = { to, cc, subject, html, replyTo:draft.replyTo || null, protocol:logIt ? {infoTyp} : null,filePaths };
      if(localFiles.length+filePaths.length>10 || localFiles.reduce((n,f)=>n+f.size,0)>15*1024*1024)throw new Error("Maximal 10 Anhänge, insgesamt 15 MB");
      let body=JSON.stringify(message);
      if(localFiles.length){
        body=new FormData();body.append("message",JSON.stringify(message));
        localFiles.forEach(f=>body.append("attachments",f,f.name));
      }
      const r=await api(`/api/mailbox/${box.role}/send`,{method:"POST",body,headers:operationalHeaders(draft)});
      onSent?.(r);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="grid gap-2 rounded border bg-white p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold">{draft.replyTo ? "Antworten" : "Neue E-Mail"} – von {box.displayName || box.role} &lt;{box.address}&gt;</div>
        <div className="flex items-center gap-2">
          {hasTemplate && <span className="text-xs text-gray-500" title="Im Adminpanel beim Postfach einstellbar">Vorlage der Stabsstelle eingesetzt</span>}
          <button type="button" className="text-gray-500 hover:text-gray-800" onClick={onClose} title="Schließen">✕</button>
        </div>
      </div>
      <AddressField label="An" value={to} onChange={setTo} contacts={mailContacts} placeholder="Name oder Adresse tippen, oder „Kontakte“ – name@beispiel.at, Leitstelle <lst@…>" />
      <AddressField label="Cc" value={cc} onChange={setCc} contacts={mailContacts} />
      <label className="grid gap-1">Betreff <input className="rounded border px-2 py-1" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <RichTextEditor value={html} onChange={setHtml} placeholder="Text der E-Mail" />
      <div className="grid gap-1 rounded border p-2">
        <div className="flex flex-wrap items-center gap-2">
          <strong>📎 Anhänge</strong>
          <label className="cursor-pointer rounded border px-2 py-1">Vom PC
            <input type="file" multiple hidden disabled={busy} onChange={e=>{setLocalFiles(cur=>[...cur,...Array.from(e.target.files || [])]);e.target.value="";}} />
          </label>
          <button type="button" disabled={busy} className="rounded border px-2 py-1" onClick={()=>setPicker(p=>p===null?"":null)}>Aus Dateiablage</button>
          <span className="text-xs text-gray-500">Max. 10 Dateien, insgesamt 15 MB</span>
        </div>
        {picker!==null && <div className="grid gap-1 rounded bg-gray-50 p-2 max-h-52 overflow-auto">
          <div className="flex gap-2"><button type="button" disabled={!picker} onClick={()=>setPicker(p=>p.split("/").slice(0,-1).join("/"))}>↑</button><span>{picker || "Dateiablage"}</span><button type="button" className="ml-auto" onClick={()=>setPicker(null)}>✕</button></div>
          {pickerError && <span className="text-red-700">{pickerError}</span>}
          {!pickerData && !pickerError && <span>Lade …</span>}
          {pickerData?.folders?.map(f=><button type="button" key={f.name} className="text-left" onClick={()=>setPicker(p=>p?p+"/"+f.name:f.name)}>📁 {f.name}</button>)}
          {pickerData?.files?.map(f=>{const rel=picker?picker+"/"+f.name:f.name;return <button type="button" key={f.name} disabled={busy||filePaths.includes(rel)} className="text-left disabled:opacity-50" onClick={()=>setFilePaths(cur=>[...cur,rel])}>＋ {f.name}</button>;})}
        </div>}
        {filePaths.map(rel=><div key={rel} className="flex gap-2"><span className="break-all">{rel}</span><button type="button" disabled={busy} onClick={()=>setFilePaths(cur=>cur.filter(p=>p!==rel))}>✕</button></div>)}
        {localFiles.map((f,i)=><div key={i} className="flex gap-2"><span>{f.name} ({Math.ceil(f.size/1024)} KB)</span><button type="button" disabled={busy} onClick={()=>setLocalFiles(cur=>cur.filter((_,n)=>n!==i))}>✕</button></div>)}
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded border border-amber-300 bg-amber-50 px-2 py-1.5">
        <label className="inline-flex items-center gap-2 font-medium">
          <input type="checkbox" checked={logIt} disabled={mustLog} onChange={(e) => setLogIt(e.target.checked)} />
          Ins Protokoll (Ausgang)
        </label>
        {logIt && <InfoTypPicker value={infoTyp} onChange={setInfoTyp} name="compose-infotyp" />}
        {mustLog
          ? <span className="text-xs text-amber-900">Dieses Postfach versendet erst, wenn der LtStb den Protokolleintrag bestätigt hat.</span>
          : logIt && <span className="text-xs text-gray-600">Im Protokoll: „Durch {box.role} direkt kommuniziert“ – keine Bestätigung durch den LtStb nötig.
              Antworten werden automatisch protokolliert und verknüpft{draft.zu ? ` (ZU Nr. ${draft.zu})` : ""}.</span>}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className="rounded bg-blue-600 px-4 py-1.5 text-white disabled:opacity-50" disabled={busy || templateLoading || !to.trim()} onClick={send}>
          {busy ? "Sende …" : templateLoading ? "Lade Vorlage …" : mustLog ? "Zur Bestätigung eintragen" : "Senden"}
        </button>
        {err && <span className="text-red-700">{err}</span>}
      </div>
    </div>
  );
}

export default function MailboxPage({fixedRole=null}={}) {
  const {user,authEpoch}=useUserAuth()||{};
  const [boxes, setBoxes] = useState(null);
  const [role, setRole] = useState(() => { if(fixedRole)return ""; try { return localStorage.getItem("einfo.mailbox.role") || ""; } catch { return ""; } });
  const [folder, setFolder] = useState("inbox");
  const [list, setList] = useState({ items: [], folderIds: [], unread: 0 });
  const [selection,setSelection]=useState(()=>new Set());
  const selectionAnchor=useRef(null);
  const [deleting,setDeleting]=useState(false);
  const openSeq=useRef(0);
  const [sel, setSel] = useState(null);       // ausgewählte Nachricht (voll)
  const [compose, setCompose] = useState(null);
  const pendingAttachment=useRef(fixedRole?null:new URLSearchParams(window.location.hash.split("?")[1] || "").get("attach"));
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");     // Suche im Kopfbereich (Betreff, Absender, An, Cc, Text-Auszug)
  const queryRef = useRef("");
  queryRef.current = query;
  const roleRef = useRef(role);
  roleRef.current = role;
  const folderKey=role+":"+folder;
  const folderKeyRef=useRef(folderKey);
  folderKeyRef.current=folderKey;
  const isCurrentFolder=list.folderKey===folderKey;
  const folderIds=isCurrentFolder?list.folderIds:[];
  const allSelected=folderIds.length>0&&selection.size===folderIds.length;

  const box = useMemo(() => boxes?.find((b) => b.role === role) || null, [boxes, role]);
  const shownItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list.items;
    const addr = (a) => `${a?.name || ""} ${a?.address || ""}`;
    // Sofortanzeige im geladenen Ausschnitt; die vollständige Suche macht der Server (siehe loadList)
    return list.items.filter((m) => q.split(/\s+/).every((t) => [m.subject, addr(m.from), ...(m.to || []).map(addr), ...(m.cc || []).map(addr), m.snippet].join(" ").toLowerCase().includes(t)));
  }, [list.items, query]);

  const loadBoxes = useCallback(async () => {
    try {
      const d = await api("/api/mailbox");
      const allowed=visibleMailboxes(d.mailboxes,fixedRole);
      setBoxes(allowed);
      if (!allowed.some((b) => b.role === roleRef.current)) setRole(allowed.find((b) => b.own)?.role || allowed[0]?.role || "");
    } catch (e) { setErr(e.message); setBoxes([]); }
  }, [fixedRole]);

  const listSeqRef = useRef(0);               // laufende Nummer der Listen-Anfragen
  const loadList = useCallback(async () => {
    if (!role) return;
    const seq = ++listSeqRef.current;
    try {
      const q = queryRef.current.trim();
      const d = await api(`/api/mailbox/${role}/messages?folder=${folder}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
      // Nur die Antwort der zuletzt gestarteten Anfrage übernehmen: eine ältere, langsamere
      // Antwort (andere Suche, anderes Postfach/Ordner) darf das aktuelle Ergebnis nicht überschreiben.
      if (seq !== listSeqRef.current||folderKey!==folderKeyRef.current) return;
      const folderIds=d.folderIds??d.items.map(m=>m.id);
      setList({items:d.items,folderIds,unread:d.unread,operationalScope:d.operationalScope,folderKey});
      const available=new Set(folderIds);
      setSelection(selected=>new Set([...selected].filter(id=>available.has(id))));
    } catch (e) { if (seq === listSeqRef.current&&folderKey===folderKeyRef.current) setErr(e.message); }
  }, [role,folder,folderKey]);

  useEffect(() => { loadBoxes(); }, [loadBoxes]);
  // Suche: kurz nach der letzten Eingabe am Server über alle aufbewahrten Nachrichten suchen
  useEffect(() => {
    const t = setTimeout(() => { loadList(); }, 350);
    return () => clearTimeout(t);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try { if (role&&!fixedRole) localStorage.setItem("einfo.mailbox.role", role); } catch { /* privat */ }
    openSeq.current++;
    selectionAnchor.current=null;
    setSelection(new Set());
    setSel(null); setCompose(null); loadList();
  }, [role, folder, loadList, fixedRole]);

  useEffect(()=>{
    if(!pendingAttachment.current || !boxes?.length)return;
    if(!box?.canSend){const next=boxes.find(b=>b.own && b.canSend)||boxes.find(b=>b.canSend);if(next && next.role!==role)setRole(next.role);return;}
    const rel=pendingAttachment.current;pendingAttachment.current=null;
    setSel(null);setCompose({filePaths:[rel],operationalScope:list.operationalScope||box.operationalScope});
    window.history.replaceState(null,"",window.location.hash.split("?")[0]);
  },[boxes,box,role]);

  // neue Mails sofort anzeigen (Server meldet über Socket.IO), sonst alle 60 s
  useEffect(() => {
    let socket = null, destroyed = false;
    (async () => {
      try {
        if(!user)return;
        socket=await acquireLiveSocket();
        if(destroyed){socket.disconnect();return;}
        socket.on("mailbox:changed", (d) => { if (!d?.role || d.role === roleRef.current) loadList(); });
        socket.on("connect",()=>loadList());
        socket.connect();
      } catch { /* ohne Socket: Intervall */ }
    })();
    const t = setInterval(loadList, 60_000);
    return () => { destroyed = true; clearInterval(t); socket?.disconnect(); };
  }, [loadList,user,authEpoch]);

  const open = async (m) => {
    const seq=++openSeq.current;
    setCompose(null); setErr("");
    try {
      const d = await api(`/api/mailbox/${role}/messages/${m.id}`);
      if(seq!==openSeq.current||folderKey!==folderKeyRef.current)return;
      setSel(d.message);
      if (!m.seen) loadList();
    } catch (e) { if(seq===openSeq.current&&folderKey===folderKeyRef.current)setErr(e.message); }
  };

  const refresh = async () => {
    setLoading(true); setErr(""); setMsg("");
    try {
      const r = await api(`/api/mailbox/${role}/refresh`, { method: "POST" });
      if (r.error) setErr(`Abruf: ${r.error}`); else setMsg(r.new ? `${r.new} neue Nachricht(en)` : "Keine neuen Nachrichten");
      await loadList(); await loadBoxes();
    } catch (e) { setErr(e.message); }
    finally { setLoading(false); }
  };

  const deleteConfirmed=async(m,ids,all=false)=>{
    if(deleting)return;
    setDeleting(true);setErr("");setMsg("");
    try{
      const url=`/api/mailbox/${role}/messages`;
      const r=m?await api(`${url}/${m.id}`,{method:"DELETE"}):
        await api(`${url}/delete`,{method:"POST",body:JSON.stringify({folder,ids,all})});
      if(folderKey!==folderKeyRef.current)return;
      const deleted=new Set(r.ids??ids);
      ++listSeqRef.current;
      ++openSeq.current;
      setSel(opened=>deleted.has(opened?.id)?null:opened);
      setList(previous=>({...previous,items:previous.items.filter(item=>!deleted.has(item.id)),
        folderIds:previous.folderIds.filter(id=>!deleted.has(id)),unread:r.unread??previous.unread}));
      setSelection(selected=>new Set([...selected].filter(id=>!deleted.has(id))));
      selectionAnchor.current=null;
      const count=deleted.size===1?"1 E-Mail":deleted.size+" E-Mails";
      if(r.server?.startsWith("nicht möglich")){
        setErr(`${count} in EINFO gelöscht. Löschen am Mailserver ${r.server}.`);
      }else{
        setMsg(`${count} gelöscht${r.server==="Papierkorb"?" (am Mailserver in den Papierkorb verschoben)":""}.`);
      }
      await loadList();
    }catch(error){
      if(folderKey===folderKeyRef.current){
        setErr(error.message);
        if(error.status===409)await loadList();
      }
    }finally{setDeleting(false);}
  };
  const remove=m=>{
    const question=m.status==="pending"
      ?"Diese Mail wurde noch nicht versendet (wartet auf Bestätigung). Zurückziehen und löschen?\nDer Protokolleintrag bleibt bestehen."
      :`Nachricht „${m.subject||"(kein Betreff)"}“ löschen?${m.folder==="inbox"?"\nSie wird auch am Mailserver in den Papierkorb verschoben.":""}`;
    if(window.confirm(question))void deleteConfirmed(m,[m.id]);
  };
  const bulkRemove=all=>{
    const ids=all?folderIds:[...selection];
    if(ids.length&&window.confirm(mailDeletionPrompt({all,folder,role,count:ids.length})))void deleteConfirmed(null,ids,all);
  };
  const choose=(event,id)=>{
    const anchor=selectionAnchor.current,checked=event.currentTarget.checked,shift=event.nativeEvent.shiftKey;
    selectionAnchor.current=id;
    setSelection(selected=>toggleMailSelection(selected,shownItems.map(m=>m.id),{id,anchor,checked,shift}));
  };

  const reply = (m) => {
    const body = m.html || textToHtml(m.text);
    setSel(null);
    setCompose({
      replyTo: m.id,operationalScope:m.operationalScope,
      to: m.folder === "sent" ? (m.to || []).map(fmtAddr).join(", ") : fmtAddr(m.from),
      subject: /^(aw|re):/i.test(m.subject || "") ? m.subject : `AW: ${m.subject || ""}`,
      quoteHtml: `<p>--- ${escapeHtml(fmtDate(m.date))}, ${escapeHtml(fmtAddr(m.from))} schrieb:</p><blockquote>${body}</blockquote>`,
      html: `<p></p><p>--- ${escapeHtml(fmtDate(m.date))}, ${escapeHtml(fmtAddr(m.from))} schrieb:</p><blockquote>${body}</blockquote>`,
      // Antwort auf protokollierte Mail: standardmäßig wieder ins Protokoll, verknüpft (ZU)
      logIt: !!m.protocolNr, infoTyp: m.protocolInfoTyp || "Information", zu: m.protocolNr || "",
    });
  };

  if (boxes === null) return <div className="p-4 text-gray-500">Lade …</div>;
  if (!boxes.length) {
    return (
      <div className="m-4 rounded border bg-white p-4 text-sm">
        Für Ihre Rolle ist kein E-Mail-Postfach eingerichtet. Postfächer richtet der Administrator im Adminpanel unter
        „E-Mail-Postfächer“ ein.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-2">
      {/* Kopfbereich wie Aufgabenboard (aufg-header) */}
      <header className="aufg-header !mb-0">
        <div className="flex flex-wrap items-center gap-4">
          {!fixedRole&&<h1 className="text-xl font-extrabold tracking-tight text-slate-900">Postfach</h1>}
          {fixedRole?<span className="text-sm font-semibold" title={box?.address||""}>{box?.displayName||fixedRole}</span>:<label className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Rolle</span>
            <select className="rounded-lg border bg-white px-2 py-1.5 text-sm" value={role} onChange={(e) => setRole(e.target.value)}
              title={box?.address || ""} aria-label="Postfach der Rolle">
              {boxes.map((b) => <option key={b.role} value={b.role}>{b.displayName || b.role}</option>)}
            </select>
          </label>}
          <div className="inline-flex overflow-hidden rounded-lg border text-sm" role="tablist" aria-label="Ordner">
            <button type="button" role="tab" aria-selected={folder === "inbox"} className={`px-3 py-1.5 ${folder === "inbox" ? "bg-slate-800 text-white" : "bg-white hover:bg-slate-50"}`} onClick={() => setFolder("inbox")}>
              Eingang{list.unread ? ` (${list.unread})` : ""}
            </button>
            <button type="button" role="tab" aria-selected={folder === "sent"} className={`border-l px-3 py-1.5 ${folder === "sent" ? "bg-slate-800 text-white" : "bg-white hover:bg-slate-50"}`} onClick={() => setFolder("sent")}>Gesendet</button>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2.5 md:ml-auto md:w-auto md:justify-end">
          <input className="search-input w-full max-w-full sm:w-64 md:w-72" placeholder="Suche Betreff / Absender / Empfänger…" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Nachrichten durchsuchen" />
          <button type="button" className="btn-primary" disabled={!box?.canSend} onClick={() => { setSel(null); setCompose({operationalScope:list.operationalScope||box.operationalScope}); }}>+ Neue E-Mail</button>
          <button type="button" className="btn-secondary" onClick={refresh} disabled={loading || !box?.canReceive}>{loading ? "Abrufen …" : "Abrufen"}</button>
        </div>
      </header>
      {box && !box.canSend && box.sendBlocker && (
        <div className="rounded bg-amber-50 px-2 py-1 text-sm text-amber-900">Senden nicht möglich: {box.sendBlocker} (Adminpanel → E-Mail-Postfächer)</div>
      )}
      {box && (box.lastError || msg || err) && (
        <div className={`rounded px-2 py-1 text-sm ${box.lastError || err ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>
          {err || (box.lastError ? `Letzter Abruf fehlgeschlagen: ${box.lastError}` : msg)}
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-2 md:grid-cols-[minmax(260px,38%)_1fr]">
        <div className="flex min-h-0 flex-col overflow-hidden rounded border bg-white">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-slate-50 px-2 py-1 text-xs">
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={allSelected} disabled={deleting||!folderIds.length}
                ref={el=>{if(el)el.indeterminate=!allSelected&&selection.size>0;}}
                onChange={event=>{selectionAnchor.current=null;setSelection(new Set(event.currentTarget.checked?folderIds:[]));}} />
              Alle auswählen
            </label>
            <span className="text-slate-600" aria-live="polite">{selection.size} ausgewählt · {folderIds.length} gesamt</span>
            <button type="button" className="underline disabled:opacity-40" disabled={deleting||!selection.size}
              onClick={()=>{selectionAnchor.current=null;setSelection(new Set());}}>Auswahl aufheben</button>
            <button type="button" className="text-red-700 underline disabled:opacity-40" disabled={deleting||!selection.size}
              onClick={()=>bulkRemove(false)}>Ausgewählte löschen</button>
            <button type="button" className="text-red-700 underline disabled:opacity-40" disabled={deleting||!folderIds.length}
              onClick={()=>bulkRemove(true)}>Alle löschen</button>
          </div>
          <ul className="min-h-0 overflow-auto">
          {!shownItems.length && <li className="p-3 text-sm text-gray-500">{list.items.length ? "Keine Treffer für die Suche." : "Keine Nachrichten."}</li>}
          {isCurrentFolder&&shownItems.map((m) => (
            <li key={m.id} className={`flex items-stretch border-b ${selection.has(m.id)?"bg-amber-50":""}`}>
              <label className="flex shrink-0 items-center pl-2 pr-1">
                <input type="checkbox" aria-label={`E-Mail auswählen: ${m.subject||"(kein Betreff)"}`}
                  checked={selection.has(m.id)} disabled={deleting} onChange={event=>choose(event,m.id)} />
              </label>
              <button type="button" onClick={() => open(m)} disabled={deleting} aria-current={sel?.id===m.id?"true":undefined}
                className={`block min-w-0 flex-1 px-2 py-2 text-left text-sm hover:bg-blue-50 ${sel?.id === m.id ? "bg-blue-100" : ""} ${!m.seen ? "font-semibold" : ""}`}>
                <div className="flex items-center gap-2">
                  <span className="truncate">{folder === "sent" ? `An: ${(m.to || []).map((a) => a.name || a.address).join(", ")}` : (m.from?.name || m.from?.address)}</span>
                  <span className="ml-auto shrink-0 text-xs text-gray-500">{fmtDate(m.date)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="truncate">{m.subject || "(kein Betreff)"}</span>
                  {m.attachments?.length > 0 && <span title="Anhänge">📎</span>}
                  <span className="ml-auto shrink-0"><ProtocolBadge m={m} /></span>
                </div>
                <div className="truncate text-xs font-normal text-gray-500">{m.snippet}</div>
              </button>
            </li>
          ))}
          </ul>
        </div>

        <div className="min-h-0 overflow-auto">
          {compose && box && (
            <Compose box={box} draft={compose} onClose={() => setCompose(null)}
              onSent={(r) => {
                setCompose(null);
                const p = r.protocol;
                if (r.pending) { setMsg(`Als Protokoll Nr. ${p?.nr} eingetragen – die Mail wird versendet, sobald der LtStb bestätigt hat.`); loadList(); return; }
                setMsg(p ? (p.ok === false ? "" : `Gesendet und als Protokoll Nr. ${p.nr} eingetragen.`) : "Gesendet.");
                if (p && p.ok === false) setErr(`Gesendet, aber Protokolleintrag fehlgeschlagen (${p.error}) – im Ordner „Gesendet“ mit „Ins Protokoll“ nachholen.`);
                loadList();
              }} />
          )}
          {!compose && sel && (
            <article className="grid gap-2 rounded border bg-white p-3 text-sm">
              <h2 className="text-base font-semibold">{sel.subject || "(kein Betreff)"}</h2>
              <div className="grid gap-0.5 text-gray-700">
                <div><span className="text-gray-500">Von:</span> {fmtAddr(sel.from)}</div>
                <div><span className="text-gray-500">An:</span> {(sel.to || []).map(fmtAddr).join(", ")}</div>
                {sel.cc?.length > 0 && <div><span className="text-gray-500">Cc:</span> {sel.cc.map(fmtAddr).join(", ")}</div>}
                <div><span className="text-gray-500">Datum:</span> {sel.date ? new Date(sel.date).toLocaleString("de-AT") : ""}{sel.sentBy ? ` · gesendet von ${sel.sentBy}` : ""}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {box?.canSend && sel.status !== "pending" && <button type="button" className="rounded border px-3 py-1" onClick={() => reply(sel)}>Antworten</button>}
                <button type="button" className="rounded border border-red-300 px-3 py-1 text-red-700 hover:bg-red-50" onClick={() => remove(sel)} disabled={deleting}>
                  {sel.status === "pending" ? "Zurückziehen" : "Löschen"}
                </button>
                <LogToProtocol role={role} m={sel} onDone={async (nr,protocolScope) => { setMsg(`Als Protokoll Nr. ${nr} eingetragen.`); await loadList(); setSel((s) => ({ ...s, protocolNr: nr,protocolScope })); }} />
                <ProtocolBadge m={sel} />
                {sel.protocolError && <span className="text-xs text-red-700">{sel.protocolError}</span>}
                {sel.sendError && <span className="text-xs text-red-700">Versand: {sel.sendError}</span>}
                {sel.confirmedBy && <span className="text-xs text-gray-600">bestätigt von {sel.confirmedBy}</span>}
              </div>
              {sel.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {sel.attachments.map((a) => (
                    <span key={a.n} className="inline-flex items-center gap-1 rounded border bg-gray-50 px-2 py-0.5">
                      {a.available===false ? <span>{a.filename} (nicht verfügbar)</span> : <>
                      <a className="hover:underline" href={`/api/mailbox/${role}/messages/${sel.id}/attachments/${a.n}`}>
                        📎 {a.filename} <span className="text-xs text-gray-500">({Math.max(1, Math.round(a.size / 1024))} KB)</span>
                      </a>
                      <button type="button" className="ml-1 text-xs text-blue-700 underline" title="Anhang in die zentrale Dateiablage übernehmen"
                        onClick={async () => {
                          try {
                            const r = await api(`/api/mailbox/${role}/messages/${sel.id}/attachments/${a.n}/save`, { method: "POST", body: JSON.stringify({ path: "" }) });
                            setErr(""); setMsg(`„${r.name}“ in der Dateiablage gespeichert.`);
                          } catch (e) { setErr(e.message); }
                        }}>in Ablage</button>
                      </>}
                    </span>
                  ))}
                </div>
              )}
              {sel.inlineAttachmentsAvailable===false && <p className="text-sm text-gray-600">Eingebettete Anhänge nicht verfügbar</p>}
              {sel.html
                ? <HtmlView html={sel.html} />
                : <pre className="whitespace-pre-wrap break-words rounded border bg-gray-50 p-2 font-sans text-[14px] leading-relaxed">{sel.text || "(kein Text)"}</pre>}
            </article>
          )}
          {!compose && !sel && <div className="rounded border border-dashed bg-white/60 p-6 text-center text-sm text-gray-500">Nachricht auswählen oder „Neue E-Mail“.</div>}
        </div>
      </div>
    </div>
  );
}
