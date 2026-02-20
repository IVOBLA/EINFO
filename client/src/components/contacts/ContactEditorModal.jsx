import React, { useMemo, useState } from "react";
import ContactModalShell from "./ContactModalShell.jsx";

function splitRoles(value) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim().toUpperCase())
    .filter(Boolean);
}

export default function ContactEditorModal({ mode, initialValue, onClose, onSubmit, saving }) {
  const [form, setForm] = useState(() => ({
    display_name: initialValue?.display_name || "",
    role_function: initialValue?.role_function || "",
    organization: initialValue?.organization || "",
    notes: initialValue?.notes || "",
    is_active: initialValue?.is_active !== false,
    unmasked_roles: Array.isArray(initialValue?.unmasked_roles) ? initialValue.unmasked_roles.join(", ") : "",
    masked_roles: Array.isArray(initialValue?.masked_roles) ? initialValue.masked_roles.join(", ") : "",
    channels: Array.isArray(initialValue?.channels) && initialValue.channels.length
      ? initialValue.channels.map((channel) => ({
        type: channel.type || "phone",
        value: channel.value || "",
        label: channel.label || "",
        is_primary: channel.is_primary === true,
      }))
      : [{ type: "phone", value: "", label: "", is_primary: true }],
  }));

  const heading = mode === "create" ? "Kontakt anlegen" : "Kontakt bearbeiten";
  const canSubmit = useMemo(() => form.display_name.trim().length > 0, [form.display_name]);

  const updateChannel = (index, patch) => {
    setForm((prev) => ({
      ...prev,
      channels: prev.channels.map((channel, idx) => (idx === index ? { ...channel, ...patch } : channel)),
    }));
  };

  return (
    <ContactModalShell title={heading} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input className="border rounded px-3 py-2" placeholder="Anzeigename" value={form.display_name} onChange={(e) => setForm((p) => ({ ...p, display_name: e.target.value }))} />
          <input className="border rounded px-3 py-2" placeholder="Funktion" value={form.role_function} onChange={(e) => setForm((p) => ({ ...p, role_function: e.target.value }))} />
          <input className="border rounded px-3 py-2" placeholder="Organisation" value={form.organization} onChange={(e) => setForm((p) => ({ ...p, organization: e.target.value }))} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))} /> Aktiv</label>
        </div>

        <textarea className="border rounded px-3 py-2 w-full min-h-[90px]" placeholder="Notizen" value={form.notes} onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))} />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input className="border rounded px-3 py-2" placeholder="Unmaskierte Rollen (z. B. ADMIN,LTSTB)" value={form.unmasked_roles} onChange={(e) => setForm((p) => ({ ...p, unmasked_roles: e.target.value }))} />
          <input className="border rounded px-3 py-2" placeholder="Maskierte Rollen (z. B. S1,S2)" value={form.masked_roles} onChange={(e) => setForm((p) => ({ ...p, masked_roles: e.target.value }))} />
        </div>

        <div className="space-y-2">
          <div className="font-medium">Kanäle</div>
          {form.channels.map((channel, index) => (
            <div key={`ch-${index}`} className="grid grid-cols-1 md:grid-cols-[120px_1fr_1fr_auto] gap-2 items-center">
              <select className="border rounded px-2 py-2" value={channel.type} onChange={(e) => updateChannel(index, { type: e.target.value })}>
                <option value="phone">Telefon</option>
                <option value="email">E-Mail</option>
              </select>
              <input className="border rounded px-3 py-2" placeholder="Wert" value={channel.value} onChange={(e) => updateChannel(index, { value: e.target.value })} />
              <input className="border rounded px-3 py-2" placeholder="Label" value={channel.label} onChange={(e) => updateChannel(index, { label: e.target.value })} />
              <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={channel.is_primary} onChange={(e) => updateChannel(index, { is_primary: e.target.checked })} /> Primär</label>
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
                unmasked_roles: splitRoles(form.unmasked_roles),
                masked_roles: splitRoles(form.masked_roles),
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
