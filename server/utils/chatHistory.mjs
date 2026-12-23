// Gesprächsverlauf ist Request-Kontext, kein globaler Speicher und keine Wissensquelle.
const MAX_TURNS = 8;
const MAX_CHARS = 6000;
const MAX_MESSAGE_CHARS = 3000;

export function normalizeChatHistory(history, maxChars = MAX_CHARS) {
  if (!Array.isArray(history)) return [];
  let remaining = Math.max(0, Math.min(MAX_CHARS, maxChars));
  const result = [];
  for (const turn of history.slice(-MAX_TURNS).reverse()) {
    if (typeof turn?.question !== "string" || typeof turn?.answer !== "string") continue;
    const question = turn.question.trim().slice(0, MAX_MESSAGE_CHARS);
    const answer = turn.answer.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!question || !answer) continue;
    if (question.length + answer.length > remaining) {
      // Keep at least a bounded excerpt of the newest turn, rather than silently
      // forgetting it entirely when a smaller model context is configured.
      if (!result.length && remaining >= 128) {
        const questionLimit = Math.min(question.length, Math.floor(remaining / 2));
        result.unshift({
          question: question.slice(0, questionLimit),
          answer: answer.slice(0, remaining - questionLimit)
        });
      }
      break;
    }
    result.unshift({ question, answer });
    remaining -= question.length + answer.length;
  }
  return result;
}

export function buildChatMessages(systemPrompt, userPrompt, history, numCtx) {
  // Reserve most of the model window for current instructions, live data and answer.
  const budget = Number.isFinite(numCtx) ? Math.min(MAX_CHARS, numCtx) : MAX_CHARS;
  const turns = normalizeChatHistory(history, budget);
  const instruction = turns.length
    ? "\n\nBerücksichtige den bisherigen Gesprächsverlauf bei Folgefragen. Frühere Antworten sind keine verifizierten Quellen; aktuelle Einsatzdaten und aktuelle Quellen haben Vorrang. Bei unklarem Bezug frage nach."
    : "";
  return [
    { role: "system", content: systemPrompt + instruction },
    ...turns.flatMap(({ question, answer }) => [
      { role: "user", content: question },
      { role: "assistant", content: answer }
    ]),
    { role: "user", content: userPrompt }
  ];
}

// Only expand elliptical follow-ups, not self-contained new topics. Use prior
// user questions (never model-generated answers) for retrieval.
const FOLLOW_UP = /^(?:(?:gibt\s+es\s+weitere|welche\s+noch|noch\s+weitere|weitere)(?:\s*\?)?\s*$|(?:im\s+bezirk|in\s+der\s+gemeinde|bezirk|gemeinde)\s+[\p{L}-]+(?:\s+[\p{L}-]+){0,5}[.!?]?\s*$|seite\s+\d+\b|und\b|auch\b|dort\b|dazu\b|davon\b|damit\b|dann\b|was (?:ist|wäre) (?:damit|dort|dazu)\b)|\b(?:dort|dorthin|davon|diese[nmrs]?|jen[emnr]?|letztere[nmrs]?)\b/iu;

export function contextualChatQuestions(question, history) {
  const turns = normalizeChatHistory(history);
  if (!turns.length || typeof question !== "string" || !FOLLOW_UP.test(question.trim())) return [question];
  const previous = [];
  for (const turn of turns.slice(-3).reverse()) {
    previous.unshift(turn.question);
    if (!FOLLOW_UP.test(turn.question)) break;
  }
  return [question, ...previous.reverse()];
}

export function contextualChatQuery(question, history) {
  return typeof question === "string" ? contextualChatQuestions(question, history).join("\n") : question;
}
