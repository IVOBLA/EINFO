import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { buildChatbotApiUrl } from "../utils/http.js";
import { useAnalysisStatus } from "../context/AnalysisStatusContext.jsx";
import useChatbotAvailable from "../hooks/useChatbotAvailable.js";
import AufgAddModal from "./AufgAddModal.jsx";

const PRIORITY_COLORS = {
  high: "bg-red-100 border-red-300 text-red-800",
  medium: "bg-yellow-100 border-yellow-300 text-yellow-800",
  low: "bg-green-100 border-green-300 text-green-800"
};
const SEVERITY_LABELS = {
  low: "Gering",
  medium: "Mittel",
  high: "Hoch",
  critical: "Kritisch"
};
const SEVERITY_COLORS = {
  low: "text-green-600",
  medium: "text-yellow-600",
  high: "text-orange-600",
  critical: "text-red-600"
};
const MIN_ANALYSIS_INTERVAL_MINUTES = 0;

// Formatiert die verbleibende Zeit bis zur nächsten Analyse
function formatNextAnalysisTime(minutes) {
  if (minutes === null || minutes === undefined) return null;
  if (minutes <= 0) return "< 1 Min";
  if (minutes === 1) return "1 Min";
  return `${minutes} Min`;
}

function sanitizeAnalysisIntervalMinutes(value, fallback = 5) {
  const fallbackValue = Number.isFinite(Number(fallback)) ? Number(fallback) : 5;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < MIN_ANALYSIS_INTERVAL_MINUTES) {
    return Math.max(MIN_ANALYSIS_INTERVAL_MINUTES, Math.floor(fallbackValue));
  }
  return Math.max(MIN_ANALYSIS_INTERVAL_MINUTES, Math.floor(parsed));
}

function SuggestionCard({ suggestion, onFeedback, onEdit, onCreateTask, onDismiss }) {
  const [isEditing, setIsEditing] = useState(false);
  const [editedTitle, setEditedTitle] = useState(suggestion.title);
  const [editedDescription, setEditedDescription] = useState(suggestion.description);
  const [userNotes, setUserNotes] = useState("");

  const BTN_BASE = "flex-1 px-4 py-2 text-sm font-medium rounded text-white";
  const BTN_GREEN = `${BTN_BASE} bg-green-600 hover:bg-green-700`;
  const BTN_BLUE = `${BTN_BASE} bg-blue-600 hover:bg-blue-700`;
  const BTN_GRAY = `${BTN_BASE} bg-gray-600 hover:bg-gray-700`;

  const handleSave = () => {
    setIsEditing(false);
    onEdit?.(suggestion.id, { title: editedTitle, description: editedDescription });
  };

  // Dismiss sofort, Feedback fire-and-forget (kein await, kein setState danach)
  const sendFeedback = (helpful) => {
    onDismiss?.(suggestion.id);
    onFeedback?.(suggestion.id, helpful, userNotes, {
      title: editedTitle,
      description: editedDescription
    }, {
      title: suggestion.title,
      description: suggestion.description,
      targetRole: suggestion.targetRole
    });
  };

  // Dismiss sofort, Modal öffnen (helpful-Feedback wird in handleTaskCreated gesendet)
  const createTask = () => {
    onDismiss?.(suggestion.id);
    onCreateTask?.({
      title: editedTitle,
      description: editedDescription,
      priority: suggestion.priority,
      category: suggestion.category,
      reasoning: suggestion.reasoning,
      suggestionId: suggestion.id
    });
  };

  return (
    <div className={`rounded-lg border p-3 mb-2 ${PRIORITY_COLORS[suggestion.priority] || "bg-gray-50 border-gray-200"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex-1">
          {isEditing ? (
            <input
              type="text"
              value={editedTitle}
              onChange={(e) => setEditedTitle(e.target.value)}
              className="w-full text-sm font-semibold px-2 py-1 rounded border"
            />
          ) : (
            <h4 className="text-sm font-semibold">{suggestion.title}</h4>
          )}
          <span className={`text-xs px-1.5 py-0.5 rounded ${
            suggestion.priority === "high" ? "bg-red-200" :
            suggestion.priority === "medium" ? "bg-yellow-200" : "bg-green-200"
          }`}>
            {suggestion.priority === "high" ? "Hoch" :
             suggestion.priority === "medium" ? "Mittel" : "Niedrig"}
          </span>
        </div>
        <button
          onClick={() => setIsEditing(!isEditing)}
          className="text-xs text-gray-500 hover:text-gray-700"
          title={isEditing ? "Abbrechen" : "Bearbeiten"}
        >
          {isEditing ? "✕" : "✏️"}
        </button>
      </div>

      {isEditing ? (
        <textarea
          value={editedDescription}
          onChange={(e) => setEditedDescription(e.target.value)}
          className="w-full mt-2 text-xs px-2 py-1 rounded border resize-none"
          rows={3}
        />
      ) : (
        <p className="text-xs mt-1 opacity-80">{suggestion.description}</p>
      )}

      {suggestion.reasoning && (
        <p className="text-xs mt-1 italic text-gray-600">
          {suggestion.reasoning}
        </p>
      )}

      {isEditing && (
        <div className="mt-2">
          <input
            type="text"
            placeholder="Anmerkungen (optional)"
            value={userNotes}
            onChange={(e) => setUserNotes(e.target.value)}
            className="w-full text-xs px-2 py-1 rounded border"
          />
          <button
            onClick={handleSave}
            className="mt-1 text-xs px-2 py-1 bg-blue-500 text-white rounded hover:bg-blue-600"
          >
            Speichern
          </button>
        </div>
      )}

      <div className="flex gap-2 mt-2 pt-2 border-t border-gray-200">
        <button
          onClick={() => sendFeedback(true)}
          className={BTN_GREEN}
          title="Als hilfreich markieren"
        >
          Hilfreich
        </button>
        <button
          onClick={createTask}
          className={BTN_BLUE}
          title="Aufgabe aus diesem Vorschlag erstellen"
        >
          Aufgabe erstellen
        </button>
        <button
          onClick={() => sendFeedback(false)}
          className={BTN_GRAY}
          title="Als nicht hilfreich markieren und ausblenden"
        >
          Nicht hilfreich
        </button>
      </div>
    </div>
  );
}

function QuestionSection({ role, onQuestionAsked, analysisInProgress }) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [conversation, setConversation] = useState([]);
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const conversationRef = useRef(false); // guard against simultaneous sends
  const [streamingText, setStreamingText] = useState("");
  const [questionFeedbackGiven, setQuestionFeedbackGiven] = useState(false);
  const [questionMode, setQuestionMode] = useState("lage"); // "lage"|"geo"|"allgemein"
  const [modeSource, setModeSource] = useState("auto"); // "auto"|"user"

  // Begrenze den Request schon im Browser, bevor der JSON-Body geparst wird.
  const conversationHistory = useMemo(() => {
    const history = [];
    let remaining = 6000;
    for (const turn of conversation.slice(-8).reverse()) {
      const question = turn.question.slice(0, 3000);
      const answer = turn.answer.answer.slice(0, 3000);
      if (question.length + answer.length > remaining) break;
      history.unshift({ question, answer });
      remaining -= question.length + answer.length;
    }
    return history;
  }, [conversation]);

  // Deaktiviere Button wenn Analyse läuft
  const isDisabled = loading || analysisInProgress;

  // Debounced detect-mode: auto-switch between lage/geo while typing
  useEffect(() => {
    if (modeSource === "user") return; // User hat manuell gewählt
    if (!question.trim()) {
      setQuestionMode("lage");
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(buildChatbotApiUrl("/api/situation/question/detect-mode"), {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: question.trim(), history: conversationHistory })
        });
        if (res.ok) {
          const data = await res.json();
          if (active && data.ok && data.suggestedMode) {
            setQuestionMode(data.suggestedMode); // nur "lage" oder "geo"
          }
        }
      } catch {
        // Detect-Mode Fehler ignorieren
      }
    }, 250);

    return () => { active = false; clearTimeout(timer); };
  }, [question, modeSource, conversationHistory]);

  /**
   * Fallback: non-streaming JSON endpoint
   */
  const askViaJson = async (trimmedQuestion, mode, history) => {
    const res = await fetch(buildChatbotApiUrl("/api/situation/question"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: trimmedQuestion, role, mode, history })
    });

    const contentType = res.headers.get("content-type") || "";
    if (!res.ok) {
      const errorText = contentType.includes("application/json")
        ? (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`
        : `Server-Fehler: ${res.status} ${res.statusText}`;
      return { error: errorText };
    }

    if (!contentType.includes("application/json")) {
      return { error: "Server hat keine gültige JSON-Antwort geliefert" };
    }

    return await res.json();
  };

  /**
   * Primary: SSE streaming endpoint
   */
  const askViaStream = async (trimmedQuestion, mode, history) => {
    const res = await fetch(buildChatbotApiUrl("/api/situation/question/stream"), {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: trimmedQuestion, role, mode, history })
    });

    const contentType = res.headers.get("content-type") || "";

    // If not SSE, fall back to JSON
    if (!contentType.includes("text/event-stream")) {
      if (!res.ok) {
        const errorText = contentType.includes("application/json")
          ? (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`
          : `Server-Fehler: ${res.status} ${res.statusText}`;
        return { error: errorText };
      }
      // Unexpected non-SSE success - try JSON parse
      if (contentType.includes("application/json")) {
        return await res.json();
      }
      return { error: "Unerwarteter Content-Type vom Stream-Endpoint" };
    }

    // Parse SSE stream
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullAnswer = "";
    let finalResult = null;
    // Persist across chunks so split event:/data: pairs are not lost
    let currentEvent = null;
    // Track whether tokens were found in a chunk so we can yield to React
    let tokensInChunk = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      tokensInChunk = false;

      for (const line of lines) {
        if (line.startsWith("event: ")) {
          currentEvent = line.slice(7).trim();
          continue;
        }
        if (line.startsWith("data: ")) {
          const dataStr = line.slice(6);
          try {
            const data = JSON.parse(dataStr);

            if (currentEvent === "token" && data.t !== undefined) {
              fullAnswer += data.t;
              tokensInChunk = true;
            } else if (currentEvent === "done") {
              finalResult = data;
            } else if (currentEvent === "error") {
              return { error: data.message || "Stream-Fehler" };
            }
          } catch {
            // Ignore parse errors
          }
          currentEvent = null;
        }
      }

      // Update UI once per chunk (after all lines in the chunk are parsed).
      // Yielding via setTimeout lets React render before processing the next chunk,
      // so the user sees progressive text even when multiple tokens arrive together.
      if (tokensInChunk) {
        setStreamingText(fullAnswer);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (finalResult) {
      return { ok: true, ...finalResult };
    }
    // A partial response is not a completed conversation turn.
    if (fullAnswer) {
      return { error: "Antwort wurde unterbrochen. Bitte erneut versuchen." };
    }
    // Stream transport failure (no events received) → throw so handleAsk
    // falls back to the JSON endpoint instead of showing a dead-end error
    throw new Error("SSE-Stream lieferte keine Events");
  };

  const handleAsk = async () => {
    if (!question.trim() || conversationRef.current || loading || analysisInProgress) return;
    conversationRef.current = true;
    setLoading(true);
    setAnswer(null);
    setStreamingText("");
    setQuestionFeedbackGiven(false);

    const trimmedQuestion = question.trim();
    // Automatische Erkennung serverseitig wiederholen, auch bei sofortigem Senden.
    const mode = modeSource === "user" ? questionMode : null;
    const history = conversationHistory;
    setSubmittedQuestion(trimmedQuestion);

    try {
      // Try streaming first, fall back to JSON
      let data;
      try {
        data = await askViaStream(trimmedQuestion, mode, history);
      } catch (streamErr) {
        // Stream failed (e.g. no events, network error) → fall back to JSON endpoint
        console.warn("[SituationQuestion] Stream fehlgeschlagen, versuche JSON-Fallback:", streamErr?.message || streamErr);
        try {
          data = await askViaJson(trimmedQuestion, mode, history);
        } catch (jsonErr) {
          // Both endpoints failed → show the JSON error (more meaningful than stream error)
          console.warn("[SituationQuestion] JSON-Fallback ebenfalls fehlgeschlagen:", jsonErr?.message || jsonErr);
          setAnswer({ error: "Frage konnte nicht beantwortet werden. Bitte erneut versuchen." });
          return;
        }
      }

      if (data.error) {
        setAnswer({ error: data.error });
      } else if (typeof data.answer === "string" && data.answer.trim()) {
        setAnswer(data);
        setConversation((previous) => [...previous, { question: trimmedQuestion, answer: data }]);
        setQuestion("");
        setStreamingText(""); // Clear streaming text, final answer is in data
        onQuestionAsked?.(data);
      } else {
        setAnswer({ error: "KI-Modell hat keine gültige Antwort geliefert" });
      }
    } catch (err) {
      setAnswer({ error: String(err.message || err) });
    } finally {
      conversationRef.current = false;
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    // Ctrl+Enter or Cmd+Enter sendet die Frage
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      handleAsk();
    }
    // Enter ohne Modifier = neue Zeile (Standard-Verhalten von textarea)
  };

  const handleModeChange = (mode) => {
    setQuestionMode(mode);
    setModeSource("user");
  };

  const handleFeedback = async (helpful, correction = "") => {
    if (!answer?.questionId) return;
    setQuestionFeedbackGiven(true);

    try {
      await fetch(buildChatbotApiUrl("/api/situation/question/feedback"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionId: answer.questionId,
          question: answer.question || submittedQuestion,
          answer: answer.answer, // Für RAG-Speicherung bei "Hilfreich"
          helpful,
          correction
        })
      });
    } catch {
      // Feedback-Fehler ignorieren
    }
  };

  const MODE_OPTIONS = [
    { value: "lage", label: "Lage" },
    { value: "geo", label: "GEO" },
    { value: "allgemein", label: "Allgemein" },
  ];

  return (
    <div className="mt-4 pt-4 border-t border-gray-300">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-sm font-semibold">Frage stellen</h4>
        <button type="button" disabled={loading} className="text-xs text-blue-700 disabled:opacity-50"
          title="Gesprächsverlauf für diese Stabsrolle zurücksetzen"
          onClick={() => {
            setConversation([]);
            setAnswer(null);
            setQuestion("");
            setSubmittedQuestion("");
            setStreamingText("");
            setQuestionFeedbackGiven(false);
            setModeSource("auto");
            setQuestionMode("lage");
          }}>Neuer Chat</button>
      </div>
      <div className="max-h-64 overflow-y-auto space-y-2">
        {conversation.filter((turn) => turn.answer !== answer).map((turn, index) => (
          <div key={index} className="text-sm rounded border p-2 bg-gray-50">
            <p className="font-semibold whitespace-pre-wrap">Sie: {turn.question}</p>
            <p className="mt-1 whitespace-pre-wrap">{turn.answer.answer}</p>
            {turn.answer.sources?.length > 0 && (
              <details className="mt-1 text-xs text-gray-500">
                <summary>Quellen ({turn.answer.sources.length})</summary>
                <ul className="list-disc ml-4">
                  {turn.answer.sources.map((source, i) => <li key={i}>{source.type === "web" && source.url
                    ? <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline">{source.fileName}</a>
                    : source.fileName}</li>)}
                </ul>
              </details>
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={analysisInProgress ? "Bitte warten - Analyse läuft..." : "Was muss ich als nächstes tun?"}
          className="flex-1 text-sm px-3 py-2 rounded border resize-y min-h-[38px]"
          rows={2}
          onKeyDown={handleKeyDown}
          disabled={isDisabled}
        />
        <div className="flex flex-col gap-1">
          <button
            onClick={handleAsk}
            disabled={isDisabled || !question.trim()}
            className="px-4 py-2 text-sm bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-50"
            title={analysisInProgress ? "KI-Analyse läuft - bitte warten" : "Frage stellen (Ctrl+Enter)"}
          >
            {loading ? "..." : analysisInProgress ? "..." : "Fragen"}
          </button>
          {/* Mode Radioboxen */}
          <div className="flex flex-col gap-0.5">
            {MODE_OPTIONS.map(({ value, label }) => (
              <label
                key={value}
                className={`flex items-center gap-1 text-xs cursor-pointer ${
                  questionMode === value ? "text-blue-700 font-semibold" : "text-gray-500"
                }`}
                title={
                  value === "allgemein"
                    ? "Kein Geo-/Lage-Kontext, nur allgemeines Wissen"
                    : value === "geo"
                      ? "GEO-Daten (PostGIS/OSM) einbeziehen"
                      : "Lagebezogene Antwort ohne GEO-Daten"
                }
              >
                <input
                  type="radio"
                  name="questionMode"
                  value={value}
                  checked={questionMode === value}
                  onChange={() => handleModeChange(value)}
                  className="accent-blue-500"
                />
                {label}
                {modeSource === "auto" && questionMode === value && value !== "allgemein" && (
                  <span className="text-[10px] text-gray-400">(auto)</span>
                )}
              </label>
            ))}
          </div>
        </div>
      </div>
      <p className="text-[10px] text-gray-400 mt-1">Ctrl+Enter zum Senden</p>
      {analysisInProgress && (
        <p className="text-xs text-yellow-600 mt-1">
          KI-Analyse läuft gerade - Fragen werden nach Abschluss beantwortet
        </p>
      )}

      {/* Live-Streaming-Anzeige während des Ladens */}
      {loading && streamingText && !answer && (
        <div className="mt-3 p-3 bg-blue-50 rounded-lg border border-blue-200">
          <div className="text-xs text-gray-600 mb-1 flex items-center gap-2">
            <span className="animate-pulse">●</span>
            Antwort wird generiert...
          </div>
          <p className="text-sm font-semibold whitespace-pre-wrap">Sie: {submittedQuestion}</p>
          <p className="text-sm whitespace-pre-wrap">
            {streamingText}
            <span className="animate-pulse text-blue-500">▌</span>
          </p>
        </div>
      )}

      {answer && (
        <div className="mt-3 p-3 bg-blue-50 rounded-lg border border-blue-200">
          <p className="text-sm font-semibold whitespace-pre-wrap mb-1">Sie: {submittedQuestion}</p>
          {answer.error ? (
            <div>
              <p className="text-sm text-red-600">{answer.error}</p>
              {answer.debug && (
                <details className="mt-2 text-xs text-gray-500">
                  <summary className="cursor-pointer hover:text-gray-700">Debug-Info</summary>
                  <pre className="mt-1 p-2 bg-gray-100 rounded overflow-auto">
                    {JSON.stringify(answer.debug, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          ) : (
            <>
              <p className="text-sm whitespace-pre-wrap">{answer.answer}</p>
              {/* RAG-Quellenangabe */}
              {answer.sources && answer.sources.length > 0 && (
                <div className="mt-2 pt-2 border-t border-blue-200">
                  <details className="text-xs text-gray-500">
                    <summary className="cursor-pointer hover:text-gray-700">
                      {answer.sources.length} Quelle{answer.sources.length !== 1 ? "n" : ""} verwendet
                      {answer.confidence && ` (${Math.round(answer.confidence * 100)}% Konfidenz)`}
                    </summary>
                    <ul className="mt-1 ml-4 list-disc">
                      {answer.sources.map((src, i) => (
                        <li key={i} className="text-gray-600">
                          {src.type === "web" && src.url ? (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-medium text-blue-700 underline"
                            >
                              🌐 {src.fileName}
                            </a>
                          ) : (
                            <span className="font-medium">{src.fileName}</span>
                          )}
                          {src.relevance && <span className="text-gray-400"> ({src.relevance}%)</span>}
                          {src.zeitgebunden && (
                            <span className="text-orange-600"> – zeitgebunden, wird nicht gespeichert</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              )}
              {!questionFeedbackGiven && (
                <div className="flex gap-2 mt-2 pt-2 border-t border-blue-200">
                  <button
                    onClick={() => handleFeedback(true)}
                    className="flex-1 text-xs py-1 px-2 rounded bg-green-500 text-white hover:bg-green-600"
                  >
                    Hilfreich
                  </button>
                  <button
                    onClick={() => handleFeedback(false)}
                    className="flex-1 text-xs py-1 px-2 rounded bg-gray-400 text-white hover:bg-gray-500"
                  >
                    Nicht hilfreich
                  </button>
                </div>
              )}
              {questionFeedbackGiven && (
                <p className="text-xs text-center mt-2 text-green-600">Danke!</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// LocalStorage-Key für ausgeblendete Vorschläge
const DISMISSED_SUGGESTIONS_KEY = "dismissed_ai_suggestions";

function loadDismissedSuggestions() {
  try {
    const stored = localStorage.getItem(DISMISSED_SUGGESTIONS_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}

function saveDismissedSuggestions(ids) {
  try {
    localStorage.setItem(DISMISSED_SUGGESTIONS_KEY, JSON.stringify(ids));
  } catch {
    // localStorage nicht verfügbar
  }
}

export default function SituationAnalysisPanel({ currentRole = "LTSTB", enabled = true, incidentOptions = [], conversationScope = "" }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(true);
  const [activeIconFailed, setActiveIconFailed] = useState(false);
  const [defaultIconFailed, setDefaultIconFailed] = useState(false);
  // Initialisiere mit currentRole oder Fallback auf "LTSTB" wenn leer
  const [selectedRole, setSelectedRole] = useState(() =>
    (currentRole && currentRole.trim()) ? currentRole.trim().toUpperCase() : "LTSTB"
  );
  const [analysisData, setAnalysisData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const pollIntervalRef = useRef(null);
  const [analysisConfig, setAnalysisConfig] = useState({
    enabled: true,
    intervalMinutes: 5,
  });
  // Ohne laufenden Chatbot: Panel ausblenden, keine SSE-/Analyse-Requests
  const chatbotAvailable = useChatbotAvailable();
  const resolvedEnabled = enabled && analysisConfig.enabled && chatbotAvailable;

  // State für ausgeblendete Vorschläge
  const [dismissedSuggestions, setDismissedSuggestions] = useState(() => loadDismissedSuggestions());

  // State für Aufgaben-Modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskModalData, setTaskModalData] = useState(null);

  // Rolle aktualisieren wenn sich currentRole ändert - nur die Board-Rolle verwenden
  useEffect(() => {
    if (currentRole && currentRole.trim()) {
      setSelectedRole(currentRole.trim().toUpperCase());
    }
  }, [currentRole]);

  // analysisInProgress + timerStatus kommen jetzt aus dem globalen Context
  const { analysisInProgress, timerStatus } = useAnalysisStatus();

  // fetchAnalysis: cacheOnly=true lädt nur gecachte Daten ohne neue Analyse zu starten
  // forceRefresh=true erzwingt eine neue Analyse
  // silent=true verhindert Loading-Flicker (kein setLoading, kein Reset von analysisData)
  const fetchAnalysis = useCallback(async (forceRefresh = false, cacheOnly = false, silent = false) => {
    if (!resolvedEnabled) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    try {
      let url = buildChatbotApiUrl(`/api/situation/analysis?role=${selectedRole}`);
      if (forceRefresh) {
        url += "&forceRefresh=true";
      } else if (cacheOnly) {
        url += "&cacheOnly=true";
      }
      const res = await fetch(url, { cache: "no-store" });

      // Prüfe Content-Type und Status vor JSON-Parsing
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok) {
        if (!silent) {
          const errorText = contentType.includes("application/json")
            ? (await res.json().catch(() => ({}))).error || `HTTP ${res.status}`
            : `Server-Fehler: ${res.status} ${res.statusText}`;
          setError(errorText);
        }
        return;
      }

      if (!contentType.includes("application/json")) {
        if (!silent) setError("Server hat keine gültige JSON-Antwort geliefert");
        return;
      }

      const data = await res.json();

      // Wenn noCache=true bedeutet das, dass noch keine Analyse durchgeführt wurde
      if (data.noCache) {
        if (!silent) setAnalysisData(null);
        return;
      }

      if (data.error) {
        if (!silent) {
          if (data.isActive === false) {
            setError("Analyse nicht verfügbar (Simulation läuft)");
          } else {
            setError(data.error);
          }
        }
        return;
      }

      // Nur updaten wenn sich Daten wirklich geändert haben (verhindert Flicker)
      setAnalysisData((prev) => {
        if (!prev) return data;
        if (JSON.stringify(prev) === JSON.stringify(data)) return prev;
        return data;
      });
      // Erfolgreicher Abruf: vorherigen Fehler löschen (auch bei silent polling)
      setError(null);
    } catch (err) {
      if (!silent) setError(String(err.message || err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, [selectedRole, resolvedEnabled]);

  // SSE-Verbindung für Live-Updates wenn Analyse fertig ist
  // Lauscht immer (auch bei geschlossenem Panel), damit Content sofort da ist beim Öffnen
  useEffect(() => {
    if (!resolvedEnabled) return;

    let eventSource = null;
    try {
      eventSource = new EventSource(buildChatbotApiUrl("/api/events"));

      eventSource.addEventListener("analysis_complete", (event) => {
        try {
          const data = JSON.parse(event.data);
          // Wenn unsere Rolle in den aktualisierten Rollen ist, Cache neu laden (silent)
          if (data.roles && data.roles.includes(selectedRole)) {
            fetchAnalysis(false, true, true); // cacheOnly=true, silent=true
          }
        } catch {
          // JSON-Parse-Fehler ignorieren
        }
      });

      eventSource.onerror = () => {
        // SSE-Verbindungsfehler ignorieren, reconnect erfolgt automatisch
      };
    } catch {
      // SSE nicht verfügbar, ignorieren
    }

    return () => {
      if (eventSource) {
        eventSource.close();
      }
    };
  }, [resolvedEnabled, selectedRole, fetchAnalysis]);

  // Beim Öffnen des Panels: Cache laden (nicht-silent beim ersten Mal, silent beim Polling)
  // Kein Polling wenn Panel geschlossen – Status kommt global via AnalysisStatusContext
  useEffect(() => {
    if (!isOpen || !resolvedEnabled) {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      return;
    }

    // Beim Öffnen Cache laden - KEINE neue Analyse starten
    fetchAnalysis(false, true); // cacheOnly=true, nicht silent beim initialen Load

    // Silent Polling für Content-Updates (alle 10 Sekunden wenn Panel offen)
    // Kein Loading-Blink, kein Content-Reset – nur stille Aktualisierung
    pollIntervalRef.current = setInterval(() => {
      fetchAnalysis(false, true, true); // cacheOnly=true, silent=true
    }, 10000);

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [isOpen, resolvedEnabled, fetchAnalysis]);

  useEffect(() => {
    let active = true;
    const loadConfig = async () => {
      try {
        const res = await fetch(buildChatbotApiUrl("/api/situation/analysis-config"), {
          credentials: "include",
          cache: "no-store"
        });
        if (!res.ok) return;
        const cfg = await res.json().catch(() => ({}));
        const intervalMinutes = sanitizeAnalysisIntervalMinutes(cfg?.intervalMinutes, 5);
        if (!active) return;
        setAnalysisConfig({
          enabled: !!cfg?.enabled,
          intervalMinutes,
        });
      } catch {
        // Optional: Konfig-Fehler ignorieren
      }
    };
    loadConfig();
    return () => {
      active = false;
    };
  }, []);

  const handleFeedback = async (suggestionId, helpful, userNotes, editedContent, suggestionData) => {
    try {
      await fetch(buildChatbotApiUrl("/api/situation/suggestion/feedback"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          suggestionId,
          analysisId: analysisData?.analysisId,
          helpful,
          userNotes,
          editedContent,
          userRole: selectedRole,
          // Für server-seitige Speicherung der dismissed suggestions
          suggestionTitle: suggestionData?.title || editedContent?.title,
          suggestionDescription: suggestionData?.description || editedContent?.description,
          targetRole: suggestionData?.targetRole || selectedRole
        })
      });
    } catch {
      // Feedback-Fehler ignorieren
    }
  };

  // Vorschlag ausblenden (bei jedem Button-Klick)
  const handleDismissSuggestion = useCallback((suggestionId) => {
    setDismissedSuggestions((prev) => {
      const updated = [...prev, suggestionId];
      saveDismissedSuggestions(updated);
      return updated;
    });
  }, []);

  // Aufgabe aus Vorschlag erstellen
  const handleCreateTaskFromSuggestion = useCallback((suggestionData) => {
    setTaskModalData(suggestionData);
    setTaskModalOpen(true);
  }, []);

  // Aufgabe wurde erstellt - auch Feedback senden
  const handleTaskCreated = useCallback(async (taskData) => {
    // Aufgabe an Backend senden
    try {
      const res = await fetch(`/api/aufgaben?role=${selectedRole}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...taskData,
          meta: {
            fromAiSuggestion: true,
            suggestionId: taskModalData?.suggestionId
          }
        })
      });
      if (!res.ok) {
        console.error("Fehler beim Erstellen der Aufgabe");
      }
    } catch (err) {
      console.error("Fehler beim Erstellen der Aufgabe:", err);
    }

    // Feedback als "hilfreich" senden, da Aufgabe erstellt wurde
    if (taskModalData?.suggestionId) {
      try {
        await fetch(buildChatbotApiUrl("/api/situation/suggestion/feedback"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            suggestionId: taskModalData.suggestionId,
            analysisId: analysisData?.analysisId,
            helpful: true,
            userNotes: "Aufgabe erstellt",
            editedContent: { title: taskData.title, description: taskData.desc },
            userRole: selectedRole
          })
        });
      } catch {
        // Feedback-Fehler ignorieren
      }
    }

    setTaskModalOpen(false);
    setTaskModalData(null);
  }, [selectedRole, analysisData?.analysisId, taskModalData?.suggestionId]);

  // API gibt die Rollen-Daten direkt zurück (nicht in einem roles-Objekt)
  const currentRoleData = useMemo(() => {
    if (!analysisData) return null;
    // Die API gibt die Analyse für die angefragte Rolle direkt zurück
    return analysisData;
  }, [analysisData]);

  const situation = useMemo(() => {
    return analysisData?.situation || currentRoleData?.situation;
  }, [analysisData, currentRoleData]);

  const shouldUseActiveIcon = analysisInProgress && !activeIconFailed;
  const kiIconSrc = shouldUseActiveIcon ? "/KI_A_active.gif" : "/KI_A.png";

  const handleKiIconError = useCallback(() => {
    if (shouldUseActiveIcon) {
      setActiveIconFailed(true);
      return;
    }
    setDefaultIconFailed(true);
  }, [shouldUseActiveIcon]);

  const renderKiIcon = useCallback((sizeClass, emojiClass) => {
    if (defaultIconFailed) {
      return <span className={emojiClass}>📊</span>;
    }

    return (
      <img
        src={kiIconSrc}
        alt=""
        aria-hidden="true"
        className={`${sizeClass} object-contain shrink-0`}
        onError={handleKiIconError}
      />
    );
  }, [defaultIconFailed, kiIconSrc, handleKiIconError]);

  if (!resolvedEnabled) return null;

  return (
    <>
      {/* Tab am unteren Rand - immer sichtbar */}
      <div
        className={`fixed bottom-0 left-1/2 transform -translate-x-1/2 z-50 transition-all duration-300 ${
          isOpen ? "translate-y-full opacity-0" : "translate-y-0 opacity-100"
        }`}
      >
        <button
          onClick={() => { setIsOpen(true); setIsMinimized(false); }}
          className={`text-white px-6 py-2 rounded-t-lg shadow-lg flex items-center gap-2 transition-colors ${
            analysisInProgress
              ? "bg-yellow-600 hover:bg-yellow-700"
              : "bg-blue-600 hover:bg-blue-700"
          }`}
        >
          {renderKiIcon("w-5 h-5", "text-lg")}
          <span className="text-sm font-medium">KI-Analyse</span>
          {analysisData?.situation?.severity ? (
            <span className={`text-xs px-1.5 py-0.5 rounded ${
              analysisData.situation.severity === "critical" ? "bg-red-500" :
              analysisData.situation.severity === "high" ? "bg-orange-500" :
              analysisData.situation.severity === "medium" ? "bg-yellow-500" : "bg-green-500"
            }`}>
              {SEVERITY_LABELS[analysisData.situation.severity]}
            </span>
          ) : null}
        </button>
      </div>

      {/* Slide-Up Panel */}
      <div
        className={`fixed bottom-0 left-0 right-0 z-40 transform transition-transform duration-300 ease-out ${
          isOpen ? (isMinimized ? "translate-y-[calc(100%-3rem)]" : "translate-y-0") : "translate-y-full"
        }`}
        style={{ maxHeight: "70vh" }}
      >
        <div className="bg-white rounded-t-xl shadow-2xl border-t border-gray-200 flex flex-col" style={{ height: "70vh" }}>
          {/* Header */}
          <div className={`flex items-center justify-between px-4 py-3 text-white rounded-t-xl cursor-pointer transition-colors ${
            analysisInProgress
              ? "bg-gradient-to-r from-yellow-600 to-yellow-700"
              : "bg-gradient-to-r from-blue-600 to-blue-700"
          }`}
               onClick={() => setIsMinimized(!isMinimized)}>
            <div className="flex items-center gap-3">
              {renderKiIcon("w-6 h-6", "text-xl")}
              <div>
                <h3 className="font-semibold flex items-center gap-2">
                  KI-Situationsanalyse
                </h3>
                {!isMinimized && (
                <div className="flex flex-wrap items-center gap-x-3 text-xs opacity-90">
                  {!analysisInProgress && timerStatus?.isAutomatic && timerStatus?.nextAnalysisInMinutes !== null && (
                    <span className="flex items-center gap-1 text-blue-200">
                      <span>⏱️</span> Nächste Analyse in: <span className="font-medium">{formatNextAnalysisTime(timerStatus.nextAnalysisInMinutes)}</span>
                    </span>
                  )}
                  {analysisData?.timestamp ? (
                    <span>
                      Analyse vom: <span className="font-medium">{new Date(analysisData.timestamp).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                    </span>
                  ) : !analysisInProgress && (
                    <span className="text-gray-300">Noch keine Analyse durchgeführt</span>
                  )}
                  {situation && (
                    <span>
                      Schweregrad: <span className="font-medium">{SEVERITY_LABELS[situation.severity]}</span>
                    </span>
                  )}
                </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {loading && (
                <span className="text-xs animate-pulse">Lade...</span>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); if (!analysisInProgress) fetchAnalysis(true); }}
                className={`p-1 hover:bg-white/20 rounded ${analysisInProgress ? "opacity-50 cursor-not-allowed" : ""}`}
                title={analysisInProgress ? "Analyse läuft bereits..." : "Neu analysieren"}
                disabled={analysisInProgress}
              >
                🔄
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); setIsMinimized(!isMinimized); }}
                className="p-1 hover:bg-white/20 rounded"
                title={isMinimized ? "Maximieren" : "Minimieren"}
              >
                {isMinimized ? "▲" : "▼"}
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); setIsOpen(false); }}
                className="p-1 hover:bg-white/20 rounded"
                title="Schließen"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Content - nur sichtbar wenn nicht minimiert */}
          <div className={isMinimized ? "hidden" : "flex-1 overflow-hidden flex flex-col"}>
              {/* Aktuelle Rolle anzeigen */}
              <div className="flex border-b border-gray-200 bg-gray-50 px-4 py-2">
                <span className="text-sm font-medium text-gray-700">
                  Analyse für Rolle: <span className="text-blue-600 font-semibold">{selectedRole}</span>
                </span>
              </div>

              {/* Lage-Zusammenfassung */}
              {situation && (
                <div className="px-4 py-3 bg-gray-50 border-b border-gray-200">
                  <div className="flex items-start gap-2">
                    <span className={`text-lg ${SEVERITY_COLORS[situation.severity]}`}>
                      {situation.severity === "critical" ? "🔴" :
                       situation.severity === "high" ? "🟠" :
                       situation.severity === "medium" ? "🟡" : "🟢"}
                    </span>
                    <div>
                      <p className="text-sm">{situation.summary}</p>
                      {situation.criticalFactors?.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {situation.criticalFactors.map((factor, i) => (
                            <span key={i} className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded">
                              {factor}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Analyse-Fortschrittsanzeige */}
              {analysisInProgress && analysisData && (
                <div className="mx-4 mt-3 px-4 py-3 bg-yellow-50 border border-yellow-300 rounded-lg flex items-center gap-3">
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-block animate-spin text-lg">⏳</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-yellow-800">Neue Analyse wird durchgeführt...</p>
                    <p className="text-xs text-yellow-600 mt-0.5">Die Ergebnisse werden automatisch aktualisiert.</p>
                    <div className="mt-2 h-1.5 bg-yellow-200 rounded-full overflow-hidden">
                      <div className="h-full bg-yellow-500 rounded-full animate-[progress-indeterminate_1.5s_ease-in-out_infinite]"
                           style={{ width: "40%", animation: "progress-indeterminate 1.5s ease-in-out infinite" }} />
                    </div>
                  </div>
                </div>
              )}

              {/* Scrollbare Vorschläge */}
              <div className="flex-1 overflow-y-auto p-4">
                {error ? (
                  <div className="text-center py-8">
                    <p className="text-red-600 mb-2">{error}</p>
                    <button
                      onClick={() => fetchAnalysis(true)}
                      disabled={analysisInProgress}
                      className="text-sm text-blue-600 hover:underline disabled:opacity-50"
                    >
                      {analysisInProgress ? "Analyse läuft..." : "Erneut versuchen"}
                    </button>
                  </div>
                ) : loading && !currentRoleData ? (
                  <div className="text-center py-8">
                    <div className="animate-spin text-3xl mb-2">⏳</div>
                    <p className="text-gray-500">Lade Analyse...</p>
                  </div>
                ) : !analysisData && !analysisInProgress ? (
                  <div className="text-center py-8 text-gray-500">
                    <p className="mb-2">Noch keine Analyse für {selectedRole} durchgeführt.</p>
                    <p className="text-xs text-gray-400 mb-4">
                      Analysen werden automatisch im eingestellten Intervall durchgeführt.
                    </p>
                    <button
                      onClick={() => fetchAnalysis(true)}
                      disabled={analysisInProgress}
                      className="text-sm px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-50"
                    >
                      Jetzt analysieren
                    </button>
                  </div>
                ) : !analysisData && analysisInProgress ? (
                  <div className="text-center py-8">
                    <div className="animate-spin text-3xl mb-2">⏳</div>
                    <p className="text-gray-500">Analyse läuft...</p>
                    <p className="text-xs text-gray-400 mt-2">
                      Das Panel wird automatisch aktualisiert wenn die Analyse fertig ist.
                    </p>
                  </div>
                ) : currentRoleData?.suggestions?.length > 0 ? (
                  <div>
                    <h4 className="text-sm font-semibold text-gray-700 mb-3">
                      Handlungsvorschläge für {selectedRole}
                    </h4>
                    {currentRoleData.suggestions
                      .filter((sug) => !dismissedSuggestions.includes(sug.id))
                      .map((sug) => (
                      <SuggestionCard
                        key={sug.id}
                        suggestion={sug}
                        onFeedback={handleFeedback}
                        onCreateTask={handleCreateTaskFromSuggestion}
                        onDismiss={handleDismissSuggestion}
                      />
                    ))}
                    {currentRoleData.suggestions.filter((sug) => !dismissedSuggestions.includes(sug.id)).length === 0 && (
                      <p className="text-sm text-gray-500 text-center py-4">
                        Alle Vorschläge wurden bearbeitet.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500">
                    <p>Keine Vorschläge für {selectedRole} verfügbar.</p>
                    {analysisData?.timestamp && (
                      <p className="text-xs text-gray-400 mt-2">
                        Letzte Analyse: {new Date(analysisData.timestamp).toLocaleString("de-DE")}
                      </p>
                    )}
                    <button
                      onClick={() => fetchAnalysis(true)}
                      disabled={analysisInProgress}
                      className="mt-4 text-sm px-4 py-2 bg-blue-500 text-white rounded hover:bg-blue-600 disabled:opacity-50"
                    >
                      {analysisInProgress ? "Analyse läuft..." : "Neu analysieren"}
                    </button>
                  </div>
                )}

                {/* Fragen-Sektion */}
                <QuestionSection key={JSON.stringify([conversationScope, currentRole, selectedRole])} role={selectedRole} analysisInProgress={analysisInProgress} />
              </div>
            </div>
        </div>
      </div>

      {/* Backdrop wenn Panel offen */}
      {isOpen && !isMinimized && (
        <div
          className="fixed inset-0 bg-black/20 z-30"
          onClick={() => setIsMinimized(true)}
        />
      )}

      {/* Aufgaben-Modal für Vorschläge */}
      <AufgAddModal
        open={taskModalOpen}
        onClose={() => {
          setTaskModalOpen(false);
          setTaskModalData(null);
        }}
        onAdded={handleTaskCreated}
        incidentOptions={incidentOptions}
        initialTitle={taskModalData?.title || ""}
        initialDesc={taskModalData?.description || ""}
        initialResponsible={selectedRole}
        initialType={taskModalData?.category || "KI-Vorschlag"}
      />
    </>
  );
}
