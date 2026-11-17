import { useEffect, useState } from "react";

// Gemeinsamer Verfügbarkeits-Check für den Chatbot-Server.
// - EIN Poller für alle Komponenten (Modul-Singleton), egal wie viele den Hook nutzen
// - Fragt nur den Haupt-Server (/api/chatbot/available), nie den Chatbot selbst
// - Chatbot-Endpunkte (/api/sim, /api/situation, /api/llm, /api/events) werden
//   von den Komponenten nur aufgerufen, wenn available === true
const POLL_MS = 10000;

let available = false;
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
