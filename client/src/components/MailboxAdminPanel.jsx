// client/src/components/MailboxAdminPanel.jsx
// Adminpanel: E-Mail-Postfächer je Stabsstelle (Rolle) – je Postfach eigener IMAP- (Empfang) und SMTP-Server (Versand).
// Passwörter werden nie angezeigt; leeres Passwortfeld = bisheriges behalten.
import React, { useEffect, useState } from "react";
import RichTextEditor from "./RichTextEditor.jsx";

const API = "/api/admin/mailbox";
async function call(method, url = "", body) {
  const r = await fetch(`${API}${url}`, {
    method, credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d?.ok === false) throw new Error(d?.error || r.statusText || "Fehler");
  return d;
}

const emptyBox = () => ({
  enabled: true, address: "", displayName: "",
  imap: { host: "", port: 993, secure: true, user: "", pass: "", mailbox: "INBOX", sentMailbox: "" },
  smtp: { host: "", port: 587, secure: false, starttls: true, user: "", pass: "" },
  confirmBeforeSend: false, templates: [],
});

const isMeldestelle = (id) => /^(MS|MELDESTELLE)$/i.test(String(id || ""));
const newTemplate = () => ({ id: `t${Date.now().toString(36)}`, name: "Neue Vorlage", subject: "", to: "", cc: "", infoTyp: "", html: "" });

/** Vorlagen eines Postfachs (je Rolle). Platzhalter: {{datum}} {{zeit}} {{stabsstelle}} {{absender}} */
function TemplatesEditor({ list, onChange, locked }) {
  const [openId, setOpenId] = useState(null);
  const upd = (id, k, v) => onChange(list.map((t) => (t.id === id ? { ...t, [k]: v } : t)));
  return (
    <fieldset className="grid gap-2 rounded border bg-white p-2">
      <legend className="px-1 text-xs font-semibold">Mail-Vorlagen ({list.length})</legend>
      <div className="text-xs text-gray-600">Platzhalter: {"{{datum}} {{zeit}} {{stabsstelle}} {{absender}}"} – werden beim Einfügen ersetzt.
        Ist ein Info-Typ gesetzt, wird „Ins Protokoll“ mit diesem Typ vorausgewählt.</div>
      {list.map((t) => (
        <div key={t.id} className="rounded border p-2">
          <div className="flex items-center gap-2">
            <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpenId(openId === t.id ? null : t.id)}>
              {openId === t.id ? "▾" : "▸"} {t.name || "(ohne Namen)"}
            </button>
            <button type="button" className="ml-auto text-xs text-red-700" disabled={locked}
              onClick={() => { if (window.confirm(`Vorlage „${t.name}“ löschen?`)) onChange(list.filter((x) => x.id !== t.id)); }}>Löschen</button>
          </div>
          {openId === t.id && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Field label="Name der Vorlage"><input className="rounded border px-2 py-1" value={t.name} disabled={locked} onChange={(e) => upd(t.id, "name", e.target.value)} /></Field>
              <Field label="Info-Typ fürs Protokoll (optional)">
                <select className="rounded border px-2 py-1" value={t.infoTyp || ""} disabled={locked} onChange={(e) => upd(t.id, "infoTyp", e.target.value)}>
                  <option value="">– nicht vorgeben –</option><option>Information</option><option>Auftrag</option><option>Lagemeldung</option>
                </select>
              </Field>
              <Field label="An (optional)"><input className="rounded border px-2 py-1" value={t.to} disabled={locked} onChange={(e) => upd(t.id, "to", e.target.value)} /></Field>
              <Field label="Cc (optional)"><input className="rounded border px-2 py-1" value={t.cc} disabled={locked} onChange={(e) => upd(t.id, "cc", e.target.value)} /></Field>
              <Field label="Betreff" wide><input className="rounded border px-2 py-1" value={t.subject} disabled={locked} onChange={(e) => upd(t.id, "subject", e.target.value)} /></Field>
              <div className="sm:col-span-2"><RichTextEditor value={t.html} readOnly={locked} minHeight={120} onChange={(h) => upd(t.id, "html", h)} placeholder="Text der Vorlage" /></div>
            </div>
          )}
        </div>
      ))}
      <div><button type="button" className="rounded border px-2 py-0.5" disabled={locked || list.length >= 50}
        onClick={() => { const t = newTemplate(); onChange([...list, t]); setOpenId(t.id); }}>+ Vorlage</button></div>
    </fieldset>
  );
}

function Field({ label, children, wide }) {
  return <label className={`grid gap-1 ${wide ? "sm:col-span-2" : ""}`}><span className="text-xs text-gray-600">{label}</span>{children}</label>;
}

export default function MailboxAdminPanel({ locked = false }) {
  const [cfg, setCfg] = useState(null);
  const [status, setStatus] = useState({});
  const [roles, setRoles] = useState([]);
  const [newRole, setNewRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const apply = (d) => { setCfg(d.config); setStatus(d.status || {}); };
  useEffect(() => {
    call("GET").then(apply).catch((e) => setErr(e.message));
    fetch("/api/user/roles", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d) => setRoles((d.roles || []).map((x) => ({ id: x.id, label: x.label || x.id })).filter((x) => x.id !== "Admin")))
      .catch(() => {});
  }, []);

  if (!cfg) {
    return <details className="border rounded p-3"><summary className="cursor-pointer font-medium">E-Mail-Postfächer (je Stabsstelle)</summary><div className="mt-2 text-sm text-gray-500">{err || "Lade …"}</div></details>;
  }

  const setBox = (id, fn) => setCfg((c) => ({ ...c, mailboxes: { ...c.mailboxes, [id]: fn(c.mailboxes[id]) } }));
  const setSrv = (id, kind, k, v) => setBox(id, (b) => ({ ...b, [kind]: { ...b[kind], [k]: v } }));
  const act = async (fn, ok) => {
    setBusy(true); setErr(""); setMsg("");
    try { const r = await fn(); if (r?.config) apply(r); setMsg(typeof ok === "function" ? ok(r) : ok); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const save = () => act(() => call("PUT", "", cfg), "Gespeichert.");
  // Testen mit den eingegebenen Werten: vorher speichern
  const test = (id) => act(async () => {
    apply(await call("PUT", "", cfg));
    return call("POST", `/test/${encodeURIComponent(id)}`);
  }, (r) => `${id}: gespeichert, Empfang OK – ${r.messages ?? "?"} Nachrichten im Posteingang.`);
  const ids = Object.keys(cfg.mailboxes);
  const free = roles.filter((r) => !cfg.mailboxes[r.id]);

  return (
    <details className="border rounded p-3">
      <summary className="cursor-pointer font-medium">E-Mail-Postfächer (je Stabsstelle)</summary>
      <div className="mt-3 grid gap-4 text-sm">
        <div className="text-xs text-gray-600">
          Jede Stabsstelle kann ein eigenes Postfach haben (Menü „@“). Sichtbar für die eigene Rolle; LtStb und LtStbStv sehen alle.
          Mails bleiben am Mailserver; EINFO holt neue Nachrichten alle {cfg.pollSeconds} s ab. Ein Protokolleintrag entsteht nur über
          „Ins Protokoll“ – oder automatisch, wenn eine Antwort auf eine protokollierte gesendete Mail eintrifft (verknüpft über „ZU“).
          Wichtig: die Rolle braucht Bearbeitungsrecht für das Protokoll.
        </div>
        <label className="flex items-center gap-2 font-medium">Abruf neuer Mails alle
          <input type="number" min={20} max={3600} className="w-24 rounded border px-2 py-1" value={cfg.pollSeconds} disabled={locked}
            onChange={(e) => setCfg((c) => ({ ...c, pollSeconds: Number(e.target.value) }))} /> Sekunden
        </label>

        {ids.map((id) => {
          const b = cfg.mailboxes[id];
          const st = status[id] || {};
          return (
            <section key={id} className="grid gap-2 rounded border bg-gray-50 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <b className="text-base">{roles.find((r) => r.id === id)?.label || id}</b>
                <label className="flex items-center gap-1"><input type="checkbox" checked={b.enabled} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, enabled: e.target.checked }))} /> aktiv</label>
                <span className="text-xs text-gray-600">
                  {st.lastPollAt ? `Letzter Abruf ${new Date(st.lastPollAt).toLocaleTimeString("de-AT")}` : "noch nicht abgerufen"}
                  {st.lastError ? <span className="text-red-700"> – Fehler: {st.lastError}</span> : null}
                </span>
                <span className="ml-auto flex gap-2">
                  <button type="button" className="rounded border bg-white px-2 py-0.5" disabled={locked || busy} onClick={() => test(id)}>Empfang testen</button>
                  <button type="button" className="rounded border bg-white px-2 py-0.5 text-red-700" disabled={locked}
                    onClick={() => { if (window.confirm(`Postfach ${id} entfernen? (Mails am Mailserver bleiben erhalten)`)) setCfg((c) => { const m = { ...c.mailboxes }; delete m[id]; return { ...c, mailboxes: m }; }); }}>
                    Entfernen
                  </button>
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="E-Mail-Adresse (Absender)"><input className="rounded border px-2 py-1" value={b.address} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, address: e.target.value }))} placeholder="s2@stab.bfkdo-fe.at" /></Field>
                <Field label="Anzeigename"><input className="rounded border px-2 py-1" value={b.displayName} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, displayName: e.target.value }))} placeholder="Bezirksstab S2" /></Field>
              </div>
              {isMeldestelle(id) && (
                <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2">
                  <input type="checkbox" className="mt-0.5" checked={!!b.confirmBeforeSend} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, confirmBeforeSend: e.target.checked }))} />
                  <span><b>Versand erst nach Bestätigung durch den LtStb</b><br />
                    <span className="text-xs text-gray-700">Jede ausgehende Mail wird zuerst als Protokolleintrag angelegt („Ins Protokoll“ ist Pflicht) und erst versendet,
                    wenn der LtStb den Eintrag im Protokoll bestätigt hat. Bis dahin steht sie unter „Gesendet“ als „wartet auf Bestätigung“.</span></span>
                </label>
              )}
              <div className="grid gap-2 lg:grid-cols-2">
                <fieldset className="grid gap-2 rounded border bg-white p-2 sm:grid-cols-2">
                  <legend className="px-1 text-xs font-semibold">Empfang (IMAP)</legend>
                  <Field label="Server"><input className="rounded border px-2 py-1" value={b.imap.host} disabled={locked} onChange={(e) => setSrv(id, "imap", "host", e.target.value)} /></Field>
                  <Field label="Port / SSL">
                    <span className="flex items-center gap-2">
                      <input type="number" className="w-24 rounded border px-2 py-1" value={b.imap.port} disabled={locked} onChange={(e) => setSrv(id, "imap", "port", Number(e.target.value))} />
                      <label className="flex items-center gap-1"><input type="checkbox" checked={b.imap.secure} disabled={locked} onChange={(e) => setSrv(id, "imap", "secure", e.target.checked)} /> SSL/TLS</label>
                    </span>
                  </Field>
                  <Field label="Benutzer"><input className="rounded border px-2 py-1" value={b.imap.user} disabled={locked} onChange={(e) => setSrv(id, "imap", "user", e.target.value)} autoComplete="off" /></Field>
                  <Field label={b.imap.hasPass ? "Passwort (gespeichert – leer lassen = behalten)" : "Passwort"}>
                    <input type="password" className="rounded border px-2 py-1" value={b.imap.pass || ""} disabled={locked} onChange={(e) => setSrv(id, "imap", "pass", e.target.value)} autoComplete="new-password" />
                  </Field>
                  <Field label="Ordner Posteingang"><input className="rounded border px-2 py-1" value={b.imap.mailbox} disabled={locked} onChange={(e) => setSrv(id, "imap", "mailbox", e.target.value)} /></Field>
                  <Field label="Ordner Gesendet (leer = automatisch)"><input className="rounded border px-2 py-1" value={b.imap.sentMailbox} disabled={locked} onChange={(e) => setSrv(id, "imap", "sentMailbox", e.target.value)} /></Field>
                </fieldset>
                <fieldset className="grid gap-2 rounded border bg-white p-2 sm:grid-cols-2">
                  <legend className="px-1 text-xs font-semibold">Versand (SMTP)</legend>
                  <Field label="Server"><input className="rounded border px-2 py-1" value={b.smtp.host} disabled={locked} onChange={(e) => setSrv(id, "smtp", "host", e.target.value)} /></Field>
                  <Field label="Port / Verschlüsselung">
                    <span className="flex flex-wrap items-center gap-2">
                      <input type="number" className="w-24 rounded border px-2 py-1" value={b.smtp.port} disabled={locked} onChange={(e) => setSrv(id, "smtp", "port", Number(e.target.value))} />
                      <label className="flex items-center gap-1"><input type="checkbox" checked={b.smtp.secure} disabled={locked} onChange={(e) => setSrv(id, "smtp", "secure", e.target.checked)} /> SSL (465)</label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={b.smtp.starttls} disabled={locked} onChange={(e) => setSrv(id, "smtp", "starttls", e.target.checked)} /> STARTTLS</label>
                    </span>
                  </Field>
                  <Field label="Benutzer (leer = wie IMAP)"><input className="rounded border px-2 py-1" value={b.smtp.user} disabled={locked} onChange={(e) => setSrv(id, "smtp", "user", e.target.value)} autoComplete="off" /></Field>
                  <Field label={b.smtp.hasPass ? "Passwort (gespeichert – leer lassen = behalten)" : "Passwort (leer = wie IMAP)"}>
                    <input type="password" className="rounded border px-2 py-1" value={b.smtp.pass || ""} disabled={locked} onChange={(e) => setSrv(id, "smtp", "pass", e.target.value)} autoComplete="new-password" />
                  </Field>
                </fieldset>
              </div>
              <TemplatesEditor list={b.templates || []} locked={locked} onChange={(l) => setBox(id, (x) => ({ ...x, templates: l }))} />
            </section>
          );
        })}

        <div className="flex flex-wrap items-center gap-2">
          <select className="rounded border px-2 py-1" value={newRole} disabled={locked || !free.length} onChange={(e) => setNewRole(e.target.value)}>
            <option value="">Rolle wählen …</option>
            {free.map((r) => <option key={r.id} value={r.id}>{r.label}{r.label !== r.id ? ` (${r.id})` : ""}</option>)}
          </select>
          <button type="button" className="rounded border bg-white px-3 py-1" disabled={locked || !newRole}
            onClick={() => { setCfg((c) => ({ ...c, mailboxes: { ...c.mailboxes, [newRole]: emptyBox() } })); setNewRole(""); }}>
            Postfach hinzufügen
          </button>
        </div>

        <div className="flex items-center gap-3">
          <button type="button" className="rounded border bg-blue-50 px-3 py-1" onClick={save} disabled={locked || busy}>Speichern</button>
          {busy && <span className="text-gray-500">…</span>}
          {msg && <span className="text-green-700">{msg}</span>}
          {err && <span className="text-red-700">{err}</span>}
        </div>
      </div>
    </details>
  );
}
