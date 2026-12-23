import React, { useEffect, useState, useRef } from "react";
import { buildApiUrl, buildChatbotApiUrl, CHATBOT_SERVER_ERROR_MESSAGE } from "../utils/http.js";
import { useAdminSave } from "./admin/AdminSave.jsx";

const DEFAULT_GEO_CONFIG = {
  bboxFilterEnabled: false,
  bboxFilterMode: "request_only",
  bboxFilterDocTypes: ["address"]
};

const DEFAULT_RAG_CONFIG = {
  enabled: true,
  knowledgeTopK: 8,
  knowledgeMaxChars: 6000,
  knowledgeScoreThreshold: 0.2,
  knowledgeUseMMR: true,
  sessionTopK: 6,
  sessionMaxChars: 3000,
  disasterSummaryMaxLength: 2000,
  totalMaxChars: 10000
};

function ensureGeoDefaults(taskConfig) {
  const geo = taskConfig?.geo || {};
  const docTypes = Array.isArray(geo.bboxFilterDocTypes) && geo.bboxFilterDocTypes.length
    ? geo.bboxFilterDocTypes
    : DEFAULT_GEO_CONFIG.bboxFilterDocTypes;
  return {
    ...taskConfig,
    geo: {
      ...DEFAULT_GEO_CONFIG,
      ...geo,
      bboxFilterDocTypes: docTypes
    }
  };
}

function ensureGeoDefaultsForTasks(tasksMap) {
  const entries = Object.entries(tasksMap || {});
  if (!entries.length) return {};
  return Object.fromEntries(
    entries.map(([key, value]) => [key, ensureGeoDefaults(value)])
  );
}

// Server-Zuordnung wird getrennt von den übrigen Task-Werten gespeichert (POST /api/llm/servers, atomar),
// damit „Server anlegen + Aufgabe zuordnen“ bzw. „Aufgabe umhängen + Server entfernen“ in einem Schritt gelingt.
const LOCAL_SERVER_ID = "local";
function stripServer(tasksMap) {
  return Object.fromEntries(Object.entries(tasksMap || {}).map(([key, { server: _server, ...rest }]) => [key, rest]));
}
function serverDraftFromConfig(configData) {
  return {
    servers: (configData.servers || []).map((srv) => ({ id: srv.id, label: srv.label, baseUrl: srv.baseUrl })),
    embeddingServer: configData.embedding?.server || LOCAL_SERVER_ID,
    embeddingModel: configData.embedding?.model || null,
    taskServers: Object.fromEntries(Object.entries(configData.tasks || {}).map(([key, task]) => [key, task.server || LOCAL_SERVER_ID]))
  };
}
// Ollama meldet Suchmodelle mit der Fähigkeit „embedding“; ältere Versionen melden keine Fähigkeiten, dann alle anbieten
function embeddingModelNames(models) {
  const list = (models || []).filter((model) => model?.name);
  const known = list.some((model) => Array.isArray(model.capabilities));
  return list.filter((model) => !known || model.capabilities?.includes("embedding")).map((model) => model.name).sort();
}
function newServerId(existing) {
  let id;
  do { id = `srv-${Math.random().toString(36).slice(2, 8)}`; } while (existing.some((srv) => srv.id === id));
  return id;
}

/**
 * SVG-basierter Linien-Graph für GPU-Metriken
 */
function MetricsGraph({ data, dataKey, label, unit, color, minY = 0, maxY = 100, height = 120 }) {
  if (!data || data.length === 0) {
    return (
      <div className="text-xs text-gray-500 text-center py-4">
        Keine Daten verfügbar
      </div>
    );
  }

  const width = 400;
  const padding = { top: 20, right: 50, bottom: 30, left: 50 };
  const graphWidth = width - padding.left - padding.right;
  const graphHeight = height - padding.top - padding.bottom;

  // Zeitbereich berechnen
  const maxTime = Math.max(...data.map(d => d.timestamp));
  const minTime = 0;
  const timeRange = maxTime - minTime || 1;

  // Y-Bereich aus Daten berechnen (mit Puffer)
  const values = data.map(d => d[dataKey]).filter(v => v !== null && v !== undefined);
  if (values.length === 0) {
    return (
      <div className="text-xs text-gray-500 text-center py-4">
        Keine {label}-Daten
      </div>
    );
  }

  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  const yMin = Math.min(minY, dataMin * 0.9);
  const yMax = Math.max(maxY, dataMax * 1.1);
  const yRange = yMax - yMin || 1;

  // Koordinaten berechnen
  const points = data
    .filter(d => d[dataKey] !== null && d[dataKey] !== undefined)
    .map(d => {
      const x = padding.left + (d.timestamp - minTime) / timeRange * graphWidth;
      const y = padding.top + graphHeight - ((d[dataKey] - yMin) / yRange * graphHeight);
      return { x, y, value: d[dataKey], time: d.timestamp };
    });

  // SVG-Pfad erstellen
  const pathData = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');

  // Bereich unter der Linie füllen
  const areaPath = pathData + ` L ${points[points.length - 1].x} ${padding.top + graphHeight} L ${points[0].x} ${padding.top + graphHeight} Z`;

  // Y-Achsen-Ticks
  const yTicks = [yMin, yMin + yRange / 2, yMax].map(v => ({
    value: Math.round(v),
    y: padding.top + graphHeight - ((v - yMin) / yRange * graphHeight)
  }));

  // X-Achsen-Ticks (Zeit in Sekunden)
  const xTicks = [];
  const tickInterval = Math.ceil(maxTime / 4000) * 1000; // Runde auf Sekunden
  for (let t = 0; t <= maxTime; t += tickInterval || 2000) {
    xTicks.push({
      value: (t / 1000).toFixed(0) + "s",
      x: padding.left + (t - minTime) / timeRange * graphWidth
    });
  }

  return (
    <div className="bg-gray-900 rounded p-2">
      <div className="text-xs text-gray-400 mb-1 flex justify-between">
        <span>{label}</span>
        <span>
          Min: {Math.round(dataMin)}{unit} | Max: {Math.round(dataMax)}{unit}
        </span>
      </div>
      <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
        {/* Hintergrund-Gitter */}
        {yTicks.map((tick, i) => (
          <line
            key={`grid-y-${i}`}
            x1={padding.left}
            y1={tick.y}
            x2={width - padding.right}
            y2={tick.y}
            stroke="#374151"
            strokeWidth="1"
            strokeDasharray="4,4"
          />
        ))}

        {/* Fläche unter der Linie */}
        <path d={areaPath} fill={color} fillOpacity="0.2" />

        {/* Hauptlinie */}
        <path d={pathData} fill="none" stroke={color} strokeWidth="2" />

        {/* Datenpunkte */}
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r="4"
            fill={color}
            stroke="#1f2937"
            strokeWidth="1"
          >
            <title>{p.value}{unit} @ {(p.time / 1000).toFixed(1)}s</title>
          </circle>
        ))}

        {/* Y-Achse */}
        <line
          x1={padding.left}
          y1={padding.top}
          x2={padding.left}
          y2={padding.top + graphHeight}
          stroke="#4B5563"
          strokeWidth="1"
        />
        {yTicks.map((tick, i) => (
          <text
            key={`y-${i}`}
            x={padding.left - 8}
            y={tick.y + 4}
            fontSize="10"
            fill="#9CA3AF"
            textAnchor="end"
          >
            {tick.value}{unit}
          </text>
        ))}

        {/* X-Achse */}
        <line
          x1={padding.left}
          y1={padding.top + graphHeight}
          x2={width - padding.right}
          y2={padding.top + graphHeight}
          stroke="#4B5563"
          strokeWidth="1"
        />
        {xTicks.map((tick, i) => (
          <text
            key={`x-${i}`}
            x={tick.x}
            y={padding.top + graphHeight + 15}
            fontSize="10"
            fill="#9CA3AF"
            textAnchor="middle"
          >
            {tick.value}
          </text>
        ))}
      </svg>
    </div>
  );
}

/**
 * LLMModelManager - Task-basierte LLM-Konfiguration mit GPU/CPU/RAM-Monitoring
 *
 * Features:
 * - Task-spezifische Parameter (model, temperature, maxTokens, timeout, numGpu, numCtx, topP, topK, repeatPenalty)
 * - Globales Modell-Override
 * - Live GPU-Monitoring (Auslastung, Temperatur, VRAM)
 * - Live System-Monitoring (CPU-Auslastung, Arbeitsspeicher)
 * - Verfügbare Ollama-Modelle
 * - Modell-Testing mit GPU/CPU/RAM-Metriken-Verlauf
 */
export default function LLMModelManager({ chatbotReady = true }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(null); // taskType beim Speichern
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [retrying, setRetrying] = useState(false); // Retry-Status bei Netzwerkfehlern

  // Config-Daten
  const [globalModelOverride, setGlobalModelOverride] = useState(null);
  const [tasks, setTasks] = useState({});
  const [ragDefaults, setRagDefaults] = useState({}); // defaults.tasks from API
  const [ollamaModels, setOllamaModels] = useState([]);
  const [modelsError, setModelsError] = useState("");

  // Ollama-Server (gespeicherter Stand + Entwurf) und Ergebnis von „Verbindung testen“
  const [savedServers, setSavedServers] = useState({ servers: [], embeddingServer: LOCAL_SERVER_ID, embeddingModel: null, taskServers: {} });
  const [serverDraft, setServerDraft] = useState({ servers: [], embeddingServer: LOCAL_SERVER_ID, embeddingModel: null, taskServers: {} });
  const [embeddingDefault, setEmbeddingDefault] = useState("");
  const [embeddingModels, setEmbeddingModels] = useState({ names: [], error: "" }); // Suchmodelle des Embedding-Servers
  const [serverStatus, setServerStatus] = useState({}); // id -> { state: "testing"|"ok"|"error", text }
  const [modelsServer, setModelsServer] = useState(LOCAL_SERVER_ID);
  const modelsServerRef = useRef(null);
  const modelsRequestRef = useRef(0);
  function selectModelsServer(id) {
    modelsServerRef.current = id;
    setModelsServer(id);
    try { localStorage.setItem("einfo.llm.modelsServer", id); } catch {}
  }

  // GPU-Status
  const [gpuStatus, setGpuStatus] = useState(null);
  const [gpuLoading, setGpuLoading] = useState(false);

  // System-Status (CPU + RAM)
  const [systemStatus, setSystemStatus] = useState(null);

  // GPU-Historie für Liniendiagramme
  const [gpuHistory, setGpuHistory] = useState([]);
  const historyStartTimeRef = useRef(null); // useRef statt useState für Closure-Problem
  const [historyTimeRange, setHistoryTimeRange] = useState(300); // in Sekunden (default: 5 Min)
  const [updateInterval, setUpdateInterval] = useState(5000); // in Millisekunden (default: 5s)

  // Refs für aktuelle Werte in Closures
  const updateIntervalRef = useRef(updateInterval);
  const historyTimeRangeRef = useRef(historyTimeRange);
  useEffect(() => { updateIntervalRef.current = updateInterval; }, [updateInterval]);
  useEffect(() => { historyTimeRangeRef.current = historyTimeRange; }, [historyTimeRange]);

  // Lokale Änderungen (Draft)
  const [taskDrafts, setTaskDrafts] = useState({});

  // Test-Dialog
  const [testingModel, setTestingModel] = useState(null);
  const [testQuestion, setTestQuestion] = useState("Was ist 2+2?");
  const [testResult, setTestResult] = useState(null);
  const [testRunning, setTestRunning] = useState(false);
  const [streamingAnswer, setStreamingAnswer] = useState(""); // Live-gestreamte Antwort
  const [testTaskType, setTestTaskType] = useState("chat"); // NEU: Task-Typ für Test
  const [showPromptEditor, setShowPromptEditor] = useState(false); // NEU: Prompt-Editor anzeigen
  const [editedPrompts, setEditedPrompts] = useState(null); // NEU: Bearbeitete Prompts
  const [loadingPrompts, setLoadingPrompts] = useState(false); // NEU: Prompts laden

  // Prompt-Template-Editor
  const [promptTemplates, setPromptTemplates] = useState([]);
  const [templateHints, setTemplateHints] = useState([]);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [templateContent, setTemplateContent] = useState("");
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [configLoadedAt, setConfigLoadedAt] = useState(0);     // Basis für "geändert" (Modell/Tasks)
  const [templateLoadedAt, setTemplateLoadedAt] = useState(0);

  // ---- Speichern/Abbrechen über die Leiste des Admin-Bereichs (statt einzelner Knöpfe) ----
  const postChatbot = async (path, body, method = "POST") => {
    const res = await fetch(buildApiUrl(path), {
      method, credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || "Fehler beim Speichern");
    return data;
  };
  useAdminSave("llm-global", {
    label: "Globales Modell", value: globalModelOverride ?? null, setValue: setGlobalModelOverride,
    baseKey: configLoadedAt, enabled: configLoadedAt > 0,
    save: async () => { await postChatbot("/api/llm/global-model", { model: globalModelOverride }); await loadAll(); },
  });
  useAdminSave("llm-tasks", {
    label: "Modelle je Aufgabe", value: taskDrafts, setValue: setTaskDrafts,
    baseKey: configLoadedAt, enabled: configLoadedAt > 0,
    save: async () => {
      for (const key of Object.keys(taskDrafts)) {
        if (JSON.stringify(taskDrafts[key]) === JSON.stringify(tasks[key])) continue;
        await postChatbot("/api/llm/task-config", { taskType: key, updates: taskDrafts[key] });
      }
      await loadAll();
    },
  });
  useAdminSave("llm-servers", {
    label: "Ollama-Server", value: serverDraft, setValue: setServerDraft,
    baseKey: configLoadedAt, enabled: configLoadedAt > 0,
    save: async () => { await postChatbot("/api/llm/servers", serverDraft); await loadAll(); },
  });
  useAdminSave("llm-template", {
    label: `Prompt-Template${selectedTemplate ? ` ${selectedTemplate}` : ""}`, value: templateContent, setValue: setTemplateContent,
    baseKey: `${selectedTemplate}|${templateLoadedAt}`, enabled: !!selectedTemplate,
    save: async () => { await postChatbot(`/api/llm/prompt-templates/${encodeURIComponent(selectedTemplate)}`, { content: templateContent }, "PUT"); await loadPromptTemplates(); },
  });

  // Hinweis auf eine angepasste Chat-Vorlage ohne Quellenregel sofort zeigen
  useEffect(() => { loadPromptTemplates(); }, []);

  // Daten laden mit Auto-Retry bei Netzwerkfehlern
  useEffect(() => {
    loadAll();
    const gpuInterval = chatbotReady ? setInterval(loadGpuStatus, updateInterval) : null;

    // Retry-Mechanismus: Versuche alle 3 Sekunden neu zu laden wenn Netzwerkfehler
    const retryInterval = setInterval(() => {
      if (retrying) {
        loadAll();
      }
    }, 3000);

    return () => {
      clearInterval(gpuInterval);
      clearInterval(retryInterval);
    };
  }, [retrying, updateInterval, chatbotReady]);

  async function loadAll() {
    // Beim ersten Laden oder manuellen Reload: zeige Loading-Spinner
    // Bei Auto-Retry: zeige nur Retry-Meldung, kein Loading-Spinner
    if (!retrying) {
      setLoading(true);
    }
    setErr("");
    try {
      // Config laden
      const configRes = await fetch(buildApiUrl("/api/admin/llm-tasks"), { credentials: "include" });
      const configData = await configRes.json();
      if (!configRes.ok) throw new Error(configData.error || "Fehler beim Laden der Config");

      setGlobalModelOverride(configData.globalModelOverride);
      const loadedServers = serverDraftFromConfig(configData);
      setSavedServers(loadedServers);
      setServerDraft(loadedServers);
      setEmbeddingDefault(configData.defaults?.embeddingModel || "");
      setServerStatus({});
      const tasksWithGeo = ensureGeoDefaultsForTasks(stripServer(configData.tasks || {}));
      setTasks(tasksWithGeo);
      setTaskDrafts(tasksWithGeo); // Initialisiere Drafts
      setConfigLoadedAt(Date.now());
      if (configData.defaults?.tasks) {
        setRagDefaults(configData.defaults.tasks);
      }

      let preferred = modelsServerRef.current;
      if (!preferred) {
        try { preferred = localStorage.getItem("einfo.llm.modelsServer"); } catch {}
      }
      const valid = (id) => id === LOCAL_SERVER_ID || loadedServers.servers.some(srv => srv.id === id);
      const listServer = valid(preferred) ? preferred : loadedServers.servers[0]?.id || LOCAL_SERVER_ID;
      selectModelsServer(listServer);
      await loadOllamaModels(listServer);
      if (chatbotReady) {
        try { await loadGpuStatus(); } catch { /* Monitoring unavailable */ }
      }

      // Erfolgreich geladen - stoppe Retry
      setRetrying(false);
    } catch (ex) {
      // NetworkError / TypeError indicates server not reachable.
      // Also detect proxy 503 response ("nicht erreichbar") which arrives as
      // a regular Error (fetch itself succeeded, but the proxy returned 503 JSON).
      const msg = ex.message || "";
      const isServerUnreachable =
        ex instanceof TypeError || ex.name === "TypeError" ||
        msg.toLowerCase().includes("network") ||
        msg.includes("nicht erreichbar");

      if (isServerUnreachable) {
        setErr(CHATBOT_SERVER_ERROR_MESSAGE);
        setRetrying(true); // Aktiviere Auto-Retry
      } else {
        setErr(msg || "Fehler beim Laden der Daten");
        setRetrying(false); // Kein Auto-Retry bei anderen Fehlern
      }
    } finally {
      setLoading(false);
    }
  }

  /** Installierte Modelle eines (gespeicherten) Ollama-Servers */
  async function fetchServerModels(serverId) {
    const query = serverId && serverId !== LOCAL_SERVER_ID ? `?server=${encodeURIComponent(serverId)}` : "";
    const res = await fetch(buildApiUrl(`/api/admin/llm-models${query}`), { credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Fehler ${res.status}`);
    return data;
  }

  async function loadOllamaModels(serverId) {
    const request = ++modelsRequestRef.current;
    setModelsError("");
    setOllamaModels([]);
    try {
      const data = await fetchServerModels(serverId);
      if (request !== modelsRequestRef.current) return;
      setOllamaModels(data.models || []);
    } catch (ex) {
      if (request !== modelsRequestRef.current) return;
      setOllamaModels([]);
      setModelsError(ex.message || "Ollama nicht erreichbar");
    }
  }

  // Auswahlliste „Embedding-Modell“: Modelle des gewählten Embedding-Servers (nur gespeicherte Server sind abfragbar)
  const embeddingServerSaved = serverDraft.embeddingServer === LOCAL_SERVER_ID ||
    savedServers.servers.some((srv) => srv.id === serverDraft.embeddingServer);
  useEffect(() => {
    if (!configLoadedAt) return undefined;
    let active = true;
    setEmbeddingModels({ names: [], error: "" });
    if (!embeddingServerSaved) return undefined;
    fetchServerModels(serverDraft.embeddingServer)
      .then((data) => { if (active) setEmbeddingModels({ names: embeddingModelNames(data.models), error: "" }); })
      .catch((ex) => { if (active) setEmbeddingModels({ names: [], error: ex.message || "Ollama nicht erreichbar" }); });
    return () => { active = false; };
  }, [serverDraft.embeddingServer, embeddingServerSaved, configLoadedAt]);

  async function testServer(serverId) {
    setServerStatus((prev) => ({ ...prev, [serverId]: { state: "testing", text: "Prüfe Verbindung…" } }));
    try {
      const data = await fetchServerModels(serverId);
      const count = (data.models || []).length;
      setServerStatus((prev) => ({ ...prev, [serverId]: { state: "ok", text: `Erreichbar – ${count} Modell${count === 1 ? "" : "e"} installiert${Number.isFinite(data.durationMs) ? ` (${data.durationMs} ms)` : ""}` } }));
    } catch (ex) {
      setServerStatus((prev) => ({ ...prev, [serverId]: { state: "error", text: `Nicht erreichbar: ${ex.message || ex}` } }));
    }
  }

  function updateServerEntry(index, field, value) {
    setServerDraft((prev) => ({
      ...prev,
      servers: prev.servers.map((srv, i) => (i === index ? { ...srv, [field]: value } : srv))
    }));
  }

  function addServer() {
    setServerDraft((prev) => ({
      ...prev,
      servers: [...prev.servers, { id: newServerId(prev.servers), label: "", baseUrl: "http://" }]
    }));
  }

  function removeServer(index) {
    setServerDraft((prev) => {
      const removed = prev.servers[index]?.id;
      // Aufgaben/Embeddings auf dem entfernten Server wieder lokal ausführen
      const taskServers = Object.fromEntries(Object.entries(prev.taskServers)
        .map(([key, srv]) => [key, srv === removed ? LOCAL_SERVER_ID : srv]));
      return {
        ...prev,
        servers: prev.servers.filter((_, i) => i !== index),
        embeddingServer: prev.embeddingServer === removed ? LOCAL_SERVER_ID : prev.embeddingServer,
        taskServers
      };
    });
  }

  function updateTaskServer(taskType, serverId) {
    setServerDraft((prev) => ({ ...prev, taskServers: { ...prev.taskServers, [taskType]: serverId } }));
  }

  // Ein Server ist nur dann testbar, wenn er unverändert gespeichert ist (der Chatbot kennt nur gespeicherte Adressen)
  function isServerSaved(srv) {
    return savedServers.servers.some((s) => s.id === srv.id && s.baseUrl === srv.baseUrl);
  }

  const serverOptions = [
    { id: LOCAL_SERVER_ID, label: "Lokal (dieser Server)" },
    ...serverDraft.servers.map((srv) => ({ id: srv.id, label: srv.label || srv.baseUrl || srv.id }))
  ];

  async function loadGpuStatus() {
    setGpuLoading(true);
    try {
      // GPU-Status laden
      const gpuRes = await fetch(buildChatbotApiUrl("/api/llm/gpu"), { credentials: "include" });
      const gpuData = await gpuRes.json();
      if (gpuRes.ok) {
        setGpuStatus(gpuData.gpuStatus);

        // Historie-Daten sammeln (nur wenn GPU verfügbar)
        if (gpuData.gpuStatus?.available && gpuData.gpuStatus?.gpus?.length > 0) {
          const gpu = gpuData.gpuStatus.gpus[0]; // Erste GPU
          const now = Date.now();

          // Wenn Historie noch nicht gestartet, setze Start-Zeit
          if (historyStartTimeRef.current === null) {
            historyStartTimeRef.current = now;
          }

          const timestamp = now - historyStartTimeRef.current;

          const newPoint = {
            timestamp,
            utilizationPercent: gpu.utilizationPercent,
            memoryUsedMb: gpu.memoryUsedMb,
            temperatureCelsius: gpu.temperatureCelsius
          };

          setGpuHistory((prev) => {
            // Neue Daten hinzufügen und auf gewählten Zeitraum begrenzen
            // maxPoints = timeRange (in Sekunden) / Intervall (in Sekunden)
            const intervalSeconds = updateIntervalRef.current / 1000;
            const maxPoints = Math.ceil(historyTimeRangeRef.current / intervalSeconds);
            const updated = [...prev, newPoint];
            return updated.slice(-maxPoints);
          });
        }
      }

      // System-Status laden (CPU + RAM)
      const sysRes = await fetch(buildChatbotApiUrl("/api/llm/system"), { credentials: "include" });
      const sysData = await sysRes.json();
      if (sysRes.ok) setSystemStatus(sysData.systemStatus);
    } catch {
      // Ignoriere Fehler beim Status-Laden
    } finally {
      setGpuLoading(false);
    }
  }



  // Lade Prompt-Vorschau für den aktuellen Task-Typ
  async function loadPromptsForPreview() {
    setLoadingPrompts(true);
    try {
      // Mache einen Dummy-Request um die Prompts zu bekommen (ohne tatsächlichen LLM-Aufruf)
      // Wir nutzen den Test-Endpunkt mit einem speziellen Flag
      const res = await fetch(buildChatbotApiUrl("/api/llm/test-with-metrics-stream"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: testingModel,
          question: testQuestion || "Testfrage",
          taskType: testTaskType,
          previewOnly: true
        })
      });

      // Da es ein SSE-Endpunkt ist, lesen wir das "prompts" Event
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // Parse SSE-Events (Format: "event: prompts\ndata: {...}\n\n")
        const events = buffer.split("\n\n");
        for (const event of events) {
          const dataMatch = event.match(/data: (.+)/);
          if (dataMatch) {
            try {
              const data = JSON.parse(dataMatch[1]);
              if (data.rawRequest && data.rawRequest.messages) {
                const systemMsg = data.rawRequest.messages.find(m => m.role === "system");
                const userMsg = data.rawRequest.messages.find(m => m.role === "user");
                setEditedPrompts({
                  systemPrompt: systemMsg?.content || "",
                  userPrompt: userMsg?.content || ""
                });
                reader.cancel();
                return;
              }
            } catch {
              // Ignoriere Parse-Fehler
            }
          }
        }
      }
    } catch (ex) {
      console.error("Fehler beim Laden der Prompts:", ex);
    } finally {
      setLoadingPrompts(false);
    }
  }

  // Lade Prompt-Templates Liste
  async function loadPromptTemplates() {
    try {
      const res = await fetch(buildApiUrl("/api/llm/prompt-templates"), { credentials: "include" });
      const data = await res.json();
      if (data.ok) {
        setPromptTemplates(data.templates || []);
        setTemplateHints(data.hints || []);
      }
    } catch (ex) {
      console.error("Fehler beim Laden der Prompt-Templates:", ex);
    }
  }

  // Lade ein einzelnes Template
  async function loadTemplate(name) {
    setTemplateLoading(true);
    try {
      const res = await fetch(buildApiUrl(`/api/llm/prompt-templates/${encodeURIComponent(name)}`), { credentials: "include" });
      const data = await res.json();
      if (data.ok) {
        setSelectedTemplate(name);
        setTemplateContent(data.content);
        setTemplateLoadedAt(Date.now());
      }
    } catch (ex) {
      console.error("Fehler beim Laden des Templates:", ex);
    } finally {
      setTemplateLoading(false);
    }
  }

  async function testModel(modelName) {
    setTestRunning(true);
    setTestResult(null);
    setStreamingAnswer("");

    try {
      // Verwende SSE-Streaming-Endpunkt für Live-Antwort
      const res = await fetch(buildChatbotApiUrl("/api/llm/test-with-metrics-stream"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelName,
          question: testQuestion,
          taskType: testTaskType,
          editedPrompts: editedPrompts // NEU: Bearbeitete Prompts übergeben
        })
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Test fehlgeschlagen");
      }

      // SSE-Stream verarbeiten
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.startsWith("event: ")) {
            const eventType = line.slice(7).trim();
            continue;
          }
          if (line.startsWith("data: ")) {
            const dataStr = line.slice(6);
            try {
              const data = JSON.parse(dataStr);

              // Token-Event: Live-Antwort aktualisieren
              if (data.token !== undefined) {
                setStreamingAnswer(prev => prev + data.token);
              }

              // Done-Event: Finale Ergebnisse setzen
              if (data.ok !== undefined && data.answer !== undefined) {
                setTestResult(data);
              }

              // Error-Event
              if (data.error !== undefined && data.ok === false) {
                setTestResult(data);
              }
            } catch {
              // Ignoriere ungültiges JSON
            }
          }
        }
      }
    } catch (ex) {
      const msg = ex.message || "";
      if (ex instanceof TypeError || ex.name === "TypeError" ||
          msg.toLowerCase().includes("network") || msg.includes("nicht erreichbar")) {
        setTestResult({ error: CHATBOT_SERVER_ERROR_MESSAGE });
      } else {
        setTestResult({ error: msg || "Test fehlgeschlagen" });
      }
    } finally {
      setTestRunning(false);
    }
  }

  function updateTaskDraft(taskType, field, value) {
    setTaskDrafts((prev) => ({
      ...prev,
      [taskType]: {
        ...prev[taskType],
        [field]: value
      }
    }));
  }

  function updateRagDraft(taskType, ragField, value) {
    setTaskDrafts((prev) => ({
      ...prev,
      [taskType]: {
        ...prev[taskType],
        rag: {
          ...(prev[taskType]?.rag || DEFAULT_RAG_CONFIG),
          [ragField]: value
        }
      }
    }));
  }

  function resetRagToDefaults(taskType) {
    const defaults = ragDefaults[taskType]?.rag || DEFAULT_RAG_CONFIG;
    setTaskDrafts((prev) => ({
      ...prev,
      [taskType]: {
        ...prev[taskType],
        rag: { ...defaults }
      }
    }));
  }

  function hasChanges(taskType) {
    const original = tasks[taskType];
    const draft = taskDrafts[taskType];
    if (!original || !draft) return false;
    return JSON.stringify(original) !== JSON.stringify(draft);
  }

  if (loading) {
    return <div className="p-4 text-gray-500">Lade Konfiguration…</div>;
  }

  const taskList = [
    { key: "start", label: "Start", description: "Erstes Szenario" },
    { key: "operations", label: "Operations", description: "Laufende Simulation" },
    { key: "chat", label: "Chat", description: "QA-Chat" },
    { key: "situation-question", label: "Situation-Question", description: "Fragen zur Lage" },
    { key: "analysis", label: "Analysis", description: "KI-Situationsanalyse" },
    { key: "summarization", label: "Summarization", description: "Kontext-Zusammenfassung" },
    { key: "scan", label: "Scan", description: "Handschrift auf Meldezetteln – Vision-Modell" },
    { key: "default", label: "Default", description: "Fallback" }
  ];

  return (
    <div className="space-y-6">
      {!chatbotReady && <div className="text-sm text-gray-600 bg-gray-50 border rounded p-3">
        Chatbot gestoppt – Konfiguration und Promptvorlagen bleiben bearbeitbar; Modelltests und Monitoring sind nicht verfügbar.
      </div>}
      {/* Status-Meldungen */}
      {err && (
        <div className="text-rose-700 text-sm bg-rose-50 p-3 rounded border border-rose-200">
          {err}
          {retrying && (
            <div className="mt-2 text-amber-700 flex items-center gap-2">
              <span className="animate-spin">⟳</span>
              <span>Versuche automatisch erneut, Verbindung herzustellen...</span>
            </div>
          )}
        </div>
      )}
      {msg && <div className="text-emerald-700 text-sm bg-emerald-50 p-3 rounded border border-emerald-200">{msg}</div>}

      {/* System-Status (GPU + CPU + RAM) */}
      <div className="border rounded p-4 bg-gradient-to-r from-gray-50 to-blue-50">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-medium flex items-center gap-2">
            <span className="text-xl">🖥️</span> System-Status
          </h3>
          <button data-help="llm.gpuRefresh"
            type="button"
            className="text-xs px-2 py-1 border rounded hover:bg-white"
            onClick={loadGpuStatus}
            disabled={gpuLoading}
          >
            {gpuLoading ? "⟳" : "↻"} Aktualisieren
          </button>
        </div>

        <div className="space-y-3">
          {/* GPU-Status */}
          {gpuStatus && gpuStatus.available && gpuStatus.gpus ? (
            <>
              {gpuStatus.gpus.map((gpu, idx) => (
                <div key={idx} className="bg-white rounded p-3 border">
                  <div className="font-medium text-sm mb-2">{gpu.name}</div>
                  <div className="grid grid-cols-3 gap-3 text-xs">
                    <div>
                      <div className="text-gray-500">GPU-Auslastung</div>
                      <div className="text-lg font-bold" style={{ color: gpu.utilizationPercent > 80 ? "#dc2626" : "#10b981" }}>
                        {gpu.utilizationPercent ?? "–"}%
                      </div>
                    </div>
                    <div>
                      <div className="text-gray-500">Temperatur</div>
                      <div className="text-lg font-bold" style={{ color: gpu.temperatureCelsius > 75 ? "#dc2626" : "#10b981" }}>
                        {gpu.temperatureCelsius ?? "–"}°C
                      </div>
                    </div>
                    <div>
                      <div className="text-gray-500">VRAM</div>
                      <div className="text-lg font-bold">
                        {gpu.memoryUsedMb && gpu.memoryTotalMb
                          ? `${(gpu.memoryUsedMb / 1024).toFixed(1)} / ${(gpu.memoryTotalMb / 1024).toFixed(1)} GB`
                          : "–"}
                      </div>
                      {gpu.memoryUsedMb && gpu.memoryTotalMb && (
                        <div className="mt-1 w-full bg-gray-200 rounded-full h-2">
                          <div
                            className="h-2 rounded-full"
                            style={{
                              width: `${(gpu.memoryUsedMb / gpu.memoryTotalMb) * 100}%`,
                              backgroundColor: (gpu.memoryUsedMb / gpu.memoryTotalMb) > 0.9 ? "#dc2626" : "#10b981"
                            }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {gpuStatus.warning && (
                <div className="text-amber-700 text-xs bg-amber-50 p-2 rounded">⚠️ {gpuStatus.warning}</div>
              )}
            </>
          ) : (
            <div className="text-sm text-gray-500 bg-white rounded p-3 border">
              GPU: {gpuStatus?.error || "Nicht verfügbar"}
            </div>
          )}

          {/* CPU + RAM Status */}
          {systemStatus && systemStatus.available ? (
            <div className="bg-white rounded p-3 border">
              <div className="font-medium text-sm mb-2">System ({systemStatus.hostname})</div>
              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <div className="text-gray-500">CPU-Auslastung</div>
                  <div className="text-lg font-bold" style={{ color: systemStatus.cpu.usagePercent > 80 ? "#dc2626" : "#3b82f6" }}>
                    {systemStatus.cpu.usagePercent ?? "–"}%
                  </div>
                  <div className="text-xs text-gray-400 mt-1">
                    {systemStatus.cpu.count} Kerne
                  </div>
                </div>
                <div>
                  <div className="text-gray-500">Load Avg (1/5/15)</div>
                  <div className="text-sm font-medium mt-1">
                    {systemStatus.cpu.loadAverage?.oneMin ?? "–"} / {systemStatus.cpu.loadAverage?.fiveMin ?? "–"} / {systemStatus.cpu.loadAverage?.fifteenMin ?? "–"}
                  </div>
                </div>
                <div>
                  <div className="text-gray-500">Arbeitsspeicher</div>
                  <div className="text-lg font-bold">
                    {systemStatus.memory.usedMb && systemStatus.memory.totalMb
                      ? `${(systemStatus.memory.usedMb / 1024).toFixed(1)} / ${(systemStatus.memory.totalMb / 1024).toFixed(1)} GB`
                      : "–"}
                  </div>
                  {systemStatus.memory.usedMb && systemStatus.memory.totalMb && (
                    <div className="mt-1 w-full bg-gray-200 rounded-full h-2">
                      <div
                        className="h-2 rounded-full"
                        style={{
                          width: `${systemStatus.memory.usagePercent}%`,
                          backgroundColor: systemStatus.memory.usagePercent > 90 ? "#dc2626" : "#3b82f6"
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-sm text-gray-500 bg-white rounded p-3 border">
              System: {systemStatus?.error || "Nicht verfügbar"}
            </div>
          )}

          {/* Liniendiagramme für GPU-Metriken über Zeit */}
          {gpuStatus?.available && gpuHistory.length > 0 && (
            <div className="space-y-3 mt-4">
              <div className="text-sm font-medium text-gray-700 mb-2 flex justify-between items-center">
                <span>
                  Verlauf (
                  {(() => {
                    const seconds = Math.floor((gpuHistory[gpuHistory.length - 1]?.timestamp || 0) / 1000);
                    if (seconds >= 3600) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
                    if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
                    return `${seconds}s`;
                  })()}
                  )
                </span>
                <div className="flex gap-2 items-center flex-wrap">
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-gray-600">Intervall:</span>
                    <select data-help="llm.gpuInterval"
                      className="text-xs px-2 py-1 border rounded bg-white text-gray-700"
                      value={updateInterval}
                      onChange={(e) => {
                        const newInterval = Number(e.target.value);
                        setUpdateInterval(newInterval);
                        // Historie zurücksetzen bei Intervall-Änderung
                        setGpuHistory([]);
                        historyStartTimeRef.current = null;
                      }}
                    >
                      <option value={2000}>2s</option>
                      <option value={5000}>5s</option>
                      <option value={10000}>10s</option>
                      <option value={30000}>30s</option>
                      <option value={60000}>60s</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-gray-600">Zeitraum:</span>
                    <select data-help="llm.gpuRange"
                      className="text-xs px-2 py-1 border rounded bg-white text-gray-700"
                      value={historyTimeRange}
                      onChange={(e) => {
                        const newRange = Number(e.target.value);
                        setHistoryTimeRange(newRange);
                        // Schneide Historie auf neue Länge zu
                        const intervalSeconds = updateInterval / 1000;
                        const maxPoints = Math.ceil(newRange / intervalSeconds);
                        setGpuHistory((prev) => prev.slice(-maxPoints));
                      }}
                    >
                      <option value={300}>5 Min</option>
                      <option value={900}>15 Min</option>
                      <option value={1800}>30 Min</option>
                      <option value={3600}>1 Std</option>
                      <option value={7200}>2 Std</option>
                      <option value={14400}>4 Std</option>
                      <option value={28800}>8 Std</option>
                    </select>
                  </div>
                  <button data-help="llm.gpuClear"
                    type="button"
                    className="text-xs px-2 py-1 border rounded hover:bg-white text-gray-600"
                    onClick={() => {
                      setGpuHistory([]);
                      historyStartTimeRef.current = null;
                    }}
                  >
                    Löschen
                  </button>
                </div>
              </div>

              {/* Statistik-Übersicht für GPU-Metriken */}
              {(() => {
                const gpuValues = gpuHistory.map(d => d.utilizationPercent).filter(v => v !== null && v !== undefined);
                const vramValues = gpuHistory.map(d => d.memoryUsedMb).filter(v => v !== null && v !== undefined);
                const tempValues = gpuHistory.map(d => d.temperatureCelsius).filter(v => v !== null && v !== undefined);

                return (
                  <div className="grid grid-cols-3 gap-3 mb-3">
                    {/* GPU-Auslastung Stats */}
                    {gpuValues.length > 0 && (
                      <div className="bg-emerald-50 rounded p-3 border border-emerald-200">
                        <div className="text-xs text-emerald-700 font-medium mb-2">GPU-Auslastung</div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-gray-600">Min</div>
                            <div className="text-lg font-bold text-emerald-700">{Math.round(Math.min(...gpuValues))}%</div>
                          </div>
                          <div>
                            <div className="text-gray-600">Max</div>
                            <div className="text-lg font-bold text-emerald-700">{Math.round(Math.max(...gpuValues))}%</div>
                          </div>
                        </div>
                        <div className="text-xs text-gray-600 mt-2">
                          Ø {Math.round(gpuValues.reduce((a, b) => a + b, 0) / gpuValues.length)}%
                        </div>
                      </div>
                    )}

                    {/* VRAM Stats */}
                    {vramValues.length > 0 && (
                      <div className="bg-purple-50 rounded p-3 border border-purple-200">
                        <div className="text-xs text-purple-700 font-medium mb-2">VRAM-Nutzung</div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-gray-600">Min</div>
                            <div className="text-lg font-bold text-purple-700">
                              {(Math.min(...vramValues) / 1024).toFixed(1)} GB
                            </div>
                          </div>
                          <div>
                            <div className="text-gray-600">Max</div>
                            <div className="text-lg font-bold text-purple-700">
                              {(Math.max(...vramValues) / 1024).toFixed(1)} GB
                            </div>
                          </div>
                        </div>
                        <div className="text-xs text-gray-600 mt-2">
                          Ø {(vramValues.reduce((a, b) => a + b, 0) / vramValues.length / 1024).toFixed(1)} GB
                        </div>
                      </div>
                    )}

                    {/* Temperatur Stats */}
                    {tempValues.length > 0 && (
                      <div className="bg-amber-50 rounded p-3 border border-amber-200">
                        <div className="text-xs text-amber-700 font-medium mb-2">GPU-Temperatur</div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-gray-600">Min</div>
                            <div className="text-lg font-bold text-amber-700">{Math.round(Math.min(...tempValues))}°C</div>
                          </div>
                          <div>
                            <div className="text-gray-600">Max</div>
                            <div className="text-lg font-bold text-amber-700">{Math.round(Math.max(...tempValues))}°C</div>
                          </div>
                        </div>
                        <div className="text-xs text-gray-600 mt-2">
                          Ø {Math.round(tempValues.reduce((a, b) => a + b, 0) / tempValues.length)}°C
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* GPU-Auslastung */}
              <MetricsGraph
                data={gpuHistory}
                dataKey="utilizationPercent"
                label="GPU-Auslastung"
                unit="%"
                color="#10B981"
                minY={0}
                maxY={100}
                height={120}
              />

              {/* VRAM-Nutzung (MiB) */}
              <MetricsGraph
                data={gpuHistory}
                dataKey="memoryUsedMb"
                label="VRAM-Nutzung"
                unit=" MiB"
                color="#8B5CF6"
                minY={0}
                maxY={gpuStatus.gpus?.[0]?.memoryTotalMb || 8192}
                height={120}
              />

              {/* GPU-Temperatur */}
              <MetricsGraph
                data={gpuHistory}
                dataKey="temperatureCelsius"
                label="GPU-Temperatur"
                unit="°C"
                color="#F59E0B"
                minY={0}
                maxY={100}
                height={120}
              />
            </div>
          )}
        </div>
      </div>

      {/* Globales Modell-Override */}
      <div className="border rounded p-4 bg-gray-50">
        <h3 className="font-medium mb-3">Globales Modell-Override</h3>
        <div className="text-xs text-gray-600 mb-3">
          Optional: Überschreibt alle task-spezifischen Modelle. Leer lassen für task-spezifische Konfiguration.
        </div>
        <div className="flex items-center gap-3">
          <input data-help="llm.globalModel"
            type="text"
            className="border rounded px-3 py-2 flex-1 font-mono text-sm"
            value={globalModelOverride || ""}
            onChange={(e) => setGlobalModelOverride(e.target.value || null)}
            placeholder="z.B. einfo-balanced (leer = deaktiviert)"
            disabled={saving === "global"}
          />
        </div>
        {globalModelOverride && (
          <div className="mt-2 text-sm text-amber-700">
            ⚠️ Aktiv: Alle Tasks verwenden <b>{globalModelOverride}</b>
          </div>
        )}
      </div>

      {/* Ollama-Server */}
      <div className="border rounded p-4">
        <h3 className="font-medium mb-1">Ollama-Server</h3>
        <div className="text-xs text-gray-600 mb-3">
          Legt fest, auf welchen Rechnern Ollama läuft. „Lokal“ ist der Ollama dieses Servers. Weitere Server (z. B. ein
          zweiter KI-Rechner im Stabsnetz) hier anlegen und unten je Aufgabe bzw. für Embeddings auswählen. Auf dem
          gewählten Server müssen die Modelle der Aufgabe installiert sein.
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-12 gap-2 items-center text-sm">
            <div className="col-span-4 font-medium">Lokal</div>
            <div className="col-span-5 text-xs text-gray-600">Ollama dieses Servers (LLM_BASE_URL, Standard 127.0.0.1:11434)</div>
            <div className="col-span-3 flex gap-2 justify-end">
              <button data-help="llm.serverTest"
                type="button"
                className="px-3 py-1 border rounded text-xs hover:bg-gray-50 disabled:opacity-50"
                onClick={() => testServer(LOCAL_SERVER_ID)}
                disabled={serverStatus[LOCAL_SERVER_ID]?.state === "testing"}
              >
                Verbindung testen
              </button>
            </div>
            {serverStatus[LOCAL_SERVER_ID] && (
              <div className={`col-span-12 text-xs ${serverStatus[LOCAL_SERVER_ID].state === "error" ? "text-rose-700" : serverStatus[LOCAL_SERVER_ID].state === "ok" ? "text-emerald-700" : "text-gray-600"}`}>
                {serverStatus[LOCAL_SERVER_ID].text}
              </div>
            )}
          </div>
          {serverDraft.servers.map((srv, index) => {
            const saved = isServerSaved(srv);
            const status = serverStatus[srv.id];
            return (
              <div key={srv.id} className="grid grid-cols-12 gap-2 items-center text-sm border-t pt-2">
                <input data-help="llm.serverLabel"
                  type="text"
                  className="col-span-4 border rounded px-2 py-1"
                  value={srv.label}
                  maxLength={80}
                  onChange={(e) => updateServerEntry(index, "label", e.target.value)}
                  placeholder="Bezeichnung, z. B. KI-Rechner 2"
                />
                <input data-help="llm.serverUrl"
                  type="text"
                  className="col-span-5 border rounded px-2 py-1 font-mono text-xs"
                  value={srv.baseUrl}
                  maxLength={300}
                  onChange={(e) => updateServerEntry(index, "baseUrl", e.target.value)}
                  placeholder="http://192.168.x.x:11434"
                />
                <div className="col-span-3 flex gap-2 justify-end">
                  <button data-help="llm.serverTest"
                    type="button"
                    className="px-3 py-1 border rounded text-xs hover:bg-gray-50 disabled:opacity-50"
                    onClick={() => testServer(srv.id)}
                    disabled={!saved || status?.state === "testing"}
                    title={saved ? undefined : "Zuerst speichern"}
                  >
                    Verbindung testen
                  </button>
                  <button data-help="llm.serverRemove"
                    type="button"
                    className="px-3 py-1 border rounded text-xs text-rose-700 hover:bg-rose-50"
                    onClick={() => removeServer(index)}
                  >
                    Entfernen
                  </button>
                </div>
                {!saved && <div className="col-span-12 text-xs text-amber-700">Ungespeichert – unten „Speichern“, danach ist „Verbindung testen“ möglich.</div>}
                {saved && status && (
                  <div className={`col-span-12 text-xs ${status.state === "error" ? "text-rose-700" : status.state === "ok" ? "text-emerald-700" : "text-gray-600"}`}>
                    {status.text}
                  </div>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-3 border-t pt-3">
            <button data-help="llm.serverAdd"
              type="button"
              className="px-3 py-1 border rounded text-sm hover:bg-gray-50 disabled:opacity-50"
              onClick={addServer}
              disabled={serverDraft.servers.length >= 20}
            >
              + Server hinzufügen
            </button>
            <label className="text-sm flex items-center gap-2 ml-auto">
              Embeddings (RAG) auf
              <select data-help="llm.embeddingServer"
                className="border rounded px-2 py-1"
                value={serverDraft.embeddingServer}
                onChange={(e) => setServerDraft((prev) => ({ ...prev, embeddingServer: e.target.value }))}
              >
                {serverOptions.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
              </select>
            </label>
            <label className="text-sm flex items-center gap-2">
              Embedding-Modell
              <select data-help="llm.embeddingModel"
                className="border rounded px-2 py-1"
                value={serverDraft.embeddingModel || ""}
                onChange={(e) => setServerDraft((prev) => ({ ...prev, embeddingModel: e.target.value || null }))}
              >
                <option value="">Vorgabe{embeddingDefault ? ` (${embeddingDefault})` : ""}</option>
                {serverDraft.embeddingModel && !embeddingModels.names.includes(serverDraft.embeddingModel) && (
                  <option value={serverDraft.embeddingModel}>{serverDraft.embeddingModel}</option>
                )}
                {embeddingModels.names.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          </div>
          {embeddingModels.error && (
            <div className="text-xs text-rose-700">Embedding-Modelle nicht abrufbar: {embeddingModels.error}</div>
          )}
          {serverDraft.embeddingModel !== savedServers.embeddingModel && (
            <div className="text-xs text-amber-700">
              Nach dem Speichern unter „Knowledge-Basis (RAG)“ auf „Ingest starten“ klicken. Das neue Modell gilt erst mit neu aufgebautem Index.
            </div>
          )}
        </div>
      </div>

      {/* Task-Konfigurationen */}
      <div className="border rounded p-4">
        <h3 className="font-medium mb-3">Task-Konfigurationen</h3>
        <div className="text-xs text-gray-600 mb-4">
          Jeder Task kann individuelle Parameter haben. Nur aktiv wenn globales Override leer ist.
        </div>

        <div className="space-y-6">
          {taskList.map((task) => {
            const draft = taskDrafts[task.key] || {};
            const geoDraft = draft.geo || DEFAULT_GEO_CONFIG;
            const changed = hasChanges(task.key);

            return (
              <details key={task.key} className="border rounded bg-white" open={task.key === "chat"}>
                <summary data-help="llm.task" className="cursor-pointer p-3 font-medium hover:bg-gray-50 flex items-center justify-between">
                  <span>
                    {task.label} <span className="text-xs text-gray-500">({task.description})</span>
                  </span>
                  <span className="flex items-center gap-2">
                    {(serverDraft.taskServers[task.key] || LOCAL_SERVER_ID) !== LOCAL_SERVER_ID && (
                      <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded">
                        {serverOptions.find((opt) => opt.id === serverDraft.taskServers[task.key])?.label || serverDraft.taskServers[task.key]}
                      </span>
                    )}
                    {(changed || (serverDraft.taskServers[task.key] || LOCAL_SERVER_ID) !== (savedServers.taskServers[task.key] || LOCAL_SERVER_ID)) &&
                      <span className="text-xs bg-amber-100 text-amber-700 px-2 py-1 rounded">Ungespeichert</span>}
                  </span>
                </summary>

                <div className="p-4 border-t space-y-3">
                  {/* Ollama-Server der Aufgabe */}
                  <div>
                    <label className="block text-sm font-medium mb-1">Ollama-Server</label>
                    <select data-help="llm.server"
                      className="w-full border rounded px-3 py-2 text-sm"
                      value={serverDraft.taskServers[task.key] || LOCAL_SERVER_ID}
                      onChange={(e) => updateTaskServer(task.key, e.target.value)}
                    >
                      {serverOptions.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
                    </select>
                  </div>

                  {/* Modell */}
                  <div>
                    <label className="block text-sm font-medium mb-1">Modell</label>
                    <input data-help="llm.model"
                      type="text"
                      className="w-full border rounded px-3 py-2 font-mono text-sm"
                      value={draft.model || ""}
                      onChange={(e) => updateTaskDraft(task.key, "model", e.target.value)}
                      placeholder="z.B. einfo-balanced"
                    />
                  </div>

                  {/* Parameter-Grid */}
                  <div className="grid grid-cols-2 gap-3">
                    {/* Temperature */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Temperature</label>
                      <input data-help="llm.temperature"
                        type="number"
                        step="0.01"
                        min="0"
                        max="2"
                        className="w-full border rounded px-3 py-2"
                        value={draft.temperature ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "temperature", Number(e.target.value))}
                      />
                      <div className="text-xs text-gray-500 mt-1">0.0 = deterministisch, 1.0 = kreativ</div>
                    </div>

                    {/* Max Tokens */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Max Tokens</label>
                      <input data-help="llm.maxTokens"
                        type="number"
                        step="100"
                        min="100"
                        max="8000"
                        className="w-full border rounded px-3 py-2"
                        value={draft.maxTokens ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "maxTokens", Number(e.target.value))}
                      />
                    </div>

                    {/* Timeout */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Timeout (ms)</label>
                      <input data-help="llm.timeout"
                        type="number"
                        step="1000"
                        min="10000"
                        max="600000"
                        className="w-full border rounded px-3 py-2"
                        value={draft.timeout ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "timeout", Number(e.target.value))}
                      />
                      <div className="text-xs text-gray-500 mt-1">{((draft.timeout || 0) / 1000).toFixed(0)}s</div>
                    </div>

                    {/* Num GPU */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Num GPU (Layers)</label>
                      <input data-help="llm.numGpu"
                        type="number"
                        min="0"
                        max="99"
                        className="w-full border rounded px-3 py-2"
                        placeholder="auto"
                        value={draft.numGpu ?? ""}
                        onChange={(e) => updateTaskDraft(
                          task.key,
                          "numGpu",
                          e.target.value === "" ? null : Number(e.target.value)
                        )}
                      />
                      <div className="text-xs text-gray-500 mt-1">leer = automatisch (empfohlen für große Modelle), 0 = nur CPU, 20+ = GPU</div>
                    </div>

                    {/* Num Ctx */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Context Size</label>
                      <input data-help="llm.numCtx"
                        type="number"
                        step="512"
                        min="512"
                        max="32768"
                        className="w-full border rounded px-3 py-2"
                        value={draft.numCtx ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "numCtx", Number(e.target.value))}
                      />
                    </div>

                    {/* Top P */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Top P</label>
                      <input data-help="llm.topP"
                        type="number"
                        step="0.01"
                        min="0"
                        max="1"
                        className="w-full border rounded px-3 py-2"
                        value={draft.topP ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "topP", Number(e.target.value))}
                      />
                    </div>

                    {/* Top K */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Top K</label>
                      <input data-help="llm.topK"
                        type="number"
                        min="1"
                        max="100"
                        className="w-full border rounded px-3 py-2"
                        value={draft.topK ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "topK", Number(e.target.value))}
                      />
                    </div>

                    {/* Repeat Penalty */}
                    <div>
                      <label className="block text-sm font-medium mb-1">Repeat Penalty</label>
                      <input data-help="llm.repeatPenalty"
                        type="number"
                        step="0.01"
                        min="1"
                        max="2"
                        className="w-full border rounded px-3 py-2"
                        value={draft.repeatPenalty ?? 0}
                        onChange={(e) => updateTaskDraft(task.key, "repeatPenalty", Number(e.target.value))}
                      />
                    </div>
                  </div>

                  {/* Denkmodus */}
                  <div className="pt-3 border-t space-y-1">
                    <label className="flex items-center gap-2 text-sm">
                      <input data-help="llm.think"
                        type="checkbox"
                        className="h-4 w-4"
                        checked={draft.think ?? false}
                        onChange={(e) => updateTaskDraft(task.key, "think", e.target.checked)}
                      />
                      <span>Denkmodus (Modell überlegt vor der Antwort)</span>
                    </label>
                    {draft.think && (
                      <div className="text-xs text-amber-700">
                        Der Denktext zählt zu Max Tokens und verlängert die Antwortzeit: Max Tokens und Timeout erhöhen.
                        Für Start, Operations, Analysis und Scan nicht empfohlen.
                      </div>
                    )}
                  </div>

                  {/* Geo/BBOX Filter */}
                  <div className="pt-3 border-t space-y-3">
                    <div className="font-medium text-sm">Geo / BBOX Filter</div>
                    <label className="flex items-center gap-2 text-sm">
                      <input data-help="llm.bboxEnabled"
                        type="checkbox"
                        className="h-4 w-4"
                        checked={geoDraft.bboxFilterEnabled ?? false}
                        onChange={(e) => updateTaskDraft(task.key, "geo", {
                          ...geoDraft,
                          bboxFilterEnabled: e.target.checked
                        })}
                      />
                      <span>BBOX-Filter aktiv (Adressen/Geo)</span>
                    </label>

                    {geoDraft.bboxFilterEnabled && (
                      <>
                        <div>
                          <label className="block text-sm font-medium mb-1">BBOX-Filter-Modus</label>
                          <select data-help="llm.bboxMode"
                            className="w-full border rounded px-3 py-2"
                            value={geoDraft.bboxFilterMode || "request_only"}
                            onChange={(e) => updateTaskDraft(task.key, "geo", {
                              ...geoDraft,
                              bboxFilterMode: e.target.value
                            })}
                          >
                            <option value="request_only">Nur wenn BBOX im Request gesetzt</option>
                            <option value="auto_municipality">Automatisch über Gemeinde (municipality_index)</option>
                            <option value="both">Request-BBOX bevorzugen, sonst Gemeinde</option>
                          </select>
                        </div>

                        <div>
                          <div className="text-sm font-medium mb-1">Dokumenttypen</div>
                          <div className="flex flex-wrap gap-3 text-sm">
                            {[
                              { key: "address", label: "Adresse" },
                              { key: "poi", label: "POI" },
                              { key: "building", label: "Gebäude" }
                            ].map((option) => {
                              const isChecked = geoDraft.bboxFilterDocTypes?.includes(option.key);
                              return (
                                <label key={option.key} className="flex items-center gap-2">
                                  <input data-help="llm.bboxDocType"
                                    type="checkbox"
                                    className="h-4 w-4"
                                    checked={isChecked}
                                    onChange={(e) => {
                                      const current = new Set(geoDraft.bboxFilterDocTypes || []);
                                      if (e.target.checked) {
                                        current.add(option.key);
                                      } else {
                                        current.delete(option.key);
                                      }
                                      updateTaskDraft(task.key, "geo", {
                                        ...geoDraft,
                                        bboxFilterDocTypes: Array.from(current)
                                      });
                                    }}
                                  />
                                  <span>{option.label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="text-xs text-gray-500">
                          Serverseitig: Treffer ohne Koordinaten werden für die ausgewählten Typen nicht berücksichtigt, wenn BBOX aktiv ist.
                        </div>
                      </>
                    )}
                  </div>

                  {/* RAG / Context Limits */}
                  <div className="pt-3 border-t space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="font-medium text-sm">RAG / Context Limits</div>
                      <button data-help="llm.ragDefaults"
                        type="button"
                        className="text-xs px-2 py-1 border rounded hover:bg-gray-50 text-gray-600"
                        onClick={() => resetRagToDefaults(task.key)}
                        title="RAG-Einstellungen auf Defaults zurücksetzen"
                      >
                        Auf Defaults zurücksetzen
                      </button>
                    </div>
                    <div className="text-xs text-gray-500 mb-2">
                      Chars &asymp; grob Tokens*3&ndash;4 (je nach Sprache/Format). totalMaxChars ist ein Sicherheitsdeckel.
                    </div>

                    <label className="flex items-center gap-2 text-sm">
                      <input data-help="llm.ragEnabled"
                        type="checkbox"
                        className="h-4 w-4"
                        checked={draft.rag?.enabled ?? true}
                        onChange={(e) => updateRagDraft(task.key, "enabled", e.target.checked)}
                      />
                      <span>RAG aktiviert</span>
                    </label>

                    {(draft.rag?.enabled !== false) && (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium mb-1">Knowledge TopK</label>
                          <input data-help="llm.ragKnowledgeTopK"
                            type="number"
                            min="0"
                            max="100"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.knowledgeTopK ?? 8}
                            onChange={(e) => updateRagDraft(task.key, "knowledgeTopK", Number(e.target.value))}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1">Knowledge MaxChars</label>
                          <input data-help="llm.ragKnowledgeMaxChars"
                            type="number"
                            min="0"
                            max="50000"
                            step="500"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.knowledgeMaxChars ?? 6000}
                            onChange={(e) => updateRagDraft(task.key, "knowledgeMaxChars", Number(e.target.value))}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1">Knowledge Score Threshold</label>
                          <input data-help="llm.ragScore"
                            type="number"
                            min="0"
                            max="1"
                            step="0.01"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.knowledgeScoreThreshold ?? 0.2}
                            onChange={(e) => updateRagDraft(task.key, "knowledgeScoreThreshold", Number(e.target.value))}
                          />
                          <div className="text-xs text-gray-500 mt-1">0 = alles, 1 = nur perfekte Treffer</div>
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1">Session TopK</label>
                          <input data-help="llm.ragSessionTopK"
                            type="number"
                            min="0"
                            max="100"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.sessionTopK ?? 6}
                            onChange={(e) => updateRagDraft(task.key, "sessionTopK", Number(e.target.value))}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1">Session MaxChars</label>
                          <input data-help="llm.ragSessionMaxChars"
                            type="number"
                            min="0"
                            max="50000"
                            step="500"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.sessionMaxChars ?? 3000}
                            onChange={(e) => updateRagDraft(task.key, "sessionMaxChars", Number(e.target.value))}
                          />
                        </div>
                        <div>
                          <label className="block text-sm font-medium mb-1">Disaster Summary MaxLength</label>
                          <input data-help="llm.ragDisasterMax"
                            type="number"
                            min="0"
                            max="50000"
                            step="500"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.disasterSummaryMaxLength ?? 2000}
                            onChange={(e) => updateRagDraft(task.key, "disasterSummaryMaxLength", Number(e.target.value))}
                          />
                        </div>
                        <div className="col-span-2">
                          <label className="block text-sm font-medium mb-1">Total MaxChars (Sicherheitsdeckel)</label>
                          <input data-help="llm.ragTotalMax"
                            type="number"
                            min="0"
                            max="50000"
                            step="1000"
                            className="w-full border rounded px-3 py-2"
                            value={draft.rag?.totalMaxChars ?? 10000}
                            onChange={(e) => updateRagDraft(task.key, "totalMaxChars", Number(e.target.value))}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Aktionen */}
                  <div className="flex gap-2 pt-2">
                    {changed && <span className="self-center text-xs text-amber-800">geändert – unten „Speichern“</span>}
                    <button data-help="llm.testDraft"
                      type="button"
                      className="ml-auto px-4 py-2 border rounded hover:bg-gray-50 text-blue-600"
                      onClick={() => { setTestTaskType(task.key); setEditedPrompts(null); setTestingModel(draft.model); }}
                      disabled={!chatbotReady}
                    >
                      Modell testen
                    </button>
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      </div>

      {/* Verfügbare Ollama-Modelle */}
      <div className="border rounded p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h3 className="font-medium">Verfügbare Ollama-Modelle</h3>
          <label className="text-sm flex items-center gap-2">
            Server
            <select data-help="llm.modelsServer"
              className="border rounded px-2 py-1"
              value={modelsServer}
              onChange={(e) => { selectModelsServer(e.target.value); loadOllamaModels(e.target.value); }}
            >
              {[{ id: LOCAL_SERVER_ID, label: "Lokal (dieser Server)" }, ...savedServers.servers.map(srv => ({ id: srv.id, label: srv.label || srv.baseUrl || srv.id }))]
                .map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
            </select>
          </label>
        </div>
        {ollamaModels.length === 0 ? (
          <div className="text-sm text-gray-500">{modelsError ? `Ollama nicht erreichbar: ${modelsError}` : "Keine Modelle gefunden oder Ollama nicht erreichbar"}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-3 py-2 text-left">Name</th>
                  <th className="px-3 py-2 text-left">Größe</th>
                  <th className="px-3 py-2 text-left">Geändert</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {ollamaModels.map((model) => (
                  <tr key={model.name} className="border-t hover:bg-gray-50">
                    <td className="px-3 py-2 font-mono text-xs">{model.name}</td>
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {model.size ? `${(model.size / 1024 / 1024 / 1024).toFixed(2)} GB` : "–"}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {model.modified_at ? new Date(model.modified_at).toLocaleString("de-AT", { hour12: false }) : "–"}
                    </td>
                    <td className="px-3 py-2">
                      <button data-help="llm.testInstalled"
                        type="button"
                        className="text-blue-600 hover:text-blue-800 text-xs"
                        onClick={() => {
                          // Test läuft als Aufgabe – eine Aufgabe wählen, die den angezeigten Server verwendet
                          const onServer = Object.entries(savedServers.taskServers).find(([, srv]) => srv === modelsServer)?.[0];
                          if (onServer && (savedServers.taskServers[testTaskType] || LOCAL_SERVER_ID) !== modelsServer) {
                            setTestTaskType(onServer);
                            setEditedPrompts(null);
                          }
                          setTestingModel(model.name);
                        }}
                      >
                        Testen
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Test-Dialog */}
      {testingModel && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-lg">Modell testen: {testingModel}</h3>
                <button data-help="llm.testClose"
                  type="button"
                  className="text-gray-500 hover:text-gray-700"
                  onClick={() => {
                    setTestingModel(null);
                    setTestResult(null);
                    setStreamingAnswer("");
                    setEditedPrompts(null);
                    setShowPromptEditor(false);
                  }}
                >
                  ✕
                </button>
              </div>

              {/* Task-Typ Auswahl */}
              <div>
                <label className="block text-sm font-medium mb-2">Task-Typ</label>
                <select data-help="llm.testTaskType"
                  className="w-full border rounded px-3 py-2"
                  value={testTaskType}
                  onChange={(e) => {
                    setTestTaskType(e.target.value);
                    setEditedPrompts(null); // Reset beim Wechsel
                    setShowPromptEditor(false);
                  }}
                  disabled={testRunning}
                >
                  <option value="chat">Chat (QA)</option>
                  <option value="situation-question">Situation-Question (Fragen zur Lage)</option>
                  <option value="analysis">Analysis (KI-Situationsanalyse)</option>
                  <option value="summarization">Summarization (Kontext-Zusammenfassung)</option>
                  <option value="operations">Operations (Simulation)</option>
                  <option value="start">Start (Szenario-Start)</option>
                  <option value="default">Default</option>
                </select>
                <div className="text-xs text-gray-500 mt-1">
                  Der Task-Typ bestimmt welche Prompts und Parameter verwendet werden
                </div>
                {testTaskType === "analysis" && (
                  <div className="text-xs text-amber-600 mt-2 bg-amber-50 p-2 rounded">
                    Hinweis: Bei aktivierter "LLM-Zusammenfassung" wird vor der Analysis zuerst ein Summarization-Aufruf gemacht.
                    Wählen Sie "Summarization" um diesen ersten Aufruf separat zu testen.
                  </div>
                )}
                {testTaskType === "situation-question" && (
                  <div className="text-xs text-blue-600 mt-2 bg-blue-50 p-2 rounded">
                    Hinweis: Im Live-Betrieb verwendet die Fragebeantwortung den Cache der letzten timergesteuerten Analyse (kein zusätzlicher LLM-Aufruf).
                    Im Test hier wird ein neuer Summarization-Aufruf gemacht, um aktuelle Daten zu verwenden.
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Testfrage</label>
                <input data-help="llm.testQuestion"
                  type="text"
                  className="w-full border rounded px-3 py-2"
                  value={testQuestion}
                  onChange={(e) => setTestQuestion(e.target.value)}
                  disabled={testRunning}
                />
              </div>

              {/* Prompt-Editor Toggle */}
              <div className="flex gap-2">
                <button data-help="llm.testRun"
                  type="button"
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:bg-gray-400"
                  onClick={() => testModel(testingModel)}
                  disabled={!chatbotReady || testRunning || !testQuestion.trim()}
                >
                  {testRunning ? "Teste..." : "Test starten"}
                </button>
                <button data-help="llm.testPrompts"
                  type="button"
                  className="px-4 py-2 border rounded hover:bg-gray-50 text-gray-700"
                  onClick={() => {
                    if (!showPromptEditor) {
                      loadPromptsForPreview();
                    }
                    setShowPromptEditor(!showPromptEditor);
                  }}
                  disabled={testRunning || loadingPrompts}
                >
                  {loadingPrompts ? "Lade..." : (showPromptEditor ? "Prompts ausblenden" : "Prompts anzeigen/bearbeiten")}
                </button>
              </div>

              {/* Prompt-Editor */}
              {showPromptEditor && editedPrompts && (
                <div className="border rounded p-4 bg-gray-50 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="font-medium text-sm">Prompts bearbeiten vor dem Senden</h4>
                    <button data-help="llm.testPromptsReset"
                      type="button"
                      className="text-xs px-2 py-1 border rounded hover:bg-white"
                      onClick={() => setEditedPrompts(null)}
                    >
                      Zurücksetzen
                    </button>
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1">
                      System-Prompt
                      <span className="text-gray-400 font-normal ml-2">
                        ({editedPrompts.systemPrompt.length} Zeichen)
                      </span>
                    </label>
                    <textarea data-help="llm.testSystemPrompt"
                      className="w-full border rounded px-3 py-2 font-mono text-xs min-h-[200px] max-h-[400px] overflow-auto resize-y"
                      value={editedPrompts.systemPrompt}
                      onChange={(e) => setEditedPrompts(prev => ({ ...prev, systemPrompt: e.target.value }))}
                      disabled={testRunning}
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1">
                      User-Prompt
                      <span className="text-gray-400 font-normal ml-2">
                        ({editedPrompts.userPrompt.length} Zeichen)
                      </span>
                    </label>
                    <textarea data-help="llm.testUserPrompt"
                      className="w-full border rounded px-3 py-2 font-mono text-xs min-h-[200px] max-h-[400px] overflow-auto resize-y"
                      value={editedPrompts.userPrompt}
                      onChange={(e) => setEditedPrompts(prev => ({ ...prev, userPrompt: e.target.value }))}
                      disabled={testRunning}
                    />
                  </div>

                  <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded">
                    Hinweis: Änderungen an den Prompts gelten nur für diesen Test und werden nicht gespeichert.
                  </div>
                </div>
              )}

              {/* Live-Streaming-Anzeige während des Tests */}
              {testRunning && streamingAnswer && (
                <div className="border rounded p-4 bg-gray-50">
                  <div className="text-xs text-gray-600 mb-1 flex items-center gap-2">
                    <span className="animate-pulse">●</span>
                    Antwort wird generiert...
                  </div>
                  <div className="text-sm whitespace-pre-wrap bg-white p-2 rounded border min-h-[60px]">
                    {streamingAnswer}
                    <span className="animate-pulse text-blue-500">▌</span>
                  </div>
                </div>
              )}

              {testResult && (
                <div className="border rounded p-4 bg-gray-50 space-y-4">
                  {testResult.error ? (
                    <div className="text-red-600">
                      <div className="font-medium">Fehler:</div>
                      <div className="text-sm mt-1">{testResult.error}</div>
                      {testResult.debug && (
                        <details className="mt-2 text-xs text-gray-500">
                          <summary data-help="llm.testDebug" className="cursor-pointer hover:text-gray-700">Debug-Info</summary>
                          <pre className="mt-1 p-2 bg-gray-100 rounded overflow-auto text-gray-700">
                            {JSON.stringify(testResult.debug, null, 2)}
                          </pre>
                        </details>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* Antwort - vollständig ohne Abschneiden */}
                      <div>
                        <div className="text-xs text-gray-600 mb-1 flex justify-between items-center">
                          <span>Antwort:</span>
                          <span className="text-gray-400">
                            {testResult.answer?.length || 0} Zeichen
                          </span>
                        </div>
                        <div className="text-sm whitespace-pre-wrap bg-white p-3 rounded border max-h-[400px] overflow-y-auto">
                          {testResult.answer}
                        </div>
                      </div>

                      {/* Verwendete Modell-Parameter */}
                      {testResult.modelParams && (
                        <div className="bg-indigo-50 rounded p-3 border border-indigo-200">
                          <div className="text-xs text-indigo-700 font-medium mb-2">
                            Verwendete Modell-Parameter
                            {testResult.taskType && (
                              <span className="ml-2 px-2 py-0.5 bg-indigo-200 rounded text-indigo-800">
                                Task: {testResult.taskType}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                            <div>
                              <div className="text-gray-600">Temperature</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.temperature ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Max Tokens</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.maxTokens ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Context Size</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.numCtx ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Num GPU</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.numGpu ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Top P</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.topP ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Top K</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.topK ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Repeat Penalty</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.repeatPenalty ?? "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Timeout</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.timeout
                                  ? `${(testResult.modelParams.timeout / 1000).toFixed(0)}s`
                                  : "–"}
                              </div>
                            </div>
                            <div>
                              <div className="text-gray-600">Denkmodus</div>
                              <div className="font-bold text-indigo-900">
                                {testResult.modelParams.think ? "ein" : "aus"}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Statistik-Übersicht */}
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {/* Dauer */}
                        <div className="bg-blue-50 rounded p-2 text-center">
                          <div className="text-xs text-gray-600">Dauer</div>
                          <div className="text-lg font-bold text-blue-700">
                            {testResult.duration ? `${(testResult.duration / 1000).toFixed(2)}s` : "–"}
                          </div>
                        </div>

                        {/* GPU Max */}
                        {testResult.stats?.gpuUtilization && (
                          <div className="bg-emerald-50 rounded p-2 text-center">
                            <div className="text-xs text-gray-600">GPU Max</div>
                            <div className="text-lg font-bold text-emerald-700">
                              {testResult.stats.gpuUtilization.max ?? "–"}%
                            </div>
                          </div>
                        )}

                        {/* VRAM Peak */}
                        {testResult.stats?.memoryUsedMb && (
                          <div className="bg-purple-50 rounded p-2 text-center">
                            <div className="text-xs text-gray-600">VRAM Peak</div>
                            <div className="text-lg font-bold text-purple-700">
                              {testResult.stats.memoryUsedMb.max
                                ? `${(testResult.stats.memoryUsedMb.max / 1024).toFixed(1)} GB`
                                : "–"}
                            </div>
                          </div>
                        )}

                        {/* CPU Max */}
                        {testResult.stats?.cpuUsage && (
                          <div className="bg-sky-50 rounded p-2 text-center">
                            <div className="text-xs text-gray-600">CPU Max</div>
                            <div className="text-lg font-bold text-sky-700">
                              {testResult.stats.cpuUsage.max ?? "–"}%
                            </div>
                          </div>
                        )}

                        {/* RAM Peak */}
                        {testResult.stats?.ramUsedMb && (
                          <div className="bg-amber-50 rounded p-2 text-center">
                            <div className="text-xs text-gray-600">RAM Peak</div>
                            <div className="text-lg font-bold text-amber-700">
                              {testResult.stats.ramUsedMb.max
                                ? `${(testResult.stats.ramUsedMb.max / 1024).toFixed(1)} GB`
                                : "–"}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Metriken-Graphen */}
                      {testResult.metrics && testResult.metrics.length > 0 && (
                        <div className="space-y-3">
                          <div className="text-sm font-medium text-gray-700">Metriken-Verlauf</div>

                          {/* GPU Utilization Graph */}
                          <MetricsGraph
                            data={testResult.metrics}
                            dataKey="utilizationPercent"
                            label="GPU-Auslastung"
                            unit="%"
                            color="#10B981"
                            minY={0}
                            maxY={100}
                            height={140}
                          />

                          {/* VRAM Usage Graph */}
                          <MetricsGraph
                            data={testResult.metrics}
                            dataKey="memoryUsedMb"
                            label="VRAM-Nutzung"
                            unit=" MiB"
                            color="#8B5CF6"
                            minY={0}
                            maxY={testResult.stats?.memoryTotalMb || 8192}
                            height={140}
                          />

                          {/* CPU Usage Graph */}
                          <MetricsGraph
                            data={testResult.metrics}
                            dataKey="cpuUsagePercent"
                            label="CPU-Auslastung"
                            unit="%"
                            color="#0EA5E9"
                            minY={0}
                            maxY={100}
                            height={140}
                          />

                          {/* RAM Usage Graph */}
                          <MetricsGraph
                            data={testResult.metrics}
                            dataKey="ramUsedMb"
                            label="Arbeitsspeicher"
                            unit=" MiB"
                            color="#F59E0B"
                            minY={0}
                            maxY={testResult.stats?.ramTotalMb || 32768}
                            height={140}
                          />

                          {/* Messpunkte Info */}
                          <div className="text-xs text-gray-500 text-center">
                            {testResult.metrics.length} Messpunkte (2s Intervall)
                          </div>
                        </div>
                      )}

                      {/* Detaillierte Statistiken */}
                      {testResult.stats && (
                        <div className="text-xs text-gray-600 bg-gray-100 rounded p-2">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <span className="font-medium">GPU:</span>{" "}
                              Min {testResult.stats.gpuUtilization?.min ?? "–"}% |{" "}
                              Max {testResult.stats.gpuUtilization?.max ?? "–"}% |{" "}
                              Avg {testResult.stats.gpuUtilization?.avg ?? "–"}%
                            </div>
                            <div>
                              <span className="font-medium">VRAM:</span>{" "}
                              Min {testResult.stats.memoryUsedMb?.min ? (testResult.stats.memoryUsedMb.min / 1024).toFixed(1) : "–"} GB |{" "}
                              Max {testResult.stats.memoryUsedMb?.max ? (testResult.stats.memoryUsedMb.max / 1024).toFixed(1) : "–"} GB |{" "}
                              Total {testResult.stats.memoryTotalMb ? (testResult.stats.memoryTotalMb / 1024).toFixed(1) : "–"} GB
                            </div>
                            <div>
                              <span className="font-medium">CPU:</span>{" "}
                              Min {testResult.stats.cpuUsage?.min ?? "–"}% |{" "}
                              Max {testResult.stats.cpuUsage?.max ?? "–"}% |{" "}
                              Avg {testResult.stats.cpuUsage?.avg ?? "–"}%
                            </div>
                            <div>
                              <span className="font-medium">RAM:</span>{" "}
                              Min {testResult.stats.ramUsedMb?.min ? (testResult.stats.ramUsedMb.min / 1024).toFixed(1) : "–"} GB |{" "}
                              Max {testResult.stats.ramUsedMb?.max ? (testResult.stats.ramUsedMb.max / 1024).toFixed(1) : "–"} GB |{" "}
                              Total {testResult.stats.ramTotalMb ? (testResult.stats.ramTotalMb / 1024).toFixed(1) : "–"} GB
                            </div>
                          </div>
                        </div>
                      )}

                      {/* RAW Request/Response - Aufklappbare Bereiche */}
                      <div className="space-y-2 mt-4">
                        {testResult.rawRequest && (
                          <details className="border rounded">
                            <summary data-help="llm.rawRequest" className="px-3 py-2 bg-gray-100 cursor-pointer hover:bg-gray-200 text-sm font-medium text-gray-700">
                              RAW Request (Ollama API)
                            </summary>
                            <div className="p-3 text-xs bg-gray-50 overflow-auto max-h-96 text-gray-800 space-y-4">
                              {/* Request Optionen */}
                              <div>
                                <div className="font-medium text-gray-600 mb-1">Optionen:</div>
                                <pre className="bg-white p-2 rounded border text-xs">
                                  {JSON.stringify({
                                    model: testResult.rawRequest.model,
                                    stream: testResult.rawRequest.stream,
                                    format: testResult.rawRequest.format,
                                    options: testResult.rawRequest.options
                                  }, null, 2)}
                                </pre>
                              </div>

                              {/* Messages mit echten Zeilenumbrüchen */}
                              {testResult.rawRequest.messages?.map((msg, idx) => (
                                <div key={idx}>
                                  <div className="font-medium text-gray-600 mb-1">
                                    {msg.role === "system" ? "System-Prompt:" : "User-Prompt:"}
                                  </div>
                                  <pre className="bg-white p-2 rounded border text-xs whitespace-pre-wrap break-words">
                                    {msg.content}
                                  </pre>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}

                        {testResult.rawResponse && (
                          <details className="border rounded">
                            <summary data-help="llm.rawResponse" className="px-3 py-2 bg-gray-100 cursor-pointer hover:bg-gray-200 text-sm font-medium text-gray-700">
                              RAW Response (Ollama API)
                            </summary>
                            <div className="p-3 text-xs bg-gray-50 overflow-auto max-h-96 text-gray-800 space-y-4">
                              {/* Response Metadaten */}
                              <div>
                                <div className="font-medium text-gray-600 mb-1">Metadaten:</div>
                                <pre className="bg-white p-2 rounded border text-xs">
                                  {JSON.stringify({
                                    model: testResult.rawResponse.model,
                                    created_at: testResult.rawResponse.created_at,
                                    done: testResult.rawResponse.done,
                                    total_duration: testResult.rawResponse.total_duration,
                                    eval_count: testResult.rawResponse.eval_count
                                  }, null, 2)}
                                </pre>
                              </div>

                              {/* Antwort-Inhalt mit echten Zeilenumbrüchen */}
                              <div>
                                <div className="font-medium text-gray-600 mb-1">Antwort:</div>
                                <pre className="bg-white p-2 rounded border text-xs whitespace-pre-wrap break-words">
                                  {testResult.rawResponse.message?.content}
                                </pre>
                              </div>
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Prompt-Template-Editor */}
      <div className="border rounded p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-medium">Prompt-Templates bearbeiten</h3>
          <button data-help="llm.templatesLoad"
            type="button"
            className="text-xs px-2 py-1 border rounded hover:bg-gray-50"
            onClick={loadPromptTemplates}
          >
            Templates laden
          </button>
        </div>

        <div className="text-xs text-gray-600 mb-4">
          Hier können Sie die Prompt-Templates für verschiedene Task-Typen direkt bearbeiten.
          Änderungen werden sofort wirksam. Ein Backup wird automatisch erstellt.
        </div>

        {templateHints.map((hint) => (
          <div key={hint.name} role="status" data-testid="prompt-template-hint" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 p-3 rounded mb-4 space-y-1">
            <p><strong>{hint.name}:</strong> {hint.message}</p>
            <p>Aktuelle Regel: <span className="select-all">{hint.rule}</span></p>
          </div>
        ))}

        {promptTemplates.length === 0 ? (
          <div className="text-sm text-gray-500 py-4 text-center">
            Klicken Sie auf "Templates laden" um die verfügbaren Templates anzuzeigen.
          </div>
        ) : (
          <div className="space-y-4">
            {/* Template-Auswahl */}
            <div>
              <label className="block text-sm font-medium mb-1">Template auswählen</label>
              <select data-help="llm.templateSelect"
                className="w-full border rounded px-3 py-2"
                value={selectedTemplate || ""}
                onChange={(e) => {
                  if (e.target.value) {
                    loadTemplate(e.target.value);
                  } else {
                    setSelectedTemplate(null);
                    setTemplateContent("");
                  }
                }}
                disabled={templateLoading}
              >
                <option value="">-- Template wählen --</option>
                {promptTemplates.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.displayName}
                  </option>
                ))}
              </select>
            </div>

            {/* Template-Editor */}
            {selectedTemplate && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium">
                    {selectedTemplate}
                  </label>
                  <span className="text-xs text-gray-500">
                    {templateContent.length} Zeichen
                  </span>
                </div>

                <textarea data-help="llm.templateContent"
                  className="w-full border rounded px-3 py-2 font-mono text-xs h-80"
                  value={templateContent}
                  onChange={(e) => setTemplateContent(e.target.value)}
                  disabled={templateLoading || templateSaving}
                  placeholder="Template-Inhalt..."
                />

                <div className="flex gap-2">
                  <span className="text-xs text-gray-600">Speichern/Verwerfen unten in der Leiste des Bereichs.</span>
                </div>

                <div className="text-xs text-amber-700 bg-amber-50 p-2 rounded">
                  Hinweis: Änderungen werden sofort wirksam. Ein Backup der vorherigen Version wird automatisch im Ordner "backups" erstellt.
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Aktions-Buttons */}
      <div className="flex gap-3">
        <button data-help="llm.reload"
          type="button"
          className="px-4 py-2 border rounded hover:bg-gray-50"
          onClick={loadAll}
          disabled={loading || saving}
        >
          Neu laden
        </button>
      </div>
    </div>
  );
}
