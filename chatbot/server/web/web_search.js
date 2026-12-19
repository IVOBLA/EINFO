// chatbot/server/web/web_search.js
// Websuche für den Chat (Situationsfragen). Wird NIE von der Simulation aufgerufen.
//
// Ablauf pro Frage:
//   1. Vorrangige Quellen (Config) per Stichwort ermitteln und abfragen
//   2. Optional: Modell entscheidet per Tool-Call, ob/was zusätzlich gesucht wird
//   3. Ergebnisse gekürzt als Kontextblock + Quellenliste zurückgeben
// Fehler (offline, kein API-Key, Timeout) führen nie zum Abbruch des Chats.

import { CONFIG, getTaskConfig } from "../config.js";
import { logDebug, logInfo } from "../logger.js";
import { runnerOptions } from "../model_runtime.js";
import { getWebConfig, DEFAULT_WEB_CONFIG, isZeitgebunden } from "./web_config.js";

const OLLAMA_CLOUD = "https://ollama.com/api";

// ------------------------------------------------------------
// HTTP-Helfer
// ------------------------------------------------------------
async function fetchJson(url, init, timeoutMs) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} bei ${url}`);
  return res.json();
}

function htmlToText(html) {
  return String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------
// Datenschutz: keine Einsatzdetails an externe Suchdienste
// ------------------------------------------------------------
function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-zäöüß-]+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
}

/**
 * Baut einen Suchbegriff für externe Dienste ausschließlich aus der Positivliste
 * (allowedQueryTerms = Themen, allowedPlaces = öffentliche Orte). Alles andere –
 * Namen, Einrichtungen, Adressen, Hausnummern, Einsatzdetails – fällt weg.
 * Ohne mindestens ein Themenwort wird "" geliefert (= nicht suchen).
 */
export function buildSafeQuery(text, cfg = DEFAULT_WEB_CONFIG) {
  const topics = new Set((cfg.allowedQueryTerms || []).map((t) => String(t).toLowerCase()));
  const places = new Set((cfg.allowedPlaces || []).map((t) => String(t).toLowerCase()));
  const kept = [];
  let hasTopic = false;
  for (const tok of tokenize(text)) {
    if (topics.has(tok)) { hasTopic = true; if (!kept.includes(tok)) kept.push(tok); }
    else if (places.has(tok) && !kept.includes(tok)) kept.push(tok);
  }
  return hasTopic ? kept.slice(0, 8).join(" ") : "";
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

function matchesDomain(url, domain) {
  const host = hostOf(url);
  const d = String(domain || "").toLowerCase();
  return !!d && (host === d || host.endsWith("." + d));
}

// ------------------------------------------------------------
// Provider
// ------------------------------------------------------------
async function providerSearch(query, cfg) {
  if (cfg.provider === "searxng") {
    const url = `${cfg.searxngUrl.replace(/\/$/, "")}/search?q=${encodeURIComponent(query)}&format=json&language=de`;
    const data = await fetchJson(url, {}, cfg.timeoutMs);
    return (data.results || []).slice(0, cfg.maxResults).map((r) => ({
      title: r.title || "", url: r.url || "", content: r.content || ""
    }));
  }
  if (!cfg.ollamaApiKey) throw new Error("Kein Ollama-API-Key konfiguriert");
  const data = await fetchJson(`${OLLAMA_CLOUD}/web_search`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.ollamaApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, max_results: cfg.maxResults })
  }, cfg.timeoutMs);
  return (data.results || []).map((r) => ({
    title: r.title || "", url: r.url || "", content: r.content || ""
  }));
}

async function providerFetch(url, cfg) {
  if (cfg.provider === "ollama" && cfg.ollamaApiKey) {
    const data = await fetchJson(`${OLLAMA_CLOUD}/web_fetch`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.ollamaApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url })
    }, cfg.timeoutMs);
    return { title: data.title || url, url, content: data.content || "" };
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(cfg.timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status} bei ${url}`);
  const html = await res.text();
  const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || url;
  return { title: title.trim(), url, content: htmlToText(html) };
}

// ------------------------------------------------------------
// 1. Vorrangige Quellen
// ------------------------------------------------------------
export function matchPrioritySources(question, cfg = DEFAULT_WEB_CONFIG) {
  const q = String(question || "").toLowerCase();
  return cfg.sources
    .filter((s) => s && s.enabled !== false)
    .filter((s) => (s.keywords || []).some((kw) => q.includes(String(kw).toLowerCase())))
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

/**
 * Suchbegriff für eine vorrangige Quelle: NUR die getroffenen Stichwörter der Quelle
 * + konfigurierte Region – die Frage selbst verlässt das System nicht.
 */
export function buildSourceQuery(source, question, cfg) {
  const q = String(question || "").toLowerCase();
  const hits = (source.keywords || []).filter((kw) => q.includes(String(kw).toLowerCase()));
  return [...new Set(hits), cfg.searchRegion || ""].join(" ").trim();
}

async function querySource(source, question, cfg) {
  if (source.type === "fetch" && source.url) {
    const page = await providerFetch(source.url, cfg);
    return [page];
  }
  if (source.type === "site" && source.domain) {
    const hits = await providerSearch(`${buildSourceQuery(source, question, cfg)} site:${source.domain}`, cfg);
    // Ergebnisse strikt auf die Domain filtern (falls der Provider "site:" ignoriert)
    return hits.filter((h) => matchesDomain(h.url, source.domain));
  }
  return [];
}

// ------------------------------------------------------------
// 2. Modell entscheidet über zusätzliche Suchanfragen
// ------------------------------------------------------------
const SEARCH_TOOL = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "Sucht aktuelle, öffentliche Informationen im Internet. Nur verwenden, wenn die Frage " +
      "Wissen braucht, das nicht im Einsatzkontext oder der Wissensbasis steht (z.B. Wetter, " +
      "Pegel, Verkehr, Kontaktdaten von Firmen/Behörden, aktuelle Meldungen). " +
      "NIEMALS Namen, Telefonnummern oder Adressen von Privatpersonen oder Einsatzdetails suchen.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Kurzer Suchbegriff auf Deutsch" } },
      required: ["query"]
    }
  }
};

async function llmDecideQueries(question, knowledgeHint, cfg) {
  const taskCfg = (await getTaskConfig("situation-question"));
  const body = {
    model: taskCfg.model,
    stream: false,
    think: false, // kurze Entscheidung; der Denkmodus der Aufgabe gilt erst für die Antwort selbst
    tools: [SEARCH_TOOL],
    options: { ...runnerOptions(taskCfg), temperature: 0, num_predict: 200 },
    messages: [
      {
        role: "system",
        content:
          "Du entscheidest nur, ob für die Frage eine Websuche nötig ist. " +
          "Wenn ja, rufe web_search mit höchstens 2 kurzen Suchbegriffen auf. " +
          "Wenn die vorhandenen Informationen reichen, antworte nur mit 'KEINE'."
      },
      {
        role: "user",
        content: `Frage: ${question}\n\nVorhandene Informationen (Auszug):\n${String(knowledgeHint || "").slice(0, 1500) || "(keine)"}`
      }
    ]
  };
  // Ollama-Server der Aufgabe „situation-question“ (Adminpanel), sonst lokal
  const data = await fetchJson(`${taskCfg.baseUrl || CONFIG.llmBaseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }, Math.max(taskCfg.timeout || 60000, 60000));

  const calls = data?.message?.tool_calls || [];
  return calls
    .filter((c) => c?.function?.name === "web_search")
    .map((c) => String(c.function.arguments?.query || "").trim())
    .filter(Boolean)
    .slice(0, 2);
}

// ------------------------------------------------------------
// 3. Hauptfunktion
// ------------------------------------------------------------
/**
 * @param {string} question
 * @param {object} [opts]
 * @param {string} [opts.knowledgeHint] - bereits vorhandener RAG-Kontext (für die Entscheidung)
 * @returns {Promise<{context:string, sources:Array, results:Array, used:boolean}>}
 */
export async function getWebContext(question, { knowledgeHint = "", readConfig=getWebConfig } = {}) {
  const empty = { context: "", sources: [], results: [], used: false };
  const cfg = await readConfig();
  if (!cfg.enabled) return empty;

  const results = [];
  const seen = new Set();
  const add = (hit, meta) => {
    if (!hit?.url || seen.has(hit.url)) return;
    seen.add(hit.url);
    const zeitgebunden = meta.zeitgebunden === true
      || isZeitgebunden(question, cfg)
      || isZeitgebunden(hit.title, cfg);
    results.push({
      title: hit.title || hit.url,
      url: hit.url,
      content: String(hit.content || "").slice(0, cfg.maxFetchChars),
      sourceId: meta.sourceId,
      sourceName: meta.sourceName,
      priority: meta.priority,
      zeitgebunden,
      retrievedAt: new Date().toISOString()
    });
  };

  // 1. Vorrangige Quellen
  const prio = matchPrioritySources(question, cfg);
  for (const src of prio) {
    try {
      const hits = await querySource(src, question, cfg);
      hits.slice(0, 2).forEach((h) => add(h, {
        sourceId: src.id, sourceName: src.name, priority: src.priority ?? 100,
        zeitgebunden: src.zeitgebunden === true
      }));
    } catch (err) {
      logDebug("Web: vorrangige Quelle nicht erreichbar", { source: src.id, error: String(err) });
    }
  }

  // 2. Allgemeine Suche
  if (cfg.decision !== "sources_only") {
    let queries = [];
    try {
      queries = cfg.decision === "always"
        ? [question]
        : await llmDecideQueries(question, knowledgeHint, cfg);
      // Auch Suchbegriffe des Modells nur über die Positivliste – die Tool-Beschreibung allein ist kein Schutz
      queries = [...new Set(queries.map((q) => buildSafeQuery(q, cfg)).filter(Boolean))];
      if (!queries.length) logDebug("Web: kein zulässiger Suchbegriff (Positivliste) – keine allgemeine Suche");
    } catch (err) {
      logDebug("Web: Tool-Entscheidung fehlgeschlagen", { error: String(err) });
    }
    for (const q of queries) {
      try {
        const hits = await providerSearch(q, cfg);
        hits.forEach((h) => add(h, { sourceId: "web", sourceName: hostOf(h.url), priority: 100 }));
      } catch (err) {
        logDebug("Web: Suche fehlgeschlagen (offline?)", { query: q, error: String(err) });
        break;
      }
    }
  }

  if (!results.length) return empty;

  // Kontextblock bauen (vorrangige Quellen zuerst, Gesamtlänge begrenzt)
  results.sort((a, b) => a.priority - b.priority);
  let context = "AKTUELLE WEBINFORMATIONEN (Quelle immer nennen; bei Widerspruch zur Wissensbasis darauf hinweisen):\n";
  // Nur Ergebnisse, die tatsächlich im Kontext des Modells landen, werden zurückgegeben
  // (Quellenanzeige) und später bei "Hilfreich" gespeichert.
  const used = [];
  for (const r of results) {
    const block = `[W${used.length + 1}] ${r.title} (${r.url}, abgerufen ${r.retrievedAt.slice(0, 16).replace("T", " ")})` +
      `${r.zeitgebunden ? " [zeitgebunden]" : ""}\n${r.content.slice(0, 1200)}\n\n`;
    if (context.length + block.length > cfg.maxContextChars) break;
    context += block;
    // Gespeichert wird genau der Ausschnitt, den das Modell gesehen hat
    used.push({ ...r, content: r.content.slice(0, 1200) });
  }
  if (!used.length) return empty;

  logInfo("Web: Kontext erstellt", {
    prioritySources: prio.map((s) => s.id),
    results: used.length,
    verworfen: results.length - used.length,
    zeitgebunden: used.filter((r) => r.zeitgebunden).length
  });

  return {
    context,
    used: true,
    results: used,
    sources: used.map((r) => ({
      type: "web",
      fileName: r.title,
      url: r.url,
      relevance: r.priority < 100 ? 90 : 70,
      zeitgebunden: r.zeitgebunden,
      preview: r.sourceName
    }))
  };
}

export { htmlToText as _htmlToText };
