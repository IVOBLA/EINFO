import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import { hasRole } from "../auth/roleUtils.js";
import {
  contactsCreate,
  contactsDelete,
  contactsDetail,
  contactsList,
  contactsSetActive,
  contactsUpdate,
} from "../api";
import ContactViewModal from "../components/contacts/ContactViewModal.jsx";
import ContactEditorModal from "../components/contacts/ContactEditorModal.jsx";

const WRITER_ROLES = ["ADMIN", "LTSTB", "LTSTBSTV"];

function userCanWrite(user) {
  const currentRoles = [];
  if (user?.role) currentRoles.push(String(user.role).toUpperCase());
  if (Array.isArray(user?.roles)) {
    for (const role of user.roles) {
      const roleId = typeof role === "string" ? role : role?.id;
      if (roleId) currentRoles.push(String(roleId).toUpperCase());
    }
  }
  return currentRoles.some((roleId) => WRITER_ROLES.includes(roleId)) || WRITER_ROLES.some((roleId) => hasRole(roleId));
}

export default function User_Contacts() {
  const { user } = useUserAuth();
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [viewItem, setViewItem] = useState(null);
  const [editItem, setEditItem] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const canWrite = useMemo(() => userCanWrite(user), [user]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await contactsList({ q: search, activeOnly });
      setItems(Array.isArray(data?.items) ? data.items : []);
    } catch (err) {
      setError(err?.message || "Kontakte konnten nicht geladen werden.");
    } finally {
      setLoading(false);
    }
  }, [search, activeOnly]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  return (
    <div className="p-3 md:p-4 h-full flex flex-col w-full watermark-layer">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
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
          {canWrite && <button type="button" onClick={() => setCreateOpen(true)} className="px-3 py-2 rounded bg-emerald-600 text-white">+ Neu</button>}
        </div>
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
                      {canWrite && (
                        <>
                          <button type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            const detail = await contactsDetail(item.id);
                            setEditItem(detail?.item || null);
                          }}>Bearbeiten</button>
                          <button type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            await contactsSetActive(item.id, !item.is_active);
                            await load();
                          }}>{item.is_active ? "Deaktivieren" : "Aktivieren"}</button>
                          <button type="button" className="px-2 py-1 rounded border text-red-700" onClick={async () => {
                            if (!window.confirm("Kontakt wirklich löschen?")) return;
                            await contactsDelete(item.id);
                            await load();
                          }}>Löschen</button>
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
      {createOpen && canWrite && (
        <ContactEditorModal
          mode="create"
          onClose={() => setCreateOpen(false)}
          saving={saving}
          onSubmit={async (payload) => {
            setSaving(true);
            try {
              await contactsCreate(payload);
              setCreateOpen(false);
              await load();
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
      {editItem && canWrite && (
        <ContactEditorModal
          mode="edit"
          initialValue={editItem}
          onClose={() => setEditItem(null)}
          saving={saving}
          onSubmit={async (payload) => {
            setSaving(true);
            try {
              await contactsUpdate(editItem.id, payload);
              setEditItem(null);
              await load();
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
    </div>
  );
}
