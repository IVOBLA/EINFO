// client/src/components/TextInputAdminPanel.jsx
// Adminpanel: Texteingabe-Hilfen – Wortvorschläge (österreichische Wortliste) und
// Rechtschreibprüfung des Browsers, jeweils ein-/ausschaltbar (gilt für alle Benutzer).
import React, { useEffect, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/admin/textinput";

async function call(method, body) {
  const r = await fetch(API, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

export default function TextInputAdminPanel({ locked = false }) {
  const [cfg, setCfg] = useState(null);
  const [wl, setWl] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const apply = (d) => { setCfg(d.config); setWl(d.wordlist); };
  useEffect(() => { call("GET").then(apply).catch((e) => setErr(e.message)); }, []);

  // Speichern/Abbrechen über die Leiste des Admin-Bereichs
  useAdminSave("textinput", {
    label: "Texteingabe", value: cfg ?? undefined, setValue: setCfg, baseKey: cfg ? "loaded" : "loading", enabled: !!cfg,
    save: async () => {
      setErr(""); setMsg("");
      apply(await call("PUT", cfg));
      setMsg("Wirkt beim nächsten Öffnen eines Protokolls.");
    },
  });

  if (!cfg) {
    return (
      <AdminSection helpId="textinput" title="Texteingabe (Wortvorschläge / Rechtschreibung)" description="Schaltet Wortvorschläge und Rechtschreibprüfung in unterstützten Textfeldern ein oder aus und setzt deren Sprache.">
        <div className="text-sm text-gray-500">{err || "Lade …"}</div>
      </AdminSection>
    );
  }

  return (
    <AdminSection helpId="textinput" title="Texteingabe (Wortvorschläge / Rechtschreibung)" description="Schaltet Wortvorschläge und Rechtschreibprüfung in unterstützten Textfeldern ein oder aus und setzt deren Sprache.">
      <div className="grid gap-4 text-sm">
        <section className="grid gap-1">
          <label className="flex items-center gap-2 font-medium">
            <input data-help="textinput.wordlist" type="checkbox" checked={cfg.wordlist.enabled} disabled={locked || busy}
              onChange={(e) => setCfg((c) => ({ ...c, wordlist: { ...c.wordlist, enabled: e.target.checked } }))} />
            Wortvorschläge aus dem Wörterbuch (Österreich)
          </label>
          {wl?.present ? (
            <div className="text-gray-600">
              Wortliste vorhanden: {wl.words.toLocaleString("de-AT")} Wörter ({Math.round(wl.bytes / 1024)} KB, Stand {new Date(wl.updatedAt).toLocaleDateString("de-AT")})
              {wl.source ? <div className="text-xs text-gray-500">{wl.source}</div> : null}
            </div>
          ) : (
            <div className="text-amber-800 bg-amber-50 border border-amber-300 rounded px-2 py-1">
              Keine Wortliste auf dem Server – Wortvorschläge sind daher nicht aktiv (Thesaurus funktioniert weiter).
              Erzeugen im Projektverzeichnis (ohne sudo): <code>node script/build_wordlist.mjs</code>
            </div>
          )}
          <div className="text-xs text-gray-500">
            Erscheinen im Feld „Information/Auftrag“ ab 3 Buchstaben nach den Thesaurus-Treffern (max. 6, mit Tab übernehmen).
            Die Liste wird je Arbeitsplatz einmal geladen und im Browser zwischengespeichert.
          </div>
        </section>

        <section className="grid gap-1">
          <label className="flex items-center gap-2 font-medium">
            <input data-help="textinput.spellcheck" type="checkbox" checked={cfg.spellcheck.enabled} disabled={locked || busy}
              onChange={(e) => setCfg((c) => ({ ...c, spellcheck: { ...c.spellcheck, enabled: e.target.checked } }))} />
            Rechtschreibprüfung im Browser
          </label>
          <label className="flex items-center gap-2">Sprache
            <input data-help="textinput.lang" className="border rounded px-2 py-1 w-28" value={cfg.spellcheck.lang} disabled={locked || busy || !cfg.spellcheck.enabled}
              onChange={(e) => setCfg((c) => ({ ...c, spellcheck: { ...c.spellcheck, lang: e.target.value } }))} placeholder="de-AT" />
          </label>
          <div className="text-xs text-gray-500">
            Tippfehler werden rot unterstrichen, Korrekturen per Rechtsklick. Die Prüfung macht der Browser selbst
            (kein Serveraufwand); ob ein eigenes österreichisches Wörterbuch genutzt wird, hängt vom Browser ab.
          </div>
        </section>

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
