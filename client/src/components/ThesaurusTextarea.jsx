// client/src/components/ThesaurusTextarea.jsx
//
// Drop-in-Ersatz fuer <textarea>: schlaegt waehrend des Tippens Langtexte /
// Textbausteine aus dem Thesaurus vor.
//   Tab          -> obersten (bzw. mit Pfeiltasten gewaehlten) Vorschlag uebernehmen
//   Pfeil auf/ab -> Vorschlag wechseln, danach auch Enter = uebernehmen
//   Esc          -> Vorschlaege schliessen
//   Klick        -> Vorschlag uebernehmen
// Ohne Vorschlaege verhaelt sich das Feld exakt wie ein normales Textarea.
//
// Optional (prop `speech`): Mikrofon-Button fuer Spracheingabe (Browser lokal und/oder Whisper,
// pro Rolle im Adminpanel freigegeben). Der erkannte Text wird an der Cursorposition eingefuegt.

import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { applySuggestion, loadThesaurus, suggest, tokenBeforeCaret } from "../utils/thesaurus.js";
import useSpeechInput, { useSpeechConfig } from "../hooks/useSpeechInput.js";
import useAudioFileJob from "../hooks/useAudioFileJob.js";
import { AudioFileButton, AudioFilePanel } from "./AudioFileImport.jsx";

const ThesaurusTextarea = forwardRef(function ThesaurusTextarea(
  { value, onChange, onKeyDown, onBlur, readOnly, speech = false, ...rest },
  forwardedRef
) {
  const innerRef = useRef(null);
  const [entries, setEntries] = useState([]);
  const [state, setState] = useState({ items: [], start: 0, caret: 0 });
  const [active, setActive] = useState(0);
  const [navigated, setNavigated] = useState(false);

  useEffect(() => { let alive = true; loadThesaurus().then((e) => alive && setEntries(e)); return () => { alive = false; }; }, []);

  const setRefs = useCallback((node) => {
    innerRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);

  const [interim, setInterim] = useState("");

  // Erkannten Text an der Cursorposition einfuegen (mit Leerzeichen/Zeilenumbruch-Logik)
  const insertSpoken = (text) => {
    const el = innerRef.current;
    if (!el || !text) return;
    const cur = el.value;
    const pos = Math.min(el.selectionStart ?? cur.length, cur.length);
    const end = Math.min(el.selectionEnd ?? pos, cur.length);
    const prev = cur[pos - 1];
    const sep = pos > 0 && prev !== " " && prev !== "\n" ? " " : "";
    const next = cur.slice(0, pos) + sep + text + cur.slice(end);
    const caret = pos + sep.length + text.length;
    onChange?.({ target: { name: el.name, value: next } });
    requestAnimationFrame(() => { el.setSelectionRange(caret, caret); });
  };

  const mic = useSpeechInput({ onText: insertSpoken, onInterim: setInterim });
  const showMic = speech && !readOnly && mic.available;
  const speechCfg = useSpeechConfig();
  const showAudio = speech && !readOnly && !!speechCfg?.filesReady;
  const audio = useAudioFileJob({ maxMB: speechCfg?.filesMaxMB || 50, enabled: showAudio });

  const close = () => { setState({ items: [], start: 0, caret: 0 }); setActive(0); setNavigated(false); };

  const refresh = (el) => {
    if (readOnly || !entries.length || !el) return close();
    const caret = el.selectionStart;
    if (caret !== el.selectionEnd) return close();
    const tk = tokenBeforeCaret(el.value, caret);
    const items = tk ? suggest(entries, tk.token) : [];
    if (!items.length) return close();
    setState({ items, start: tk.start, caret });
    setActive(0);
    setNavigated(false);
  };

  const accept = (entry) => {
    const el = innerRef.current;
    if (!el || !entry) return;
    const { value: next, caret } = applySuggestion(el.value, state.start, state.caret, entry.text);
    // kompatibel zu bestehenden onChange-Handlern, die nur e.target.value lesen
    onChange?.({ target: { name: el.name, value: next } });
    close();
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret, caret); });
  };

  const handleChange = (e) => { onChange?.(e); refresh(e.target); };

  const handleKeyDown = (e) => {
    const open = state.items.length > 0;
    if (open) {
      if (e.key === "ArrowDown") { e.preventDefault(); setNavigated(true); setActive((i) => (i + 1) % state.items.length); return; }
      if (e.key === "ArrowUp")   { e.preventDefault(); setNavigated(true); setActive((i) => (i - 1 + state.items.length) % state.items.length); return; }
      if (e.key === "Tab" || (e.key === "Enter" && navigated)) { e.preventDefault(); accept(state.items[active]); return; }
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
    }
    onKeyDown?.(e);
  };

  return (
    <>
    <div className="relative w-full">
      {(showMic || showAudio) && (
        <div className="absolute -top-7 right-0 z-10 flex items-center gap-1">
          {showAudio && <AudioFileButton audio={audio} />}
          {showMic && (
        <button
          type="button"
          onClick={() => (mic.state === "idle" ? mic.start() : mic.stop())}
          disabled={mic.state === "processing"}
          aria-pressed={mic.state === "listening"}
          title={mic.state === "listening" ? "Aufnahme beenden" : mic.state === "processing" ? "Wird erkannt …" : "Spracheingabe starten"}
          className={`flex items-center gap-1 rounded border px-2 py-0.5 text-xs ${
            mic.state === "listening" ? "bg-red-600 text-white border-red-700 animate-pulse"
              : mic.state === "processing" ? "bg-amber-100 border-amber-400 text-amber-900"
              : "bg-white border-gray-300 text-gray-700 hover:bg-gray-100"}`}
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" /></svg>
          {mic.state === "listening" ? "Stopp" : mic.state === "processing" ? "Erkenne …" : "Sprechen"}
        </button>
          )}
        </div>
      )}
      <textarea
        {...rest}
        ref={setRefs}
        value={value}
        readOnly={readOnly}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={(e) => { setTimeout(close, 120); onBlur?.(e); }}
      />
      {state.items.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-2 right-2 -bottom-1 translate-y-full z-30 bg-white border border-gray-300 rounded shadow-lg text-sm max-h-56 overflow-auto"
        >
          {state.items.map((it, i) => (
            <li
              key={`${it.kurz}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(ev) => { ev.preventDefault(); accept(it); }}
              className={`px-2 py-1 cursor-pointer flex gap-2 ${i === active ? "bg-blue-100" : "hover:bg-gray-100"}`}
            >
              <span className="font-mono text-gray-600 shrink-0">{it.kurz}</span>
              <span className="truncate">{it.text}</span>
            </li>
          ))}
          <li className="px-2 py-0.5 text-[11px] text-gray-500 border-t bg-gray-50">Tab = übernehmen · ↑↓ wählen · Esc schließen</li>
        </ul>
      )}
    </div>
      {showAudio && <AudioFilePanel audio={audio} onInsert={insertSpoken} />}
      {showMic && (interim || mic.error) && (
        <div className={`mt-1 text-xs ${mic.error ? "text-red-700" : "text-gray-500 italic"}`} role="status">
          {mic.error ? <>{mic.error} <button type="button" className="underline" onClick={mic.clearError}>ok</button></> : interim}
        </div>
      )}
    </>
  );
});

export default ThesaurusTextarea;
