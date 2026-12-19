// fetch bricht nach 300 s ohne Antwort von selbst ab (UND_ERR_HEADERS_TIMEOUT), auch wenn die KI-Aufgabe im Adminpanel
// ein längeres Timeout hat. Ohne Streaming antwortet Ollama aber erst, wenn der ganze Text fertig ist – ebenso der
// Chatbot auf einen Simulationsschritt. Dieser Dispatcher wartet beliebig lange auf den Beginn der Antwort;
// das Zeitlimit setzt allein der Aufrufer.
let dispatcher;

/**
 * Für lange KI-Anfragen: fetch(url, { ..., dispatcher: longWaitDispatcher() })
 * @returns {object|undefined} undefined = Node bietet die Klasse nicht an, dann gilt weiter die 300-s-Grenze
 */
export function longWaitDispatcher() {
  if (!dispatcher) {
    void globalThis.Headers; // lädt das in Node eingebaute undici und damit dessen globalen Dispatcher
    const Agent = globalThis[Symbol.for("undici.globalDispatcher.1")]?.constructor;
    if (Agent) dispatcher = new Agent({ headersTimeout: 0 });
  }
  return dispatcher;
}
