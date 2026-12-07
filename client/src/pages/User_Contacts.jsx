import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUserAuth } from "../components/User_AuthProvider.jsx";
import {
  contactsCreate,
  contactsDelete,
  contactsDetail,
  contactsExportUrl,
  contactsFieldOptions,
  contactsImport,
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
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const requestRef = useRef(null);
  const pageSize = 100;
  useEffect(() => {
    const timer = setTimeout(() => { setPage(0); setDebouncedSearch(search); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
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
  const importInputRef = useRef(null);
  const [importInfo, setImportInfo] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importConflicts, setImportConflicts] = useState([]);

  // Import (nur Admin): Datei lesen -> Vorschau (dryRun) -> Rückfrage Abgleichmodus -> Import
  const onImportFile = async (file) => {
    if (!file) return;
    setImportBusy(true);
    setImportInfo("");
    setImportConflicts([]);
    setError("");
    try {
      const content = await file.text();
      const preview = await contactsImport({ content, fileName: file.name, dryRun: true });
      const count = Number(preview?.count) || 0;
      if (!count) {
        setError("Die Datei enthält keine Kontakte.");
        return;
      }
      setImportConflicts(preview?.conflicts || []);
      // eslint-disable-next-line no-alert
      const overwrite = window.confirm(
        `${count} Kontakte in „${file.name}“ gefunden.\n\n` +
        `Vorschau: ${preview.created ?? 0} neu, ${preview.updated ?? 0} eindeutig zugeordnet, ${(preview.conflicts || []).length} Konflikte.\n\n` +
        "Eindeutig zugeordnete Kontakte ergänzen (vorhandene Kanäle und Sichtbarkeit bleiben)? Konflikte werden nicht importiert.\n\n" +
        "OK = ergänzen und neue anlegen\nAbbrechen = nächste Rückfrage für ausschließlich neue Kontakte"
      );
      if (!overwrite && !window.confirm("Nur neue, konfliktfreie Kontakte anlegen?")) return;
      const result = await contactsImport({ content, fileName: file.name, mode: overwrite ? "upsert" : "skip" });
      setImportConflicts(result?.conflicts || []);
      const errCount = Array.isArray(result?.errors) ? result.errors.length : 0;
      setImportInfo(
        `Import: ${result?.created ?? 0} neu, ${result?.updated ?? 0} aktualisiert, ${result?.skipped ?? 0} übersprungen` +
        (errCount ? `, ${errCount} ungültige Datensätze` : "") + `, ${(result?.conflicts || []).length} Konflikte zur Prüfung`
      );
      await Promise.all([load(), loadFieldOptions()]);
    } catch (err) {
      const msg = String(err?.message || err);
      // "invalid_id" kommt von POST /api/contacts/:id -> der Server kennt /import noch nicht (alte Version läuft)
      setError(msg.includes("invalid_id")
        ? "Import fehlgeschlagen: Der Server läuft noch mit einer älteren Version (Import unbekannt). Bitte den Dienst kanban-server neu starten."
        : `Import fehlgeschlagen: ${msg}`);
    } finally {
      setImportBusy(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  };

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const data = await contactsList({ q: debouncedSearch, activeOnly, filterFunction, filterOrganization, limit: pageSize, offset: page * pageSize, signal: controller.signal });
      if (controller.signal.aborted) return;
      const next = Array.isArray(data?.items) ? data.items : [];
      if (next.length === 0 && page > 0) { setPage(p => Math.max(0, p - 1)); return; }
      setItems(next);
      setHasMore(data?.hasMore === true);
    } catch (err) {
      if (!controller.signal.aborted) {
        const message = err?.message || "Kontakte konnten nicht geladen werden.";
        setError(message.includes("contacts_database_unavailable")
          ? "Kontakt-Datenbank derzeit nicht verfügbar. Bitte die Datenbankinstallation und Dienst-Konfiguration prüfen lassen."
          : message);
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [debouncedSearch, activeOnly, filterFunction, filterOrganization, page]);

  const loadFieldOptions = useCallback(async () => {
    try {
      const data = await contactsFieldOptions();
      const item = data?.item || {};
      setFieldOptions({
        role_function: Array.isArray(item.role_function) ? item.role_function : [],
        organization: Array.isArray(item.organization) ? item.organization : [],
      });
    } catch {
      // Abruf fehlgeschlagen: letzte bekannte Optionen behalten (sonst würden gesetzte Filter fälschlich zurückgesetzt)
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
    return () => requestRef.current?.abort();
  }, [load]);

  useEffect(() => {
    loadFieldOptions().catch(() => {});
  }, [loadFieldOptions]);

  // Wird eine Funktion/Organisation von keinem Kontakt mehr verwendet, fällt sie aus der Auswahl –
  // ein darauf gesetzter Filter würde sonst unsichtbar weiter wirken (leere Liste). Dann Filter zurücksetzen.
  useEffect(() => {
    // Vergleich ohne Groß-/Kleinschreibung – so filtert auch der Server (LOWER(...) = LOWER(filter))
    const has = (list, value) => list.some((opt) => String(opt).toLowerCase() === String(value).toLowerCase());
    if (filterFunction && !has(fieldOptions.role_function, filterFunction)) setFilterFunction("");
    if (filterOrganization && !has(fieldOptions.organization, filterOrganization)) setFilterOrganization("");
  }, [fieldOptions]); // eslint-disable-line react-hooks/exhaustive-deps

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
          <input data-help="contacts.search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Suche..."
            className="px-3 py-2 rounded border"
          />
          <label className="text-sm flex items-center gap-1"><input data-help="contacts.activeOnly" type="checkbox" checked={activeOnly} onChange={(e) => { setPage(0); setActiveOnly(e.target.checked); }} /> Nur aktiv</label>
          <button data-help="contacts.refresh" type="button" onClick={() => load()} className="px-3 py-2 rounded border bg-white">Aktualisieren</button>
          <a data-help="contacts.export" href={contactsExportUrl("csv")} className="px-3 py-2 rounded border bg-white" title="Alle für Sie sichtbaren Kontakte als CSV (Excel) herunterladen">Export CSV</a>
          <a data-help="contacts.export" href={contactsExportUrl("json")} className="px-3 py-2 rounded border bg-white" title="Alle für Sie sichtbaren Kontakte als JSON (vollständige Sicherung) herunterladen">Export JSON</a>
          {isAdmin && (
            <>
              <button data-help="contacts.import"
                type="button"
                disabled={importBusy}
                onClick={() => importInputRef.current?.click()}
                className="px-3 py-2 rounded border bg-white disabled:opacity-60"
                title="Kontakte importieren: Name, Organisation und normalisierte Kontaktkanäle abgleichen"
              >
                {importBusy ? "Importiere…" : "Import"}
              </button>
              <input data-help="contacts.importFile"
                ref={importInputRef}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                className="hidden"
                onChange={(e) => onImportFile(e.target.files?.[0])}
              />
            </>
          )}
          {canCreate && <button data-help="contacts.new" type="button" onClick={() => setCreateOpen(true)} className="px-3 py-2 rounded bg-emerald-600 text-white">+ Neu</button>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select data-help="contacts.filterFunction"
          value={filterFunction}
          onChange={(e) => { setPage(0); setFilterFunction(e.target.value); }}
          className="px-3 py-2 rounded border bg-white text-sm"
        >
          <option value="">Alle Funktionen</option>
          {fieldOptions.role_function.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
        <select data-help="contacts.filterOrganization"
          value={filterOrganization}
          onChange={(e) => { setPage(0); setFilterOrganization(e.target.value); }}
          className="px-3 py-2 rounded border bg-white text-sm"
        >
          <option value="">Alle Organisationen</option>
          {fieldOptions.organization.map((opt) => (
            <option key={opt} value={opt}>{opt}</option>
          ))}
        </select>
        {(filterFunction || filterOrganization) && (
          <button data-help="contacts.filterReset" type="button" onClick={() => { setPage(0); setFilterFunction(""); setFilterOrganization(""); }} className="px-3 py-2 rounded border bg-white text-sm text-gray-600">Filter zurücksetzen</button>
        )}
      </div>

      {error && <div className="mb-2 text-red-600 text-sm">{error}</div>}
      {importInfo && <div className="mb-2 text-emerald-700 text-sm">{importInfo}</div>}
      {importConflicts.length > 0 && <details className="mb-3 text-sm border rounded p-2">
        <summary data-help="contacts.conflicts">{importConflicts.length} Konflikte (nicht übernommen)</summary>
        <div className="max-h-64 overflow-auto">
          {importConflicts.map(c => <div key={c.index} className="py-1 border-b">
            Datensatz {c.index}: {c.display_name} – {c.reason}; Kandidaten: {(c.candidateIds || []).join(", ")}
          </div>)}
        </div>
      </details>}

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
                <th>Sichtbar für</th>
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
                  <td>{Array.isArray(item.visible_roles) && item.visible_roles.length ? item.visible_roles.join(", ") : "alle"}</td>
                  <td>{item.is_active ? "Aktiv" : "Inaktiv"}</td>
                  <td>
                    <div className="flex gap-1">
                      <button data-help="contacts.view" type="button" className="px-2 py-1 rounded border" onClick={async () => {
                        const detail = await contactsDetail(item.id);
                        setViewItem(detail?.item || null);
                      }}>Ansehen</button>
                      {(isAdmin || item.visibility === "full") && (
                        <>
                          <button data-help="contacts.edit" type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            const detail = await contactsDetail(item.id);
                            setEditItem(detail?.item || null);
                          }}>Bearbeiten</button>
                          <button data-help="contacts.toggleActive" type="button" className="px-2 py-1 rounded border" onClick={async () => {
                            await contactsSetActive(item.id, !item.is_active);
                            await Promise.all([load(), loadFieldOptions()]);
                          }}>{item.is_active ? "Deaktivieren" : "Aktivieren"}</button>
                          {isAdmin && (
                            <button data-help="contacts.delete" type="button" className="px-2 py-1 rounded border text-red-700" onClick={async () => {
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

      <div className="flex items-center justify-center gap-3 p-2 text-sm">
        <button data-help="contacts.prev" type="button" disabled={loading || page === 0} onClick={() => setPage(p => p - 1)} className="border rounded px-2 py-1 disabled:opacity-50">Zurück</button>
        <span>Seite {page + 1}</span>
        <button data-help="contacts.next" type="button" disabled={loading || !hasMore} onClick={() => setPage(p => p + 1)} className="border rounded px-2 py-1 disabled:opacity-50">Weiter</button>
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
