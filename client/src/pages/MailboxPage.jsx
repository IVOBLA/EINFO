// client/src/pages/MailboxPage.jsx
//
// E-Mail-Postfach je Stabsstelle (Route #/postfach). Eigene Rolle; LtStb/LtStbStv sehen alle Postfächer.
//   - Eingang / Gesendet, Lesen, Antworten, Neue E-Mail, Anhänge herunterladen
//   - "Ins Protokoll" bei empfangenen und gesendeten Mails (Infotyp wählbar)
//   - Beim Senden: Schalter "Ins Protokoll" -> Eintrag "aus"; Antworten darauf legt der Server
//     automatisch als Eintrag "ein" an (ZU = Nummer des Sende-Eintrags)
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ThesaurusTextarea from "../components/ThesaurusTextarea.jsx";

const INFOTYPES = [["Information", "Info"], ["Auftrag", "Auftrag"], ["Lagemeldung", "Lage"]];

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json", ...(opts.headers || {}) } : opts.headers,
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
const protoLink = (nr) => `/#/protokoll/edit/${nr}?returnTo=${encodeURIComponent("/postfach")}`;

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
  if (m.protocolNr) {
    return (
      <a href={protoLink(m.protocolNr)} className="rounded bg-green-100 px-1.5 py-0.5 text-[11px] text-green-800 hover:underline"
        title={m.protocolAuto ? `Automatisch protokolliert (Antwort zu Nr. ${m.protocolZu})` : "Im Protokoll"}>
        Prot. {m.protocolNr}{m.protocolAuto ? " (auto)" : ""}
      </a>
    );
  }
  if (m.protocolError) return <span className="rounded bg-red-100 px-1.5 py-0.5 text-[11px] text-red-800" title={m.protocolError}>Protokoll: Fehler</span>;
  return null;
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
      const r = await api(`/api/mailbox/${role}/messages/${m.id}/protocol`, { method: "POST", body: JSON.stringify({ infoTyp, confirmDuplicate }) });
      setOpen(false);
      onDone?.(r.nr);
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

function Compose({ box, draft, onClose, onSent }) {
  const [to, setTo] = useState(draft.to || "");
  const [cc, setCc] = useState(draft.cc || "");
  const [subject, setSubject] = useState(draft.subject || "");
  const [text, setText] = useState(draft.text || "");
  const [logIt, setLogIt] = useState(!!draft.logIt);
  const [infoTyp, setInfoTyp] = useState(draft.infoTyp || "Information");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const send = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api(`/api/mailbox/${box.role}/send`, {
        method: "POST",
        body: JSON.stringify({ to, cc, subject, text, replyTo: draft.replyTo || null, protocol: logIt ? { infoTyp } : null }),
      });
      onSent?.(r);
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  return (
    <div className="grid gap-2 rounded border bg-white p-3 text-sm">
      <div className="flex items-center justify-between">
        <div className="font-semibold">{draft.replyTo ? "Antworten" : "Neue E-Mail"} – von {box.displayName || box.role} &lt;{box.address}&gt;</div>
        <button type="button" className="text-gray-500 hover:text-gray-800" onClick={onClose} title="Schließen">✕</button>
      </div>
      <label className="grid gap-1">An <input className="rounded border px-2 py-1" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@beispiel.at, Leitstelle <lst@…>" /></label>
      <label className="grid gap-1">Cc <input className="rounded border px-2 py-1" value={cc} onChange={(e) => setCc(e.target.value)} /></label>
      <label className="grid gap-1">Betreff <input className="rounded border px-2 py-1" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <div className="grid gap-1 pt-6">
        <span className="-mt-6">Text</span>
        <ThesaurusTextarea speech className="min-h-[220px] w-full rounded border px-2 py-2 text-[15px] leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded border border-amber-300 bg-amber-50 px-2 py-1.5">
        <label className="inline-flex items-center gap-2 font-medium">
          <input type="checkbox" checked={logIt} onChange={(e) => setLogIt(e.target.checked)} />
          Ins Protokoll (Ausgang)
        </label>
        {logIt && <InfoTypPicker value={infoTyp} onChange={setInfoTyp} name="compose-infotyp" />}
        {logIt && <span className="text-xs text-gray-600">Antworten auf diese Mail werden automatisch protokolliert und verknüpft{draft.zu ? ` (ZU Nr. ${draft.zu})` : ""}.</span>}
      </div>
      <div className="flex items-center gap-3">
        <button type="button" className="rounded bg-blue-600 px-4 py-1.5 text-white disabled:opacity-50" disabled={busy || !to.trim()} onClick={send}>{busy ? "Sende …" : "Senden"}</button>
        {err && <span className="text-red-700">{err}</span>}
      </div>
    </div>
  );
}

export default function MailboxPage() {
  const [boxes, setBoxes] = useState(null);
  const [role, setRole] = useState(() => { try { return localStorage.getItem("einfo.mailbox.role") || ""; } catch { return ""; } });
  const [folder, setFolder] = useState("inbox");
  const [list, setList] = useState({ items: [], unread: 0 });
  const [sel, setSel] = useState(null);       // ausgewählte Nachricht (voll)
  const [compose, setCompose] = useState(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const roleRef = useRef(role);
  roleRef.current = role;

  const box = useMemo(() => boxes?.find((b) => b.role === role) || null, [boxes, role]);

  const loadBoxes = useCallback(async () => {
    try {
      const d = await api("/api/mailbox");
      setBoxes(d.mailboxes);
      if (!d.mailboxes.some((b) => b.role === roleRef.current)) setRole(d.mailboxes.find((b) => b.own)?.role || d.mailboxes[0]?.role || "");
    } catch (e) { setErr(e.message); setBoxes([]); }
  }, []);

  const loadList = useCallback(async () => {
    if (!roleRef.current) return;
    try {
      const d = await api(`/api/mailbox/${roleRef.current}/messages?folder=${folder}`);
      setList({ items: d.items, unread: d.unread });
    } catch (e) { setErr(e.message); }
  }, [folder]);

  useEffect(() => { loadBoxes(); }, [loadBoxes]);
  useEffect(() => {
    try { if (role) localStorage.setItem("einfo.mailbox.role", role); } catch { /* privat */ }
    setSel(null); setCompose(null); loadList();
  }, [role, folder, loadList]);

  // neue Mails sofort anzeigen (Server meldet über Socket.IO), sonst alle 60 s
  useEffect(() => {
    let socket = null, destroyed = false;
    (async () => {
      try {
        const { io } = await import("socket.io-client");
        if (destroyed) return;
        socket = io({ path: "/socket.io", transports: ["websocket", "polling"], withCredentials: true });
        socket.on("mailbox:changed", (d) => { if (!d?.role || d.role === roleRef.current) loadList(); });
      } catch { /* ohne Socket: Intervall */ }
    })();
    const t = setInterval(loadList, 60_000);
    return () => { destroyed = true; clearInterval(t); socket?.disconnect(); };
  }, [loadList]);

  const open = async (m) => {
    setCompose(null); setErr("");
    try {
      const d = await api(`/api/mailbox/${role}/messages/${m.id}`);
      setSel(d.message);
      if (!m.seen) loadList();
    } catch (e) { setErr(e.message); }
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

  const reply = (m) => {
    const quote = (m.text || "").split("\n").map((l) => `> ${l}`).join("\n");
    setSel(null);
    setCompose({
      replyTo: m.id,
      to: m.folder === "sent" ? (m.to || []).map(fmtAddr).join(", ") : fmtAddr(m.from),
      subject: /^(aw|re):/i.test(m.subject || "") ? m.subject : `AW: ${m.subject || ""}`,
      text: `\n\n--- ${fmtDate(m.date)}, ${fmtAddr(m.from)} schrieb:\n${quote}`,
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
      <header className="flex flex-wrap items-center gap-2 rounded border bg-white p-2 shadow-sm">
        <h1 className="mr-2 text-lg font-bold">Postfach</h1>
        <div className="flex flex-wrap gap-1">
          {boxes.map((b) => (
            <button key={b.role} type="button" onClick={() => setRole(b.role)}
              className={`rounded border px-2 py-1 text-sm ${b.role === role ? "border-blue-600 bg-blue-600 text-white" : "bg-white hover:bg-gray-100"}`}
              title={b.address}>
              {b.displayName || b.role}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          <button type="button" className={`rounded border px-2 py-1 ${folder === "inbox" ? "bg-gray-800 text-white" : "bg-white"}`} onClick={() => setFolder("inbox")}>
            Eingang{list.unread ? ` (${list.unread})` : ""}
          </button>
          <button type="button" className={`rounded border px-2 py-1 ${folder === "sent" ? "bg-gray-800 text-white" : "bg-white"}`} onClick={() => setFolder("sent")}>Gesendet</button>
          <button type="button" className="rounded border bg-white px-2 py-1 disabled:opacity-50" onClick={refresh} disabled={loading || !box?.canReceive}>{loading ? "Abrufen …" : "Abrufen"}</button>
          <button type="button" className="rounded bg-blue-600 px-3 py-1 text-white disabled:opacity-50" disabled={!box?.canSend} onClick={() => { setSel(null); setCompose({}); }}>Neue E-Mail</button>
        </div>
      </header>
      {box && (box.lastError || msg || err) && (
        <div className={`rounded px-2 py-1 text-sm ${box.lastError || err ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>
          {err || (box.lastError ? `Letzter Abruf fehlgeschlagen: ${box.lastError}` : msg)}
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-2 md:grid-cols-[minmax(260px,38%)_1fr]">
        <ul className="min-h-0 overflow-auto rounded border bg-white">
          {!list.items.length && <li className="p-3 text-sm text-gray-500">Keine Nachrichten.</li>}
          {list.items.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => open(m)}
                className={`block w-full border-b px-3 py-2 text-left text-sm hover:bg-blue-50 ${sel?.id === m.id ? "bg-blue-100" : ""} ${!m.seen ? "font-semibold" : ""}`}>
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

        <div className="min-h-0 overflow-auto">
          {compose && box && (
            <Compose box={box} draft={compose} onClose={() => setCompose(null)}
              onSent={(r) => {
                setCompose(null);
                const p = r.protocol;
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
                {box?.canSend && <button type="button" className="rounded border px-3 py-1" onClick={() => reply(sel)}>Antworten</button>}
                <LogToProtocol role={role} m={sel} onDone={async (nr) => { setMsg(`Als Protokoll Nr. ${nr} eingetragen.`); await loadList(); setSel((s) => ({ ...s, protocolNr: nr })); }} />
                <ProtocolBadge m={sel} />
                {sel.protocolError && <span className="text-xs text-red-700">{sel.protocolError}</span>}
              </div>
              {sel.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {sel.attachments.map((a) => (
                    <span key={a.n} className="inline-flex items-center gap-1 rounded border bg-gray-50 px-2 py-0.5">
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
                    </span>
                  ))}
                </div>
              )}
              <pre className="whitespace-pre-wrap break-words rounded border bg-gray-50 p-2 font-sans text-[14px] leading-relaxed">{sel.text || "(kein Text)"}</pre>
            </article>
          )}
          {!compose && !sel && <div className="rounded border border-dashed bg-white/60 p-6 text-center text-sm text-gray-500">Nachricht auswählen oder „Neue E-Mail“.</div>}
        </div>
      </div>
    </div>
  );
}
