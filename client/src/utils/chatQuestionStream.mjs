// A partial answer is never a completed conversation turn. Only failures
// before the first token may trigger the JSON fallback.
export async function readQuestionStream(body, { signal, onText = () => {} } = {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullAnswer = "";
  let currentEvent = null;
  let receivedToken = false;
  const interrupted = () => ({ error: "Antwort wurde unterbrochen. Bitte erneut versuchen." });

  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      let tokensInChunk = false;
      for (const line of lines) {
        if (line.startsWith("event: ")) {
          currentEvent = line.slice(7).trim();
        } else if (line.startsWith("data: ")) {
          let data;
          try { data = JSON.parse(line.slice(6)); } catch {
            currentEvent = null;
            continue;
          }
          if (currentEvent === "token" && typeof data?.t === "string" && data.t.length) {
            receivedToken = true;
            fullAnswer += data.t;
            tokensInChunk = true;
          } else if (currentEvent === "done" && data && typeof data === "object") {
            return { ok: true, ...data };
          } else if (currentEvent === "error") {
            return { error: data?.message || "Stream-Fehler" };
          }
          currentEvent = null;
        }
      }
      if (tokensInChunk) await onText(fullAnswer);
    }
    if (receivedToken) return interrupted();
    throw new Error("SSE-Stream lieferte keine Events");
  } catch (error) {
    if (signal?.aborted) throw error;
    if (receivedToken) return interrupted();
    throw error;
  } finally {
    // Release the connection even if the terminal SSE event arrived before EOF.
    // Avoid waiting for a remote stream to close.
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
