// client/src/components/KnowledgeIndexAdminPanel.jsx
//
// Adminpanel, „Knowledge-Basis (RAG)“: verwendeter Index, Auswahl des Embedding-Modells und Neuaufbau.
import React, { useEffect, useState } from "react";
import { useAdminSave } from "./admin/AdminSave.jsx";

const LOCAL = "local";

async function request(path, options) {
  const res = await fetch(path, { credentials: "include", cache: "no-store", ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false || data.error) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
// Ollama meldet Suchmodelle mit der Fähigkeit „embedding“; ältere Versionen melden keine Fähigkeiten, dann alle anbieten
export function embeddingModelNames(models) {
  const list = (models || []).filter((model) => model?.name);
  const known = list.some((model) => Array.isArray(model.capabilities));
  return list.filter((model) => !known || model.capabilities?.includes("embedding")).map((model) => model.name).sort();
}
const bareName = (name) => String(name || "").replace(/:latest$/, "");

/**
 * index: Angaben aus GET /api/user/admin/knowledge/files · onReload: Dateiliste und Index neu laden
 * serversKey: ändert sich, wenn die Ollama-Server gespeichert wurden (anderer Server = andere Modelle)
 */
export default function KnowledgeIndexAdminPanel({ index, locked, loading, running, setRunning, onReload, onMessage, onError, serversKey }) {
  const [saved, setSaved] = useState(null); // { model, fallback, serverId, serverLabel }
  const [draft, setDraft] = useState(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [models, setModels] = useState({ names: [], error: "" });

  async function load({ keepDraft = false } = {}) {
    const config = await request("/api/admin/llm-tasks");
    const serverId = config.embedding?.server || LOCAL, model = config.embedding?.model || null;
    setSaved({ model, fallback: config.defaults?.embeddingModel || "", serverId,
      serverLabel: serverId === LOCAL ? "Lokal" : (config.servers || []).find((srv) => srv.id === serverId)?.label || serverId });
    if (!keepDraft) { setDraft(model); setLoadedAt(Date.now()); }
    try {
      const data = await request(`/api/admin/llm-models?server=${encodeURIComponent(serverId)}`);
      setModels({ names: embeddingModelNames(data.models), error: "" });
    } catch (ex) {
      setModels({ names: [], error: ex.message || "Ollama nicht erreichbar" });
    }
  }
  const dirty = !!saved && draft !== saved.model;
  useEffect(() => {
    load({ keepDraft: dirty }).catch((ex) => setModels({ names: [], error: ex.message }));
  }, [serversKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    await request("/api/llm/embedding-model", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: draft }) });
    await load();
  }
  useAdminSave("knowledge-embedding", {
    label: "Embedding-Modell", value: draft, setValue: setDraft, baseKey: loadedAt, enabled: loadedAt > 0,
    save: async () => { await save(); await onReload(); },
  });

  // Speichert eine geänderte Auswahl gleich mit, damit der Index sicher mit dem angezeigten Modell entsteht
  async function ingest() {
    onError(""); onMessage(""); setRunning(true);
    try {
      if (dirty) await save();
      const data = await request("/api/user/admin/knowledge/ingest", { method: "POST" });
      onMessage(data.message || "Knowledge-Index erfolgreich aktualisiert.");
    } catch (ex) {
      onError(ex.message || "Ingest fehlgeschlagen");
    } finally {
      await onReload().catch(() => {});
      setRunning(false);
    }
  }

  const chosen = draft || saved?.fallback || "";
  const rebuild = !!index && !!chosen && bareName(index.builtWith) !== bareName(chosen);
  return (
    <div className="space-y-3">
      {/* Verwendeter Index: Modell und Zeitpunkt des letzten Ingests */}
      {index && (
        <div className="text-sm border rounded p-2 bg-gray-50" data-testid="knowledge-index-status">
          <div>Letzter Ingest: <b>{index.builtAt
            ? new Date(index.builtAt).toLocaleString("de-AT", { dateStyle: "medium", timeStyle: "short" })
            : "auf diesem Gerät noch keiner, verwendet wird der mit ESAS ausgelieferte Index"}</b></div>
          <div>Embedding-Modell des Index: <b>{index.builtWith}</b></div>
          <div className="text-xs text-gray-600">{index.files} Dateien, {index.chunks} Abschnitte im Index</div>
        </div>
      )}
      {/* Index passt nicht zum gespeicherten Embedding-Modell */}
      {index?.fits === false && !running && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
          Der Index wurde mit „{index.builtWith}“ aufgebaut, eingestellt ist „{index.embedModel}“.
          Bis zum Neuaufbau mit „Ingest starten“ findet der Chatbot Wissen nur über Stichworte, sobald er neu gestartet wurde.
        </div>
      )}
      {index?.reloaded && !running && (
        <div role="alert" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
          Embedding-Modell wurde neu geladen, bitte Ingest starten. Bis dahin passen Fragen und Index nicht genau zusammen.
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          Embedding-Modell für den Ingest
          <select data-help="knowledge.embeddingModel" className="border rounded px-2 py-1" disabled={locked || running || !saved}
            value={draft || ""} onChange={(e) => setDraft(e.target.value || null)}>
            <option value="">Vorgabe{saved?.fallback ? ` (${saved.fallback})` : ""}</option>
            {draft && !models.names.includes(draft) && <option value={draft}>{draft}</option>}
            {models.names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        {saved && <span className="text-xs text-gray-600">Modelle auf: {saved.serverLabel}</span>}
      </div>
      {models.error && <div className="text-xs text-rose-700">Embedding-Modelle nicht abrufbar: {models.error}</div>}
      {dirty && rebuild && (
        <div className="text-xs text-amber-700">„Ingest starten“ speichert die Auswahl und baut den Index damit neu auf.</div>
      )}
      <div className="flex items-center gap-2">
        <button data-help="knowledge.ingest" type="button" className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60"
          disabled={running || locked} onClick={ingest}>
          {running ? "Indexierung läuft…" : "Ingest starten"}
        </button>
        <button data-help="knowledge.refresh" type="button" className="px-3 py-2 border rounded" disabled={loading}
          onClick={() => Promise.all([onReload(), load({ keepDraft: dirty })]).catch((ex) => onError(ex.message))}>
          Liste aktualisieren
        </button>
      </div>
    </div>
  );
}
