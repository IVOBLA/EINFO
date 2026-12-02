import React, { useEffect, useMemo, useRef, useState } from "react";
import ContactModalShell from "./ContactModalShell.jsx";

function normalizeRoles(values) {
  if (!Array.isArray(values)) return [];
  const unique = new Set();
  for (const entry of values) {
    const roleId = String(entry ?? "").trim().toUpperCase();
    if (roleId) unique.add(roleId);
  }
  return [...unique];
}

/**
 * ComboField – Dropdown aus DB-Werten + freie Texteingabe im gleichen Feld.
 * - Hat die DB Einträge → zeigt ein <select> mit allen Optionen + "Anderen Wert eingeben"
 * - Ist der aktuelle Wert nicht in der Liste (oder Liste leer) → Texteingabe
 * - Switcht nahtlos zwischen beiden Modi
 */
function ComboField({ value, onChange, options, placeholder, className }) {
  const hasOptions = Array.isArray(options) && options.length > 0;
  const valueInOptions = hasOptions && options.includes(value);

  // Startmodus: "select" wenn Optionen vorhanden und Wert passt (oder Wert leer)
  const [mode, setMode] = useState(() => {
    if (!hasOptions) return "text";
    if (value && !options.includes(value)) return "text";
    return "select";
  });

  const textInputRef = useRef(null);

  // Wenn Optionen nachgeladen werden und wir im text-Modus sind → ggf. zu select wechseln
  useEffect(() => {
    if (hasOptions && mode === "text" && !value) {
      setMode("select");
    }
  }, [hasOptions]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fokus auf Texteingabe wenn zu text-Modus gewechselt
  useEffect(() => {
    if (mode === "text" && textInputRef.current) {
      textInputRef.current.focus();
    }
  }, [mode]);

  if (mode === "text") {
    return (
      <div className="relative">
        <input
          ref={textInputRef}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`${className} pr-20`}
        />
        {hasOptions && (
          <button
            type="button"
            tabIndex={-1}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-blue-600 hover:underline whitespace-nowrap"
            onClick={() => {
              setMode("select");
              onChange("");
            }}
          >
            ← Liste
          </button>
        )}
      </div>
    );
  }

  // Select-Modus
  return (
    <select
      value={valueInOptions ? value : ""}
      onChange={(e) => {
        const selected = e.target.value;
        if (selected === "__custom__") {
          setMode("text");
          onChange("");
        } else {
          onChange(selected);
        }
      }}
      className={className}
    >
      <option value="">— {placeholder} wählen —</option>
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
      <option value="__custom__">— Anderen Wert eingeben —</option>
    </select>
  );
}

export default function ContactEditorModal({ mode, initialValue, onClose, onSubmit, saving, availableRoles = [], fieldOptions = {} }) {
  const sortedRoles = useMemo(
    () => [...availableRoles].sort((a, b) => (b.label || b.id || "").localeCompare((a.label || a.id || ""), "de", { sensitivity: "base" })),
    [availableRoles]
  );
  const roleFunctionOptions = Array.isArray(fieldOptions?.role_function) ? fieldOptions.role_function : [];
  const organizationOptions = Array.isArray(fieldOptions?.organization) ? fieldOptions.organization : [];

  const [form, setForm] = useState(() => ({
    display_name: initialValue?.display_name || "",
    role_function: initialValue?.role_function || "",
    organization: initialValue?.organization || "",
    notes: initialValue?.notes || "",
    is_active: initialValue?.is_active !== false,
    // "Sichtbar für": leer = für alle Rollen sichtbar (Standard)
    visible_roles: normalizeRoles(initialValue?.visible_roles),
    channels: Array.isArray(initialValue?.channels) && initialValue.channels.length
      ? initialValue.channels.map((channel) => ({
        type: channel.type || "phone",
        value: channel.value || "",
        label: channel.label || "",
        is_primary: channel.is_primary === true,
        availability: channel.availability || "unknown",
        verified_at: channel.verified_at || "",
        verification_source: channel.verification_source || "",
      }))
      : [{ type: "phone", value: "", label: "", is_primary: true }],
  }));

  const heading = mode === "create" ? "Kontakt anlegen" : "Kontakt bearbeiten";
  const visibleForAll = form.visible_roles.length === 0;
  // Eingeschränkt, aber noch keine Rolle gewählt -> nicht speichern (wäre sonst wieder "für alle")
  const [restrictMode, setRestrictMode] = useState(() => !visibleForAll);
  const canSubmit = useMemo(
    () => form.display_name.trim().length > 0 && (!restrictMode || form.visible_roles.length > 0),
    [form.display_name, form.visible_roles, restrictMode]
  );

  const updateChannel = (index, patch) => {
    setForm((prev) => ({
      ...prev,
      channels: prev.channels.map((channel, idx) => (idx === index ? { ...channel, ...(("value" in patch || "type" in patch || "availability" in patch) ? { verified_at: "", verification_source: "" } : {}), ...patch } : channel)),
    }));
  };

  const toggleVisibleRole = (roleId, checked) => {
    setForm((prev) => {
      const next = new Set(prev.visible_roles);
      if (checked) next.add(roleId);
      else next.delete(roleId);
      return { ...prev, visible_roles: normalizeRoles([...next]) };
    });
  };

  return (
    <ContactModalShell title={heading} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input className="border rounded px-3 py-2" placeholder="Anzeigename" value={form.display_name} onChange={(e) => setForm((p) => ({ ...p, display_name: e.target.value }))} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))} /> Aktiv</label>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 font-medium">Funktion</span>
            <ComboField
              value={form.role_function}
              onChange={(val) => setForm((p) => ({ ...p, role_function: val }))}
              options={roleFunctionOptions}
              placeholder="Funktion"
              className="border rounded px-3 py-2 w-full"
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-gray-500 font-medium">Organisation</span>
            <ComboField
              value={form.organization}
              onChange={(val) => setForm((p) => ({ ...p, organization: val }))}
              options={organizationOptions}
              placeholder="Organisation"
              className="border rounded px-3 py-2 w-full"
            />
          </div>
        </div>

        <textarea className="border rounded px-3 py-2 w-full min-h-[90px]" placeholder="Notizen" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />

        <div className="text-sm space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">Sichtbar für</span>
            <label className="inline-flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={!restrictMode}
                onChange={(event) => {
                  const all = event.target.checked;
                  setRestrictMode(!all);
                  if (all) setForm((prev) => ({ ...prev, visible_roles: [] }));
                }}
              />
              alle Rollen
            </label>
          </div>
          {restrictMode ? (
            <>
              <div className="border rounded px-2 py-2 max-h-[110px] overflow-auto grid grid-cols-3 md:grid-cols-6 gap-x-3 gap-y-1">
                {sortedRoles.map((role) => (
                  <label key={`visible-${role.id}`} className="inline-flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={form.visible_roles.includes(role.id)}
                      onChange={(event) => toggleVisibleRole(role.id, event.target.checked)}
                    />
                    {role.label || role.id}
                  </label>
                ))}
              </div>
              <div className={`text-xs ${form.visible_roles.length ? "text-gray-500" : "text-red-600"}`}>
                {form.visible_roles.length
                  ? "Nur die gewählten Rollen (und Admin) sehen diesen Kontakt. Ihre eigene Rolle wird beim Speichern automatisch ergänzt."
                  : "Mindestens eine Rolle wählen oder „alle Rollen“ aktivieren."}
              </div>
            </>
          ) : (
            <div className="text-xs text-gray-500">Für alle Rollen sichtbar.</div>
          )}
        </div>

        <div className="space-y-2">
          <div className="font-medium">Kanäle</div>
          {form.channels.map((channel, index) => (
            <div key={`ch-${index}`} className="border rounded p-2 grid grid-cols-1 md:grid-cols-[120px_1fr_1fr_auto] gap-2 items-center">
              <select className="border rounded px-2 py-2" value={channel.type} onChange={(e) => updateChannel(index, { type: e.target.value })}>
                <option value="phone">Telefon</option>
                <option value="email">E-Mail</option>
              </select>
              <input className="border rounded px-3 py-2" placeholder="Wert" value={channel.value} onChange={(e) => updateChannel(index, { value: e.target.value })} />
              <input className="border rounded px-3 py-2" placeholder="Label" value={channel.label} onChange={(e) => updateChannel(index, { label: e.target.value })} />
              <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={channel.is_primary} onChange={(e) => updateChannel(index, { is_primary: e.target.checked })} /> Primär</label>
              <label className="text-xs">Erreichbarkeit<select className="border rounded p-1 block w-full" value={channel.availability || "unknown"} onChange={e => updateChannel(index, { availability: e.target.value })}>
                <option value="unknown">Nicht klassifiziert</option><option value="office">Büro</option><option value="on_call">Bereitschaft</option><option value="emergency">Notruf</option>
              </select></label>
              <label className="text-xs">Bestätigt am<input type="date" className="border rounded p-1 block w-full" value={channel.verified_at || ""} onChange={e => updateChannel(index, { verified_at: e.target.value })} /></label>
              <label className="text-xs md:col-span-2">Prüfquelle (für Bestätigung erforderlich)<input className="border rounded p-1 block w-full" value={channel.verification_source || ""} onChange={e => updateChannel(index, { verification_source: e.target.value })} placeholder="Offizielle Quelle / Auskunft" /></label>
            </div>
          ))}
          <button type="button" className="px-3 py-1 rounded border bg-white" onClick={() => setForm((p) => ({ ...p, channels: [...p.channels, { type: "phone", value: "", label: "", is_primary: false }] }))}>+ Kanal</button>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-2 rounded border">Abbrechen</button>
          <button
            type="button"
            disabled={!canSubmit || saving}
            onClick={() => {
              onSubmit({
                display_name: form.display_name,
                role_function: form.role_function,
                organization: form.organization,
                notes: form.notes,
                is_active: form.is_active,
                visible_roles: restrictMode ? form.visible_roles : [],
                channels: form.channels,
              });
            }}
            className={`px-3 py-2 rounded text-white ${!canSubmit || saving ? "bg-gray-400" : "bg-emerald-600 hover:bg-emerald-700"}`}
          >
            {saving ? "Speichere…" : "Speichern"}
          </button>
        </div>
      </div>
    </ContactModalShell>
  );
}
