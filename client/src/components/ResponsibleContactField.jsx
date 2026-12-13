import React, { useEffect, useMemo, useRef, useState } from "react";
import { contactsList } from "../api";

// Verantwortlicher / Kontakt einer Kachel (Einsatzstelle, Einsatzabschnitt, freier Bereich).
// Optional: Auswahl aus der vorhandenen Kontaktdatenbank (Name, Funktion, dienstliche Kontaktmöglichkeit)
// oder manuelle Eingabe ohne Stammdatensatz. Wert: null oder
// { contactId?, name, function, channel: { type, value, label } | null }.
export const CHANNEL_LABELS = { phone: "Telefon", mobile: "Mobil", email: "E-Mail", radio: "Funk", fax: "Fax", other: "Sonstiges" };
const channelType = (t) => {
  const v = String(t || "").toLowerCase();
  if (v === "telefon") return "phone";
  if (v === "funk") return "radio";
  if (v === "mail" || v === "e-mail") return "email";
  return CHANNEL_LABELS[v] ? v : "other";
};

/** Kurztext für Kachel und Detailansicht, z. B. „Max Muster (Abschnittsleiter) · Funk: Florian 1“. */
export function responsibleSummary(r) {
  if (!r?.name) return "";
  const fn = r.function ? ` (${r.function})` : "";
  const ch = r.channel?.value ? ` · ${CHANNEL_LABELS[r.channel.type] || "Kontakt"}: ${r.channel.value}` : "";
  return `${r.name}${fn}${ch}`;
}

export default function ResponsibleContactField({ value, onChange, disabled = false, idPrefix = "responsible" }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [picked, setPicked] = useState(null); // gewählter Stammkontakt mit seinen Kanälen
  const abortRef = useRef(null);
  const current = value || null;
  const fromContact = current?.contactId != null;
  // Stammkontakt, dessen Kontaktmöglichkeit für die eigene Rolle verborgen ist: keine Teiländerung
  // (sonst würde die Zuordnung samt verborgener Kontaktmöglichkeit unbemerkt überschrieben).
  const masked = Boolean(current && current.source === "contact" && current.contactId == null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults([]); setSearchError(""); return undefined; }
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      try {
        const data = await contactsList({ q, activeOnly: true, limit: 20, signal: ctrl.signal });
        setResults(Array.isArray(data?.items) ? data.items : []);
        setSearchError("");
      } catch (err) {
        if (err?.name !== "AbortError") { setResults([]); setSearchError("Kontaktdatenbank nicht erreichbar – Angaben bitte manuell eintragen."); }
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const channels = useMemo(() => (picked?.channels || []).map((c) => ({ type: channelType(c.type), value: String(c.value || "").trim(), label: c.label || "" })).filter((c) => c.value), [picked]);

  const pick = (contact) => {
    const list = (contact.channels || []).filter((c) => String(c.value || "").trim());
    const first = list.find((c) => c.is_primary) || list[0];
    setPicked(contact);
    setQuery("");
    setResults([]);
    onChange?.({
      contactId: Number(contact.id),
      name: contact.display_name || "",
      function: contact.role_function || "",
      channel: first ? { type: channelType(first.type), value: String(first.value).trim(), label: first.label || "" } : null,
    });
  };
  const update = (patch) => onChange?.({ ...(current || { name: "", function: "", channel: null }), ...patch });
  const setChannel = (patch) => {
    const ch = { type: "phone", value: "", label: "", ...(current?.channel || {}), ...patch };
    update({ channel: ch.value ? ch : (patch.value === "" ? null : ch) });
  };

  if (masked) {
    return (
      <fieldset className="border rounded p-2 space-y-2" data-testid={`${idPrefix}-field`}>
        <legend className="text-sm font-medium px-1">Verantwortlicher / Kontakt</legend>
        <p className="text-sm">{current.name}{current.function ? ` (${current.function})` : ""}</p>
        <p className="text-xs text-gray-600" data-testid={`${idPrefix}-masked`}>
          Kontakt aus der Kontaktdatenbank; die Kontaktmöglichkeit ist für Ihre Rolle nicht freigegeben. Die Angabe kann
          nur als Ganzes ersetzt oder entfernt werden.
        </p>
        <div className="flex gap-3 text-xs">
          <button type="button" className="underline disabled:opacity-50" disabled={disabled}
            title="Anderen Verantwortlichen erfassen – die bisherige Angabe wird beim Speichern ersetzt"
            onClick={() => onChange?.({ name: "", function: "", channel: null })}>Durch anderen Verantwortlichen ersetzen</button>
          <button type="button" className="underline text-red-700 disabled:opacity-50" disabled={disabled}
            title="Verantwortlichen und Kontaktmöglichkeit entfernen" onClick={() => onChange?.(null)}>Angaben entfernen</button>
        </div>
      </fieldset>
    );
  }

  return (
    <fieldset className="border rounded p-2 space-y-2" data-testid={`${idPrefix}-field`}>
      <legend className="text-sm font-medium px-1" title="Optional: aktuell verantwortliche Person und wie sie erreichbar ist">Verantwortlicher / Kontakt</legend>
      <div className="relative">
        <input
          className="border rounded px-2 py-1 w-full text-sm"
          placeholder="In Kontakten suchen (mind. 2 Zeichen)"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          disabled={disabled}
          aria-label="Verantwortlichen in der Kontaktdatenbank suchen"
          title="Vorhandenen Kontakt aus der ESAS-Kontaktdatenbank übernehmen"
        />
        {searching && <div className="absolute z-10 mt-1 text-xs text-gray-500 bg-white border rounded px-2 py-1">Suche…</div>}
        {!!results.length && (
          <ul className="absolute z-20 mt-1 w-full max-h-48 overflow-auto bg-white border rounded shadow" role="listbox">
            {results.map((c) => (
              <li key={c.id} role="option" aria-selected="false" className="px-2 py-1 hover:bg-gray-100 cursor-pointer text-sm" onClick={() => pick(c)}>
                <span className="font-medium">{c.display_name}</span>
                {c.role_function ? <span className="text-gray-600"> – {c.role_function}</span> : null}
                {c.organization ? <span className="text-gray-500"> ({c.organization})</span> : null}
              </li>
            ))}
          </ul>
        )}
        {searchError && <p className="text-xs text-amber-700 mt-1">{searchError}</p>}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <label className="text-xs text-gray-700">Name
          <input className="mt-0.5 border rounded px-2 py-1 w-full text-sm" value={current?.name || ""} disabled={disabled || fromContact}
            onChange={(e) => update({ name: e.target.value })} placeholder="z. B. Max Muster" />
        </label>
        <label className="text-xs text-gray-700">Funktion
          <input className="mt-0.5 border rounded px-2 py-1 w-full text-sm" value={current?.function || ""} disabled={disabled}
            onChange={(e) => update({ function: e.target.value })} placeholder="z. B. Abschnittsleiter" />
        </label>
      </div>

      {fromContact && channels.length > 0 ? (
        <label className="text-xs text-gray-700 block">Erreichbar über
          <select className="mt-0.5 border rounded px-2 py-1 w-full text-sm" disabled={disabled}
            value={current?.channel?.value || ""}
            onChange={(e) => update({ channel: channels.find((c) => c.value === e.target.value) || null })}>
            <option value="">— keine Kontaktmöglichkeit —</option>
            {channels.map((c) => <option key={c.value} value={c.value}>{CHANNEL_LABELS[c.type] || "Kontakt"}: {c.value}{c.label ? ` (${c.label})` : ""}</option>)}
          </select>
        </label>
      ) : fromContact ? (
        <p className="text-xs text-gray-600">
          {current?.channel?.value ? `Erreichbar über ${CHANNEL_LABELS[current.channel.type] || "Kontakt"}: ${current.channel.value}` : "Kontakt aus der Kontaktdatenbank."}
          {" "}Für eine andere Kontaktmöglichkeit den Kontakt erneut suchen.
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <label className="text-xs text-gray-700">Art
            <select className="mt-0.5 border rounded px-1 py-1 w-full text-sm" disabled={disabled}
              value={current?.channel?.type || "phone"} onChange={(e) => setChannel({ type: e.target.value })}>
              {Object.entries(CHANNEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-700 col-span-2">Kontaktmöglichkeit
            <input className="mt-0.5 border rounded px-2 py-1 w-full text-sm" disabled={disabled}
              value={current?.channel?.value || ""} onChange={(e) => setChannel({ value: e.target.value })} placeholder="Telefonnummer, Funkrufname, E-Mail …" />
          </label>
        </div>
      )}

      {current && (
        <div className="flex justify-between items-center text-xs">
          <span className="text-gray-500">{fromContact ? "Aus der Kontaktdatenbank" : "Manuell erfasst"}</span>
          <button type="button" className="underline text-red-700 disabled:opacity-50" disabled={disabled}
            onClick={() => { setPicked(null); onChange?.(null); }} title="Verantwortlichen und Kontaktmöglichkeit entfernen">
            Angaben entfernen
          </button>
        </div>
      )}
    </fieldset>
  );
}

/** Wert für den Server: leere Eingaben werden zu null (= Angaben entfernen). */
export function responsiblePayload(r) {
  if (!r) return null;
  const name = String(r.name || "").trim(), fn = String(r.function || "").trim();
  const ch = r.channel && String(r.channel.value || "").trim() ? { type: r.channel.type || "other", value: String(r.channel.value).trim(), label: r.channel.label || "" } : null;
  if (r.contactId == null && !name && !fn && !ch) return null;
  return { ...(r.contactId != null ? { contactId: r.contactId } : {}), name, function: fn, channel: ch };
}
