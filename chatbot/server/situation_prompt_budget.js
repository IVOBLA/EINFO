// Platz im Prompt des Lage-Chats. Ist der Prompt länger als die Context Size, kürzt Ollama ihn ohne Meldung. ESAS rechnet
// deshalb vorher und kürzt selbst: zuerst die Wissensbasis, dann den ältesten Verlauf, zuletzt die Einsatzdaten.
import { normalizeChatHistory } from "./chat_history.js";
import { NO_KNOWLEDGE_HIT, NO_OPERATIONAL_DATA, buildSituationQuestionPrompt } from "./prompts.js";

const CHARS_PER_TOKEN = 3; // vorsichtig gerechnet, deutscher Text liegt meist darüber
const RESERVE_TOKENS = 500, DEFAULT_CTX = 8192;
const KNOWLEDGE_MIN = 4000, HISTORY_NOTE = 320;
export const OPERATIONAL_MIN = 2500;
const cut = (text, max) => text.length <= max ? text : max > 40 ? text.slice(0, max - 16) + "\n... (gekürzt)" : "";
const historyChars = history => history.length ? HISTORY_NOTE + history.reduce((sum, turn) => sum + turn.question.length + turn.answer.length, 0) : 0;

export const promptCharLimit = ({ numCtx, maxTokens }) =>
  Math.max(0, ((Number.isFinite(numCtx) && numCtx > 0 ? numCtx : DEFAULT_CTX) - (Number.isFinite(maxTokens) ? maxTokens : 0) - RESERVE_TOKENS) * CHARS_PER_TOKEN);

/**
 * @param {object} input templateChars: feste Vorlage samt Rolle und Regeln; blocks: Geo, Wetter, Pegel, Web, KI-Gedächtnis;
 *   buildOperational(maxChars): Einsatzdaten in höchstens dieser Länge, null ohne Einsatzdaten (Modus GEO und Allgemein)
 */
export function fitSituationPrompt({ numCtx, maxTokens, templateChars, question, history, knowledge = "", blocks = "", operationalMaxChars, buildOperational = null }) {
  const limit = promptCharLimit({ numCtx, maxTokens });
  let turns = normalizeChatHistory(history, Number.isFinite(numCtx) ? numCtx : undefined);
  const free = () => limit - templateChars - question.length - historyChars(turns) - knowledge.length - blocks.length;
  let operational = buildOperational ? buildOperational(operationalMaxChars) : "";
  const wanted = operational.length;
  if (free() < wanted) knowledge = cut(knowledge, KNOWLEDGE_MIN);
  while (free() < wanted && turns.length) turns = turns.slice(1);
  if (buildOperational && free() < wanted) {
    // Sehr kleine Context Size: Einsatzdaten gehen der Wissensbasis und den übrigen Blöcken vor.
    if (free() < OPERATIONAL_MIN) knowledge = cut(knowledge, Math.max(0, knowledge.length - (OPERATIONAL_MIN - free())));
    if (free() < OPERATIONAL_MIN) blocks = cut(blocks, Math.max(0, blocks.length - (OPERATIONAL_MIN - free())));
    operational = cut(buildOperational(Math.max(0, free())), Math.max(0, free()));
  } else if (!buildOperational && free() < 0) {
    knowledge = cut(knowledge, Math.max(0, knowledge.length + free()));
    blocks = cut(blocks, Math.max(0, blocks.length + free()));
  }
  return { limit, history: turns, knowledge, blocks, operational,
    sizes: { limit, template: templateChars, question: question.length, history: historyChars(turns), knowledge: knowledge.length, blocks: blocks.length, operational: operational.length } };
}

export const KNOWLEDGE_HEADING = "FACHLICHES WISSEN (Knowledge-Base):\n";
export const knowledgeSection = context => KNOWLEDGE_HEADING + (context || NO_KNOWLEDGE_HIT);

/**
 * Systemprompt des Lage-Chats, im Betrieb und im KI-Benchmark.
 * @param {object} input task: Einstellungen „Situation-Question“; buildOperational: null im Modus „Allgemein“
 */
export async function assembleSituationPrompt({ role, question, history, task, knowledge = "", blocks = "", buildOperational = null }, snapshot) {
  const rag = task.rag ?? {}, totalMaxChars = rag.totalMaxChars ?? 12000, empty = { role, operationalData: "", ragContext: "" };
  const fitted = fitSituationPrompt({ numCtx: task.numCtx, maxTokens: task.maxTokens, templateChars: (await buildSituationQuestionPrompt(empty, snapshot)).length,
    question, history, knowledge, blocks: blocks.slice(0, totalMaxChars), operationalMaxChars: rag.operationalMaxChars ?? 12000, buildOperational });
  const usedKnowledge = fitted.knowledge.slice(0, Math.max(0, totalMaxChars - fitted.blocks.length));
  const systemPrompt = await buildSituationQuestionPrompt({ ...empty, operationalData: buildOperational ? fitted.operational : NO_OPERATIONAL_DATA,
    ragContext: [fitted.blocks, usedKnowledge].filter(part => part.trim()).join("\n\n") }, snapshot);
  return { systemPrompt, history: fitted.history, knowledge: usedKnowledge, sizes: fitted.sizes };
}
