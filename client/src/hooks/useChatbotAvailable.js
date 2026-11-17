import { useEffect, useState } from "react";

// Gemeinsamer Verfügbarkeits-Check für den Chatbot-Server.
// - EIN Poller für alle Komponenten (Modul-Singleton), egal wie viele den Hook nutzen
// - Fragt nur den Haupt-Server (/api/chatbot/available), nie den Chatbot selbst
// - Chatbot-Endpunkte (/api/sim, /api/situation, /api/llm, /api/events) werden
//   von den Komponenten nur aufgerufen, wenn available === true
const POLL_MS = 10000;
// Hysterese: erst nach N Fehlschlägen in Folge als "nicht verfügbar" werten.
// Ein einzelner Timeout (z.B. Health-Check unter GPU-Last) soll keine
// SSE-Verbindungen schließen und keine Komponenten neu laden.
const FAILS_BEFORE_UNAVAILABLE = 2;

let available = false;
let failCount = 0;
let timer = null;
const listeners = new Set();

async function check() {
  let next = false;
  try {
    const res = await fetch("/api/chatbot/available", { credentials: "include", cache: "no-store" });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      next = data?.ready === true;
    }
  } catch {
    next = false;
  }
  if (next) {
    failCount = 0;
  } else {
    failCount += 1;
    // Initial (noch nie verfügbar) sofort false lassen; sonst erst nach N Fehlschlägen
    if (available && failCount < FAILS_BEFORE_UNAVAILABLE) return;
  }
  if (next !== available) {
    available = next;
    listeners.forEach((fn) => fn(available));
  }
}

function subscribe(fn) {
  listeners.add(fn);
  if (!timer) {
    void check();
    timer = setInterval(check, POLL_MS);
  }
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export default function useChatbotAvailable() {
  const [value, setValue] = useState(available);
  useEffect(() => {
    setValue(available);
    return subscribe(setValue);
  }, []);
  return value;
}
