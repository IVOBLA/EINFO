import {createOperationalWorkerLink} from "../../../server/utils/operationalFetcherLink.mjs";
import {isWorkerConfigRequest} from "../../../server/utils/workerConfig.mjs";
const curatedMemory=req=>isWorkerConfigRequest(req,process.env.EINFO_INTERNAL_SERVICE_TOKEN)&&Array.isArray(req.body?.curatedMemory)?req.body.curatedMemory:[];
// Einsatzdaten nur vom Hauptserver annehmen: Er hat die Leserechte des Fragenden bereits angewendet.
const operationalData=req=>isWorkerConfigRequest(req,process.env.EINFO_INTERNAL_SERVICE_TOKEN)&&req.body?.operational&&typeof req.body.operational==="object"?req.body.operational:null;
import { normalizeChatHistory, contextualChatQuestions } from "../chat_history.js";

const ANALYSIS_RUNNING="Die KI-Analyse läuft gerade. Zählungen und Listen beantwortet ESAS auch jetzt, diese Frage braucht das KI-Modell. Bitte nach der Analyse noch einmal senden.";

async function archiveAnswer(req,question,answer){
  const ctx=req.body?.archiveContext;
  if(!ctx||!isWorkerConfigRequest(req,process.env.EINFO_INTERNAL_SERVICE_TOKEN))return null;
  try{
    const {scope,...identity}=ctx;
    await createOperationalWorkerLink()("chatbot-conversation",{...identity,question,answer},scope);
    return null;
  }catch{return "Antwort konnte nicht im Einsatzarchiv gespeichert werden.";}
}

// Direkte Antworten brauchen kein Modell und kommen deshalb vor der Prüfung auf eine laufende KI-Analyse.
async function directAnswer(req, answerFromDatabase) {
  const { question, history, mode, context } = req.body || {}, role = req.body?.role ?? req.query?.role, operational = operationalData(req);
  if (!answerFromDatabase || !operational || typeof question !== "string" || !question || typeof role !== "string" || !role) return null;
  const answer = await answerFromDatabase(question, role, { operational, mode: mode || null, history });
  return answer && { ...answer, context: context || "aufgabenboard" };
}

export function createSituationQuestionHandler({ answerQuestion, answerFromDatabase, logError, isAnalysisInProgress }) {
  return async (req, res) => {
    try {
      const direct = await directAnswer(req, answerFromDatabase);
      if (direct) {
        const archiveWarning = await archiveAnswer(req, direct.question, direct.answer);
        return res.json({ ok: true, ...direct, ...(archiveWarning ? { archiveWarning } : {}) });
      }
      // Prüfe ob KI-Analyse läuft (LLM-Lock)
      if (isAnalysisInProgress && isAnalysisInProgress()) {
        return res.status(503).json({
          ok: false,
          error: ANALYSIS_RUNNING,
          analysisInProgress: true
        });
      }

      const body = req.body || {};
      const question = body.question;
      const role = body.role ?? req.query?.role;
      const context = body.context;
      const contentType = req.headers?.["content-type"];
      const bodyKeys = body ? Object.keys(body) : [];

      if (process.env.DEBUG_SITUATION === "1" || !question) {
        console.log(
          `[Situation Question] content-type=${contentType} bodyKeys=${bodyKeys.join(",")}`
        );
      }

      if (!question) {
        return res.status(400).json({
          ok: false,
          error: "question fehlt",
          debug: {
            bodyType: typeof req.body,
            bodyKeys,
            hasQuestion: "question" in body,
            contentType,
          },
        });
      }

      if (!role) {
        return res.status(400).json({ ok: false, error: "role fehlt" });
      }

      // bbox aus Request (optional, überschreibt scenario_config bbox)
      const requestBbox = Array.isArray(body.bbox) && body.bbox.length === 4
        ? body.bbox
        : null;

      const mode = body.mode || null; // "lage"|"geo"|"allgemein"|null
      const answer = await answerQuestion(question, role, context || "aufgabenboard", requestBbox, { mode, history: normalizeChatHistory(body.history), curatedMemory:curatedMemory(req), operational:operationalData(req) });

      if (answer.error) {
        return res.status(answer.isActive === false ? 503 : 500).json({
          ok: false,
          ...answer,
        });
      }

      const archiveWarning=await archiveAnswer(req,question,answer.answer);
      return res.json({ ok: true, ...answer,...(archiveWarning?{archiveWarning}:{}) });
    } catch (err) {
      logError("Situationsfrage Fehler", { error: String(err) });
      return res.status(500).json({ ok: false, error: String(err) });
    }
  };
}

/**
 * SSE-Streaming endpoint for situation questions.
 * Events: meta, token, done, error
 */
export function createSituationQuestionStreamHandler({ answerQuestion, answerFromDatabase, logError, isAnalysisInProgress }) {
  return async (req, res) => {
    const body = req.body || {};
    const question = body.question;
    const role = body.role ?? req.query?.role;
    const context = body.context;

    // Validate BEFORE setting SSE headers (so errors are normal JSON)
    let direct = null;
    try { direct = await directAnswer(req, answerFromDatabase); }
    catch (err) { logError("Direkte Antwort fehlgeschlagen", { error: String(err) }); }
    if (!direct && isAnalysisInProgress && isAnalysisInProgress()) {
      return res.status(503).json({
        ok: false,
        error: ANALYSIS_RUNNING,
        analysisInProgress: true
      });
    }

    if (!question) {
      return res.status(400).json({ ok: false, error: "question fehlt" });
    }

    if (!role) {
      return res.status(400).json({ ok: false, error: "role fehlt" });
    }

    // bbox aus Request (optional)
    const requestBbox = Array.isArray(body.bbox) && body.bbox.length === 4
      ? body.bbox
      : null;

    const mode = body.mode || null; // "lage"|"geo"|"allgemein"|null

    // Set SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    // Disable Nagle algorithm so each token-SSE event is sent immediately
    // Without this, TCP may buffer small writes (~50-100 bytes per token)
    // and deliver them in batches instead of one-by-one
    res.socket?.setNoDelay?.(true);

    const taskType = "situation-question";
    const questionId = `q_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    let clientDisconnected = false;
    // IncomingMessage closes when the POST body has been consumed, not when
    // the browser disconnects. Observe the streaming response instead.
    res.on("close", () => { clientDisconnected = true; });

    function sendSSE(event, data) {
      if (clientDisconnected || res.destroyed || res.writableEnded) return;
      try {
        const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        res.write(payload);
        // Force Node.js to flush the write buffer to the TCP socket immediately.
        // Without this, small SSE events (~50-100 bytes) can be held in the
        // internal stream buffer and only reach the proxy/client in batches.
        if (typeof res.flush === "function") {
          res.flush();
        } else if (res.socket && !res.socket.destroyed) {
          // No compression middleware → uncork triggers immediate socket write
          res.socket.uncork?.();
        }
      } catch {
        // Client disconnected
      }
    }

    // Send meta event
    sendSSE("meta", { questionId, role, taskType });

    try {
      if (direct) sendSSE("token", { t: direct.answer });
      const result = direct ?? await answerQuestion(question, role, context || "aufgabenboard", requestBbox, {
        mode,
        history: normalizeChatHistory(body.history),
        curatedMemory:curatedMemory(req),
        operational:operationalData(req),
        onToken: (token) => sendSSE("token", { t: token })
      });

      if (result.error) {
        sendSSE("error", { message: result.error, details: result.details });
      } else {
        const archiveWarning=await archiveAnswer(req,question,result.answer);
        sendSSE("done", {
          ...(archiveWarning?{archiveWarning}:{}),
          questionId: result.questionId || questionId,
          question: result.question,
          answer: result.answer,
          sources: result.sources,
          confidence: result.confidence,
          timestamp: result.timestamp,
          role: result.role,
          ragUsed: result.ragUsed,
          ...(result.direct ? { direct: true } : {})
        });
      }
    } catch (err) {
      logError("Situationsfrage Stream Fehler", { error: String(err) });
      sendSSE("error", { message: String(err) });
    }

    if (!clientDisconnected && !res.destroyed && !res.writableEnded) res.end();
  };
}

/**
 * Detect-Mode endpoint: prüft ob eine Frage Geo-Kontext hat.
 * POST body: { question }
 * Response: { ok: true, hasGeoContext: boolean, suggestedMode: "geo"|"lage" }
 */
export function createSituationQuestionDetectModeHandler({ isGeoQuestion }) {
  return async (req, res) => {
    try {
      const body = req.body || {};
      const question = body.question;

      if (!question || typeof question !== "string" || !question.trim()) {
        return res.json({ ok: true, hasGeoContext: false, suggestedMode: "lage" });
      }

      const geo = isGeoQuestion(contextualChatQuestions(question.trim(), body.history));
      return res.json({
        ok: true,
        hasGeoContext: geo,
        suggestedMode: geo ? "geo" : "lage"
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: String(err) });
    }
  };
}
