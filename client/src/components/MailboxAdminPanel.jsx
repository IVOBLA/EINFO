// client/src/components/MailboxAdminPanel.jsx
// Adminpanel: E-Mail-Postfächer je Stabsstelle (Rolle) – je Postfach eigener IMAP- (Empfang) und SMTP-Server (Versand).
// Passwörter werden nie angezeigt; leeres Passwortfeld = bisheriges behalten.
import React, { useEffect, useState } from "react";
import RichTextEditor from "./RichTextEditor.jsx";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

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
  confirmBeforeSend: false, template: null,
});

const isMeldestelle = (id) => /^(MS|MELDESTELLE)$/i.test(String(id || ""));
function Field({ label, children, wide }) {
  return <label className={`grid gap-1 ${wide ? "sm:col-span-2" : ""}`}><span className="text-xs text-gray-600">{label}</span>{children}</label>;
}

const EMPTY_TEMPLATE = { subject: "", to: "", cc: "", infoTyp: "", html: "" };

/**
 * Vorlage der Stabsstelle (genau eine je Postfach). Wird beim Schreiben und Antworten automatisch eingesetzt.
 * Platzhalter: {{datum}} {{zeit}} {{stabsstelle}} {{absender}}
 */
function TemplateEditor({ value, onChange, locked }) {
  const [open, setOpen] = useState(false);
  const t = value || EMPTY_TEMPLATE;
  const upd = (k, v) => onChange({ ...t, [k]: v });
  return (
    <fieldset className="grid gap-2 rounded border bg-white p-2">
      <legend className="px-1 text-xs font-semibold">Mail-Vorlage der Stabsstelle {value ? "(aktiv)" : "(keine)"}</legend>
      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
        <span>Wird bei jeder neuen Mail und jeder Antwort automatisch eingesetzt (Text vor dem Zitat; bei Antworten bleiben
          Empfänger und „AW:“-Betreff). Platzhalter: {"{{datum}} {{zeit}} {{stabsstelle}} {{absender}}"}.</span>
        <button data-help="mailboxes.templateToggle" type="button" className="rounded border px-2 py-0.5 text-gray-800" onClick={() => setOpen((o) => !o)}>{open ? "Zuklappen" : "Bearbeiten"}</button>
        {value && <button data-help="mailboxes.templateRemove" type="button" className="text-red-700 underline" disabled={locked}
          onClick={() => { if (window.confirm("Vorlage entfernen?")) onChange(null); }}>Entfernen</button>}
      </div>
      {open && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="An (optional, nur neue Mails)"><input data-help="mailboxes.templateTo" className="rounded border px-2 py-1" value={t.to} disabled={locked} onChange={(e) => upd("to", e.target.value)} /></Field>
          <Field label="Cc (optional)"><input data-help="mailboxes.templateCc" className="rounded border px-2 py-1" value={t.cc} disabled={locked} onChange={(e) => upd("cc", e.target.value)} /></Field>
          <Field label="Betreff (optional, nur neue Mails)"><input data-help="mailboxes.templateSubject" className="rounded border px-2 py-1" value={t.subject} disabled={locked} onChange={(e) => upd("subject", e.target.value)} /></Field>
          <Field label="Info-Typ fürs Protokoll (optional)">
            <select data-help="mailboxes.templateInfoTyp" className="rounded border px-2 py-1" value={t.infoTyp || ""} disabled={locked} onChange={(e) => upd("infoTyp", e.target.value)}>
              <option value="">– nicht vorgeben –</option><option>Information</option><option>Auftrag</option><option>Lagemeldung</option>
            </select>
          </Field>
          <div className="sm:col-span-2"><RichTextEditor value={t.html} readOnly={locked} minHeight={140} onChange={(h) => upd("html", h)} placeholder="Text der Vorlage (z. B. Anrede, Signatur)" /></div>
        </div>
      )}
    </fieldset>
  );
}

export default function MailboxAdminPanel({ locked = false }) {
  const [cfg, setCfg] = useState(null);
  const [status, setStatus] = useState({});
  const [roles, setRoles] = useState([]);
  const [newRole, setNewRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const [serverCfg, setServerCfg] = useState(null);   // zuletzt vom Server geladener Stand (Basis für "geändert")
  const apply = (d) => { setCfg(d.config); setServerCfg(d.config); setStatus(d.status || {}); };
  useEffect(() => {
    call("GET").then(apply).catch((e) => setErr(e.message));
    fetch("/api/user/roles", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { roles: [] }))
      .then((d) => setRoles((d.roles || []).map((x) => ({ id: x.id, label: x.label || x.id })).filter((x) => x.id !== "Admin")))
      .catch(() => {});
  }, []);

  // Speichern/Abbrechen über die Leiste des Admin-Bereichs. baseKey = zuletzt vom Server geladener Stand
  // (auch "Empfang testen" speichert vorher – danach gilt der Stand als gespeichert).
  useAdminSave("mailboxes", {
    label: "E-Mail-Postfächer", value: cfg ?? undefined, setValue: setCfg, baseKey: serverCfg, enabled: !!cfg,
    save: async () => { setErr(""); setMsg(""); apply(await call("PUT", "", cfg)); },
  });

  if (!cfg) {
    return <AdminSection helpId="mailboxes" title="E-Mail-Postfächer (je Stabsstelle)" description="Ordnet Stabsstellen ihre Ein- und Ausgangspostfächer zu und steuert Abrufintervall, Versandbestätigung und Mailvorlagen."><div className="text-sm text-gray-500">{err || "Lade …"}</div></AdminSection>;
  }

  const setBox = (id, fn) => setCfg((c) => ({ ...c, mailboxes: { ...c.mailboxes, [id]: fn(c.mailboxes[id]) } }));
  const setSrv = (id, kind, k, v) => setBox(id, (b) => ({ ...b, [kind]: { ...b[kind], [k]: v } }));
  const act = async (fn, ok) => {
    setBusy(true); setErr(""); setMsg("");
    try { const r = await fn(); if (r?.config) apply(r); setMsg(typeof ok === "function" ? ok(r) : ok); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };
  // Testen mit den eingegebenen Werten: vorher speichern
  const test = (id) => act(async () => {
    apply(await call("PUT", "", cfg));
    return call("POST", `/test/${encodeURIComponent(id)}`);
  }, (r) => `${id}: gespeichert, Empfang OK – ${r.messages ?? "?"} Nachrichten im Posteingang.`);
  const ids = Object.keys(cfg.mailboxes);
  const free = roles.filter((r) => !cfg.mailboxes[r.id]);

  return (
    <AdminSection helpId="mailboxes" title="E-Mail-Postfächer (je Stabsstelle)" description="Ordnet Stabsstellen ihre Ein- und Ausgangspostfächer zu und steuert Abrufintervall, Versandbestätigung und Mailvorlagen.">
      <div className="grid gap-4 text-sm">
        <div className="text-xs text-gray-600">
          Jede Stabsstelle kann ein eigenes Postfach haben (Menü „@“). Sichtbar für die eigene Rolle; LtStb und LtStbStv sehen alle.
          Mails bleiben am Mailserver; EINFO holt neue Nachrichten alle {cfg.pollSeconds} s ab. Ein Protokolleintrag entsteht nur über
          „Ins Protokoll“ – oder automatisch, wenn eine Antwort auf eine protokollierte gesendete Mail eintrifft (verknüpft über „ZU“).
          Wichtig: die Rolle braucht Bearbeitungsrecht für das Protokoll.
        </div>
        <label className="flex items-center gap-2 font-medium">Abruf neuer Mails alle
          <input data-help="mailboxes.pollSeconds" type="number" min={20} max={3600} className="w-24 rounded border px-2 py-1" value={cfg.pollSeconds} disabled={locked}
            onChange={(e) => setCfg((c) => ({ ...c, pollSeconds: Number(e.target.value) }))} /> Sekunden
        </label>

        {ids.map((id) => {
          const b = cfg.mailboxes[id];
          const st = status[id] || {};
          return (
            <section key={id} className="grid gap-2 rounded border bg-gray-50 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <b className="text-base">{roles.find((r) => r.id === id)?.label || id}</b>
                <label className="flex items-center gap-1"><input data-help="mailboxes.enabled" type="checkbox" checked={b.enabled} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, enabled: e.target.checked }))} /> aktiv</label>
                <span className="text-xs text-gray-600">
                  {st.lastPollAt ? `Letzter Abruf ${new Date(st.lastPollAt).toLocaleTimeString("de-AT")}` : "noch nicht abgerufen"}
                  {st.lastError ? <span className="text-red-700"> – Fehler: {st.lastError}</span> : null}
                </span>
                <span className="ml-auto flex gap-2">
                  <button data-help="mailboxes.test" type="button" className="rounded border bg-white px-2 py-0.5" disabled={locked || busy} onClick={() => test(id)}>Empfang testen</button>
                  <button data-help="mailboxes.remove" type="button" className="rounded border bg-white px-2 py-0.5 text-red-700" disabled={locked}
                    onClick={() => { if (window.confirm(`Postfach ${id} entfernen? (Mails am Mailserver bleiben erhalten)`)) setCfg((c) => { const m = { ...c.mailboxes }; delete m[id]; return { ...c, mailboxes: m }; }); }}>
                    Entfernen
                  </button>
                </span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="E-Mail-Adresse (Absender)"><input data-help="mailboxes.address" className="rounded border px-2 py-1" value={b.address} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, address: e.target.value }))} placeholder="s2@stab.bfkdo-fe.at" /></Field>
                <Field label="Anzeigename"><input data-help="mailboxes.displayName" className="rounded border px-2 py-1" value={b.displayName} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, displayName: e.target.value }))} placeholder="Bezirksstab S2" /></Field>
              </div>
              {isMeldestelle(id) && (
                <label className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 p-2">
                  <input data-help="mailboxes.confirmBeforeSend" type="checkbox" className="mt-0.5" checked={!!b.confirmBeforeSend} disabled={locked} onChange={(e) => setBox(id, (x) => ({ ...x, confirmBeforeSend: e.target.checked }))} />
                  <span><b>Bestätigung durch den LtStb notwendig (Versand erst nach Bestätigung)</b><br />
                    <span className="text-xs text-gray-700">Ein: Jede ausgehende Mail wird zuerst als Protokolleintrag angelegt („Ins Protokoll“ ist Pflicht) und erst versendet,
                    wenn der LtStb den Eintrag im Protokoll bestätigt hat. Bis dahin steht sie unter „Gesendet“ als „wartet auf Bestätigung“.<br />
                    Aus: Die Mail geht sofort hinaus; im Protokoll steht „Durch MS direkt kommuniziert &lt;Datum Zeit&gt;“, keine Bestätigung nötig.</span></span>
                </label>
              )}
              <div className="grid gap-2 lg:grid-cols-2">
                <fieldset className="grid gap-2 rounded border bg-white p-2 sm:grid-cols-2">
                  <legend className="px-1 text-xs font-semibold">Empfang (IMAP)</legend>
                  <Field label="Server"><input data-help="mailboxes.imapHost" className="rounded border px-2 py-1" value={b.imap.host} disabled={locked} onChange={(e) => setSrv(id, "imap", "host", e.target.value)} /></Field>
                  <Field label="Port / SSL">
                    <span className="flex items-center gap-2">
                      <input data-help="mailboxes.imapPort" type="number" className="w-24 rounded border px-2 py-1" value={b.imap.port} disabled={locked} onChange={(e) => setSrv(id, "imap", "port", Number(e.target.value))} />
                      <label className="flex items-center gap-1"><input data-help="mailboxes.imapSecure" type="checkbox" checked={b.imap.secure} disabled={locked} onChange={(e) => setSrv(id, "imap", "secure", e.target.checked)} /> SSL/TLS</label>
                    </span>
                  </Field>
                  <Field label="Benutzer"><input data-help="mailboxes.imapUser" className="rounded border px-2 py-1" value={b.imap.user} disabled={locked} onChange={(e) => setSrv(id, "imap", "user", e.target.value)} autoComplete="off" /></Field>
                  <Field label={b.imap.hasPass ? "Passwort (gespeichert – leer lassen = behalten)" : "Passwort"}>
                    <input data-help="mailboxes.imapPass" type="password" className="rounded border px-2 py-1" value={b.imap.pass || ""} disabled={locked} onChange={(e) => setSrv(id, "imap", "pass", e.target.value)} autoComplete="new-password" />
                  </Field>
                  <Field label="Ordner Posteingang"><input data-help="mailboxes.imapMailbox" className="rounded border px-2 py-1" value={b.imap.mailbox} disabled={locked} onChange={(e) => setSrv(id, "imap", "mailbox", e.target.value)} /></Field>
                  <Field label="Ordner Gesendet (leer = automatisch)"><input data-help="mailboxes.imapSent" className="rounded border px-2 py-1" value={b.imap.sentMailbox} disabled={locked} onChange={(e) => setSrv(id, "imap", "sentMailbox", e.target.value)} /></Field>
                </fieldset>
                <fieldset className="grid gap-2 rounded border bg-white p-2 sm:grid-cols-2">
                  <legend className="px-1 text-xs font-semibold">Versand (SMTP)</legend>
                  <Field label="Server"><input data-help="mailboxes.smtpHost" className="rounded border px-2 py-1" value={b.smtp.host} disabled={locked} onChange={(e) => setSrv(id, "smtp", "host", e.target.value)} /></Field>
                  <Field label="Port / Verschlüsselung">
                    <span className="flex flex-wrap items-center gap-2">
                      <input data-help="mailboxes.smtpPort" type="number" className="w-24 rounded border px-2 py-1" value={b.smtp.port} disabled={locked} onChange={(e) => setSrv(id, "smtp", "port", Number(e.target.value))} />
                      <label className="flex items-center gap-1"><input data-help="mailboxes.smtpSecure" type="checkbox" checked={b.smtp.secure} disabled={locked} onChange={(e) => setSrv(id, "smtp", "secure", e.target.checked)} /> SSL (465)</label>
                      <label className="flex items-center gap-1"><input data-help="mailboxes.smtpStarttls" type="checkbox" checked={b.smtp.starttls} disabled={locked} onChange={(e) => setSrv(id, "smtp", "starttls", e.target.checked)} /> STARTTLS</label>
                    </span>
                  </Field>
                  <Field label="Benutzer (leer = wie IMAP)"><input data-help="mailboxes.smtpUser" className="rounded border px-2 py-1" value={b.smtp.user} disabled={locked} onChange={(e) => setSrv(id, "smtp", "user", e.target.value)} autoComplete="off" /></Field>
                  <Field label={b.smtp.hasPass ? "Passwort (gespeichert – leer lassen = behalten)" : "Passwort (leer = wie IMAP)"}>
                    <input data-help="mailboxes.smtpPass" type="password" className="rounded border px-2 py-1" value={b.smtp.pass || ""} disabled={locked} onChange={(e) => setSrv(id, "smtp", "pass", e.target.value)} autoComplete="new-password" />
                  </Field>
                </fieldset>
              </div>
              <TemplateEditor value={b.template || null} locked={locked} onChange={(t) => setBox(id, (x) => ({ ...x, template: t }))} />
            </section>
          );
        })}

        <div className="flex flex-wrap items-center gap-2">
          <select data-help="mailboxes.newRole" className="rounded border px-2 py-1" value={newRole} disabled={locked || !free.length} onChange={(e) => setNewRole(e.target.value)}>
            <option value="">Rolle wählen …</option>
            {free.map((r) => <option key={r.id} value={r.id}>{r.label}{r.label !== r.id ? ` (${r.id})` : ""}</option>)}
          </select>
          <button data-help="mailboxes.add" type="button" className="rounded border bg-white px-3 py-1" disabled={locked || !newRole}
            onClick={() => { setCfg((c) => ({ ...c, mailboxes: { ...c.mailboxes, [newRole]: { ...emptyBox(), confirmBeforeSend: isMeldestelle(newRole) } } })); setNewRole(""); }}>
            Postfach hinzufügen
          </button>
        </div>

        {(busy || msg || err) && (
          <div className="flex items-center gap-3">
            {busy && <span className="text-gray-500">…</span>}
            {msg && <span className="text-green-700">{msg}</span>}
            {err && <span className="text-red-700">{err}</span>}
          </div>
        )}
      </div>
    </AdminSection>
  );
}
