import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import {
  contactsCreate,
  contactsDelete,
  contactsDetail,
  contactsFieldOptions,
  contactsList,
  contactsSetActive,
  contactsUpdate,
} from "../api";
import ContactViewModal from "../components/contacts/ContactViewModal.jsx";
import ContactEditorModal from "../components/contacts/ContactEditorModal.jsx";
import { User_getRoles } from "../utils/User_auth.js";

function normalizeRoleId(raw) {
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim().toUpperCase();
  const id = raw?.id ?? raw?.role;
  return typeof id === "string" ? id.trim().toUpperCase() : "";
}

function extractRoleIds(user) {
  const roleIds = new Set();
  const primary = normalizeRoleId(user?.role);
  if (primary) roleIds.add(primary);
  if (Array.isArray(user?.roles)) {
    for (const entry of user.roles) {
      const roleId = normalizeRoleId(entry);
      if (roleId) roleIds.add(roleId);
    }
  }
  return [...roleIds];
}

export default function User_Contacts() {
  const { user } = useUserAuth();
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const [filterFunction, setFilterFunction] = useState("");
  const [filterOrganization, setFilterOrganization] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [viewItem, setViewItem] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [availableRoles, setAvailableRoles] = useState([]);
  const [fieldOptions, setFieldOptions] = useState({ role_function: [], organization: [] });

  const roleIds = useMemo(() => extractRoleIds(user), [user]);
  const isAdmin = useMemo(() => roleIds.includes("ADMIN"), [roleIds]);
  const canCreate = roleIds.length > 0;

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await contactsList({ q: search, activeOnly, filterFunction, filterOrganization });
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setError(err?.message || "Kontakte konnten nicht geladen werden.");
    } finally {
      setLoading(false);
    }
  }, [search, activeOnly, filterFunction, filterOrganization]);

  const loadFieldOptions = useCallback(async () => {
    try {
      const data = await contactsFieldOptions();
      const item = data?.item || {};
      setFieldOptions({
        role_function: Array.isArray(item.role_function) ? item.role_function : [],
        organization: Array.isArray(item.organization) ? item.organization : [],
      });
    } catch {
      setFieldOptions({ role_function: [], organization: [] });
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  useEffect(() => {
    loadFieldOptions().catch(() => {});
  }, [loadFieldOptions]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await User_getRoles();
        if (cancelled) return;
        const roles = Array.isArray(response?.roles) ? response.roles : [];
        const normalizedRoles = roles
          .map((entry) => ({
            id: normalizeRoleId(entry),
            label: typeof entry?.label === "string" && entry.label.trim() ? entry.label.trim() : normalizeRoleId(entry),
          }))
          .filter((entry) => entry.id && entry.id !== "ADMIN")
          .sort((a, b) => b.label.localeCompare(a.label, "de", { sensitivity: "base" }));
        setAvailableRoles(normalizedRoles);
      } catch {
        if (!cancelled) setAvailableRoles([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="p-3 md:p-4 h-full flex flex-col w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <h1 className="text-xl font-bold">Kontakte</h1>
        <div className="flex items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Suche..."
            className="px-3 py-2 rounded border"
          />
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} /> Nur aktiv</label>
          <button type="button" onClick={() => load()} className="px-3 py-2 rounded border bg-white">Aktualisieren</button>
          {canCreate && <button type="button" onClick={() => setCreateOpen(true)} className="px-3 py-2 rounded bg-emerald-600 text-white">+ Neu</button>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select
          value={filterFunction}
          onChange={(e) => setFilterFunction(e.target.value)}
          className="px-3 py-2 rounded border bg-white text-sm"
        >
          <option value="">Alle Funktionen</option>
          {fieldOptions.role_function.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
        <select
          value={filterOrganization}
          onChange={(e) => setFilterOrganization(e.target.value)}
          className="px-3 py-2 rounded border bg-white text-sm"
        >
          <option value="">Alle Organisationen</option>
          {fieldOptions.organization.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
        {(filterFunction || filterOrganization) && (
          <button type="button" onClick={() => { setFilterFunction(""); setFilterOrganization(""); }} className="px-3 py-2 rounded border bg-white text-sm text-gray-600">Filter zurücksetzen</button>
        )}
      </div>

      {error && <div className="mb-2 text-red-600 text-sm">{error}</div>}

      <div className="flex-1 min-h-0 overflow-auto border rounded-lg bg-white/80 watermark-panel">
        {loading ? (
          <div className="p-4 text-gray-500">Lade…</div>
        ) : (
          <table className="min-w-[900px] w-full text-sm">
            <thead className="bg-gray-50 sticky top-0 z-10">
              <tr className="[&>th]:px-2 [&>th]:py-2 [&>th]:text-left font-semibold border-b">
                <th>Name</th>
                <th>Funktion</th>
                <th>Organisation</th>
                <th>Kanäle</th>
                <th>Status</th>
                <th>Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b [&>td]:px-2 [&>td]:py-2 align-top">
                  <td>{item.display_name}</td>
                  <td>{item.role_function || "—"}</td>
                  <td>{item.organization || "—"}</td>
                  <td>
                    {(item.channels || []).map((channel) => (
                      <div key={channel.id || `${channel.type}-${channel.value}`}>{channel.type}: {channel.value}</div>
                    ))}
                  </td>
                  <td>{item.is_active ? "Aktiv" : "Inaktiv"}</td>
                  <td>
                    <div className="flex gap-1">
                      <button type="button" className="px-2 py-1 rounded border" onClick={async () => {
                        const detail = await contactsDetail(item.id);
                        setViewItem(detail?.item || null);
                      }}>Ansehen</button>
                      {(isAdmin || item.visibility === "full") && (
                        <>
                          <button type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            const detail = await contactsDetail(item.id);
                            setEditItem(detail?.item || null);
                          }}>Bearbeiten</button>
                          <button type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            await contactsSetActive(item.id, !item.is_active);
                            await Promise.all([load(), loadFieldOptions()]);
                          }}>{item.is_active ? "Deaktivieren" : "Aktivieren"}</button>
                          {isAdmin && (
                            <button type="button" className="px-2 py-1 rounded border text-red-700" onClick={async () => {
                              if (!window.confirm("Kontakt wirklich löschen?")) return;
                              await contactsDelete(item.id);
                              await Promise.all([load(), loadFieldOptions()]);
                            }}>Löschen</button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {viewItem && <ContactViewModal contact={viewItem} onClose={() => setViewItem(null)} />}
      {createOpen && canCreate && (
        <ContactEditorModal
          mode="create"
          onClose={() => setCreateOpen(false)}
          saving={saving}
          availableRoles={availableRoles}
          fieldOptions={fieldOptions}
          onSubmit={async (payload) => {
            setSaving(true);
            try {
              await contactsCreate(payload);
              setCreateOpen(false);
              await Promise.all([load(), loadFieldOptions()]);
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
      {editItem && (isAdmin || editItem.visibility === "full") && (
        <ContactEditorModal
          mode="edit"
          initialValue={editItem}
          onClose={() => setEditItem(null)}
          saving={saving}
          availableRoles={availableRoles}
          fieldOptions={fieldOptions}
          onSubmit={async (payload) => {
            setSaving(true);
            try {
              await contactsUpdate(editItem.id, payload);
              setEditItem(null);
              await Promise.all([load(), loadFieldOptions()]);
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
    </div>
  );
}
