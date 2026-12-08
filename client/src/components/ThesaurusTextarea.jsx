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
// Zusaetzlich (im Adminpanel schaltbar, "Texteingabe"):
//   - Wortvorschlaege aus der oesterreichischen Wortliste (nach den Thesaurus-Treffern, ab 3 Buchstaben)
//   - Rechtschreibpruefung des Browsers (spellcheck + lang, Standard de)
//
// Optional (prop `speech`): Mikrofon-Button fuer Spracheingabe (Browser lokal und/oder Whisper,
// pro Rolle im Adminpanel freigegeben). Der erkannte Text wird an der Cursorposition eingefuegt.

import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { acquireLiveSocket } from "../utils/liveSocket.js";
import { applySuggestion, invalidateThesaurus, loadThesaurus, suggest, tokenBeforeCaret } from "../utils/thesaurus.js";
import { loadTextInputConfig, loadWordlist, suggestWords } from "../utils/wordlist.js";
import { fixSpeechCasing } from "../utils/speechCasing.js";
import useSpeechInput, { useSpeechConfig } from "../hooks/useSpeechInput.js";
import { getMicId, listMics, setMicId } from "../utils/micSelect.js";
import useAudioFileJob from "../hooks/useAudioFileJob.js";
import { AudioFileButton, AudioFilePanel, dragHasFiles, isAudioFile } from "./AudioFileImport.jsx";

// Ab diesem Anzeigepegel (≈ -34 dB, entspricht der Signalgrenze im Hook) gilt "Ton erkannt"
const SOUND_LEVEL = 0.43;

const ThesaurusTextarea = forwardRef(function ThesaurusTextarea(
  { value, onChange, onKeyDown, onBlur, readOnly, speech = false, suggestionsInFlow = false, ...rest },
  forwardedRef
) {
  const innerRef = useRef(null);
  const [entries, setEntries] = useState([]);
  const [state, setState] = useState({ items: [], start: 0, caret: 0 });
  const [active, setActive] = useState(0);
  const [navigated, setNavigated] = useState(false);

  useEffect(() => {
    let alive=true;
    const refresh=()=>{if(!document.hidden)loadThesaurus().then(e=>{if(alive)setEntries(e);});};
    refresh();
    let socket;
    acquireLiveSocket().then(lease=>{
      if(!alive){lease.disconnect();return;}
      socket=lease;
      lease.on("thesaurus:changed",()=>{invalidateThesaurus();refresh();});
      lease.on("connect",refresh);
      lease.connect();
    }).catch(()=>{});
    const timer=setInterval(refresh,60000);
    window.addEventListener("focus",refresh);
    return()=>{alive=false;socket?.disconnect();clearInterval(timer);window.removeEventListener("focus",refresh);};
  }, []);

  // Texteingabe-Hilfen (Admin-Schalter) + Wortliste (nur laden, wenn aktiv)
  const [ti, setTi] = useState(null);
  const [wordIndex, setWordIndex] = useState(null);
  useEffect(() => {
    let alive = true;
    loadTextInputConfig().then((c) => {
      if (!alive) return;
      setTi(c);
      if (c?.wordlist && !readOnly) loadWordlist(c.wordlistVersion).then((idx) => alive && setWordIndex(idx));
      else setWordIndex(null);
    });
    return () => { alive = false; };
  }, [readOnly]);
  // Rechtschreibpruefung des Browsers: nur setzen, wenn der Server einen Schalter liefert
  // (sonst Browser-Standard). lang bestimmt das Woerterbuch des Browsers (Firefox: "de" passt zu jedem deutschen).
  const spellProps = ti && typeof ti.spellcheck === "boolean"
    ? { spellCheck: ti.spellcheck && !readOnly, ...(ti.spellcheck ? { lang: ti.lang } : {}) }
    : {};

  // Browser pruefen die Rechtschreibung nur bei Tastatureingabe bzw. beim Fokussieren. Per Diktat oder Audiodatei
  // eingefuegter Text bliebe ungeprueft: kurzes Aus- und Wiedereinschalten von spellcheck stoesst die Pruefung
  // des ganzen Feldes neu an (Fokus, Cursor und Text bleiben unveraendert).
  const recheckSpelling = () => {
    const el = innerRef.current;
    if (!el || !el.spellcheck) return;
    el.spellcheck = false;
    requestAnimationFrame(() => { if (innerRef.current) innerRef.current.spellcheck = true; });
  };

  const setRefs = useCallback((node) => {
    innerRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);

  // ---- Live-Diktat -------------------------------------------------------------
  // Der erkannte Text erscheint sofort im Feld: Zwischenergebnisse (interim) werden als
  // "Live-Segment" an der Cursorposition eingefuegt und bei jedem neuen Ergebnis ersetzt,
  // bis die Aeusserung endgueltig erkannt ist. Danach beginnt das naechste Segment direkt dahinter.
  //
  // valueRef: zuletzt geschriebener Wert. Mehrere Ergebnisse koennen schneller kommen, als React
  // neu rendert – mit el.value wuerde sonst ein Ergebnis das vorige ueberschreiben.
  const valueRef = useRef(value ?? "");
  valueRef.current = value ?? "";
  // liveRef: { start, len, detached } = Position/Laenge des Live-Texts im Feld, null = kein Segment
  const liveRef = useRef(null);

  const emit = (next, caret) => {
    valueRef.current = next;
    const el = innerRef.current;
    onChange?.({ target: { name: el?.name, value: next } });
    requestAnimationFrame(() => { innerRef.current?.setSelectionRange(caret, caret); });
  };

  const writeLive = (rawText, isFinal, { browserSpeech = false } = {}) => {
    const cur = valueRef.current;
    let seg = liveRef.current;
    if (!seg) {
      if (!rawText) return;
      // neues Segment an der Cursorposition (markierter Text wird ersetzt – wie bisher)
      const el = innerRef.current;
      const pos = Math.min(el?.selectionStart ?? cur.length, cur.length);
      const end = Math.max(pos, Math.min(el?.selectionEnd ?? pos, cur.length));
      seg = { start: pos, len: end - pos, detached: false };
    }
    if (seg.detached) {
      // Nutzer hat in den Live-Text hineingetippt: seine Fassung bleibt, diese Aeusserung
      // wird nicht mehr ueberschrieben. Mit dem Endergebnis beginnt das naechste Segment am Cursor.
      liveRef.current = isFinal ? null : seg;
      return;
    }
    const prev = cur[seg.start - 1];
    // Browser-Spracherkennung schreibt Deutsch weitgehend klein: Satzanfang, Hauptwörter (Wortliste) und
    // Stabsfunktionen korrigieren. Whisper/Audiodatei liefern bereits korrekte Schreibung.
    const before = cur.slice(0, seg.start).trimEnd();
    const text = rawText && browserSpeech
      ? fixSpeechCasing(rawText, wordIndex, { sentenceStart: !before || /[.!?:]$/.test(before) })
      : rawText;
    const sep = text && seg.start > 0 && !/\s/.test(prev) ? " " : "";
    const ins = text ? sep + text : "";
    const next = cur.slice(0, seg.start) + ins + cur.slice(seg.start + seg.len);
    const caret = seg.start + ins.length;
    liveRef.current = isFinal
      ? { start: caret, len: 0, detached: false }          // fixiert, naechstes Segment dahinter
      : { start: seg.start, len: ins.length, detached: false };
    if (next !== cur) emit(next, caret);
    // Endgueltig erkannter Text (Diktat, Audiodatei): nach dem Neuzeichnen Rechtschreibung pruefen lassen
    if (isFinal) setTimeout(recheckSpelling, 50);
  };

  // Deutsche Schreibregeln nur bei deutscher Erkennungssprache (Adminpanel „Sprache (Browser)“, Codex-Review)
  const germanBrowserSpeech = () => mic.activeMode === "browser" && /^de\b/i.test(String(speechCfg?.lang || "de"));
  const mic = useSpeechInput({
    onInterim: (t) => writeLive(t, false, { browserSpeech: germanBrowserSpeech() }),
    onText: (t) => writeLive(t, true, { browserSpeech: germanBrowserSpeech() }),
    onEnd: () => { liveRef.current = null; }, // Live-Text bleibt stehen
  });
  // Fertigen Text (z. B. Ergebnis einer Audiodatei) an der Cursorposition einfuegen
  const insertText = (text) => { liveRef.current = null; writeLive(text, true); liveRef.current = null; };
  const showMic = speech && !readOnly && mic.available;
  const speechCfg = useSpeechConfig();
  // Audiodateien: Freigabe der Rolle entscheidet über die Anzeige (auch fertige Ergebnisse bleiben sichtbar,
  // wenn Whisper kurz nicht läuft); neue Dateien nur, wenn der Dienst bereit ist (filesReady).
  const audioAccess = speech && !readOnly && !!(speechCfg?.filesAccess ?? speechCfg?.files);
  const canUploadAudio = audioAccess && !!speechCfg?.filesReady;
  const audio = useAudioFileJob({ maxMB: speechCfg?.filesMaxMB || 50, enabled: audioAccess });
  // Nur mit Freigabe und im bearbeitbaren Feld anzeigen (Codex-Review): ohne Zugriff (z. B. schreibgeschützt
  // nach dem Speichern) bleibt ein fertiges Ergebnis am Server liegen und erscheint beim nächsten Öffnen wieder,
  // statt hier per "Übernehmen" ins Leere zu laufen und verworfen zu werden.
  const showAudio = audioAccess;

  // Drag & Drop einer Audiodatei auf das Feld (z. B. Meldestelle: Funk-Mitschnitt, Sprachmemo)
  const [dropActive, setDropActive] = useState(false);
  const dragDepth = useRef(0);
  const dropProps = audioAccess ? {
    onDragEnter: (e) => { if (!dragHasFiles(e)) return; e.preventDefault(); dragDepth.current += 1; setDropActive(true); },
    onDragOver: (e) => { if (!dragHasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = canUploadAudio && !audio.busy ? "copy" : "none"; },
    onDragLeave: (e) => { if (!dragHasFiles(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropActive(false); },
    onDrop: (e) => {
      if (!dragHasFiles(e)) return; // gezogener Text: normales Verhalten des Textfelds
      e.preventDefault();           // sonst öffnet der Browser die Datei und verlässt die Seite
      dragDepth.current = 0; setDropActive(false);
      const files = Array.from(e.dataTransfer.files || []);
      const file = files.find(isAudioFile);
      if (!file) { audio.setError(files.length ? `„${files[0].name}“ ist keine Audiodatei.` : "Keine Datei erkannt."); return; }
      if (!canUploadAudio) { audio.setError("Whisper-Dienst läuft derzeit nicht – Audiodatei später erneut ablegen."); return; }
      if (audio.busy) { audio.setError("Es wird bereits eine Audiodatei verarbeitet."); return; }
      if (files.length > 1) audio.setError(`Nur eine Datei je Vorgang – verwendet: „${file.name}“.`);
      audio.start(file);
    },
  } : {};

  // Mikrofon-Auswahl (Zahnrad): Liste erst beim Öffnen laden (braucht ggf. Mikrofon-Berechtigung)
  const [micMenu, setMicMenu] = useState(null); // null = zu, sonst { list, id, loading }
  const openMicMenu = async () => {
    if (micMenu) return setMicMenu(null);
    setMicMenu({ list: [], id: getMicId(), loading: true });
    const list = await listMics().catch(() => []);
    setMicMenu((m) => (m ? { ...m, list, loading: false } : m));
  };
  const chooseMic = (id) => { setMicId(id); setMicMenu(null); mic.clearError(); };

  const close = () => { setState({ items: [], start: 0, caret: 0 }); setActive(0); setNavigated(false); };

  const refresh = (el) => {
    if (readOnly || (!entries.length && !wordIndex) || !el) return close();
    const caret = el.selectionStart;
    if (caret !== el.selectionEnd) return close();
    const tk = tokenBeforeCaret(el.value, caret);
    let items = tk && entries.length ? suggest(entries, tk.token) : [];
    // Wortvorschlaege auffuellen (Thesaurus zuerst, insgesamt max. 6)
    if (tk && wordIndex && items.length < 6) {
      const words = suggestWords(wordIndex, tk.token, 6 - items.length, new Set(items.map((x) => x.text)));
      items = items.concat(words.map((w) => ({ kurz: "", text: w, word: true })));
    }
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

  const handleChange = (e) => {
    // Tippt der Nutzer waehrend des Diktats, Live-Segment mitfuehren:
    // geaenderten Bereich ueber gemeinsamen Anfang/Ende von alt/neu bestimmen.
    const seg = liveRef.current;
    if (seg) {
      const old = valueRef.current, nv = e.target.value;
      let p = 0;
      while (p < old.length && p < nv.length && old[p] === nv[p]) p++;
      let s = 0;
      while (s < old.length - p && s < nv.length - p && old[old.length - 1 - s] === nv[nv.length - 1 - s]) s++;
      const changedEnd = old.length - s; // Ende des geaenderten Bereichs im alten Text
      if (changedEnd <= seg.start) seg.start += nv.length - old.length;      // vor dem Live-Text
      else if (p >= seg.start + seg.len) { /* nach dem Live-Text: nichts zu tun */ }
      else liveRef.current = seg.len > 0 ? { ...seg, detached: true } : null; // im Live-Text
    }
    valueRef.current = e.target.value;
    onChange?.(e);
    refresh(e.target);
  };

  // Cursor zwischen zwei Aeusserungen versetzt -> naechster Text kommt an die neue Stelle
  const handleSelect = (e) => {
    if (liveRef.current && liveRef.current.len === 0) liveRef.current = null;
    rest.onSelect?.(e);
  };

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

  // Live-Rückmeldung während der Aufnahme: Pegel + Status
  const listening = showMic && mic.state === "listening";
  const hasSound = mic.level >= SOUND_LEVEL;
  const micStatus = mic.noSignal ? { text: "Kein Signal – Mikrofon prüfen", cls: "text-red-700 font-semibold" }
    : mic.heard === "speech" ? { text: "Sprache erkannt", cls: "text-green-700 font-semibold" }
    : hasSound || mic.heard === "sound" ? { text: "Ton erkannt", cls: "text-gray-700" }
    : { text: "Warte auf Ton …", cls: "text-gray-500" };

  return (
    <>
    <div className="relative w-full" {...dropProps}>
      {dropActive && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded border-2 border-dashed border-blue-500 bg-blue-50/80 text-sm font-medium text-blue-800">
          {canUploadAudio && !audio.busy ? "Audiodatei hier ablegen – wird in Text umgewandelt" : "Whisper-Dienst derzeit nicht bereit"}
        </div>
      )}
      {/* Leiste über dem Feld: Pegel (während der Aufnahme) · Audiodatei · Mikrofon-Auswahl · Sprechen */}
      {(showMic || showAudio) && (
        <div className="absolute -top-7 right-0 z-10 flex items-center gap-1">
          {listening && (
            <div className="mr-1 flex items-center gap-1.5 text-xs" role="status" aria-live="polite">
              <div
                className="h-2 w-16 overflow-hidden rounded bg-gray-200"
                role="meter" aria-label="Mikrofon-Pegel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mic.level * 100)}
              >
                <div
                  className={`h-full transition-[width] duration-100 ${mic.noSignal ? "bg-red-500" : hasSound ? "bg-green-500" : "bg-gray-400"}`}
                  style={{ width: `${Math.round(mic.level * 100)}%` }}
                />
              </div>
              <span className={`whitespace-nowrap ${micStatus.cls}`}>{micStatus.text}</span>
            </div>
          )}
          {audioAccess && <AudioFileButton audio={audio} disabled={!canUploadAudio} />}
          {showMic && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={openMicMenu}
              disabled={mic.state !== "idle"}
              title="Mikrofon auswählen"
              aria-haspopup="listbox"
              aria-expanded={!!micMenu}
              className="rounded border border-gray-300 bg-white px-1.5 py-0.5 text-xs text-gray-700 hover:bg-gray-100 disabled:opacity-50"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6-2-3.4-2.5 1a7.6 7.6 0 0 0-1.7-1L15 3.3h-4L10.7 6a7.6 7.6 0 0 0-1.7 1l-2.5-1-2 3.4L6.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6 2 3.4 2.5-1c.5.4 1.1.7 1.7 1l.3 2.7h4l.3-2.7c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)" /></svg>
            </button>
          )}
          {showMic && (
            <button
              type="button"
              // Fokus/Cursor im Textfeld behalten, damit der Live-Text dort erscheint, wo der Cursor stand
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (mic.state === "idle") { innerRef.current?.focus({ preventScroll: true }); mic.start(); }
                else mic.stop();
              }}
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
      {showMic && micMenu && (
        <ul role="listbox" className="absolute -top-1 right-0 z-40 min-w-[16rem] max-w-[24rem] rounded border border-gray-300 bg-white text-sm shadow-lg">
          <li className="border-b bg-gray-50 px-2 py-1 text-[11px] text-gray-600">Mikrofon für die Spracheingabe (gilt für diesen Browser)</li>
          {micMenu.loading && <li className="px-2 py-1 text-gray-500">Suche Mikrofone …</li>}
          {[{ id: "", label: "Standard des Systems" }, ...micMenu.list].map((m) => (
            <li
              key={m.id || "default"}
              role="option"
              aria-selected={micMenu.id === m.id}
              onMouseDown={(ev) => { ev.preventDefault(); chooseMic(m.id); }}
              className={`cursor-pointer truncate px-2 py-1 ${micMenu.id === m.id ? "bg-blue-100" : "hover:bg-gray-100"}`}
            >
              {micMenu.id === m.id ? "✓ " : ""}{m.label}
            </li>
          ))}
          {!micMenu.loading && !micMenu.list.length && <li className="px-2 py-1 text-xs text-gray-500">Keine weiteren Mikrofone gefunden (Berechtigung erteilt?)</li>}
        </ul>
      )}
      <textarea
        {...rest}
        {...spellProps}
        ref={setRefs}
        value={value}
        readOnly={readOnly}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onSelect={handleSelect}
        onBlur={(e) => { setTimeout(close, 120); onBlur?.(e); }}
      />
      {state.items.length > 0 && (
        <ul
          role="listbox"
          className={(suggestionsInFlow ? "relative mx-2 mt-1" : "absolute left-2 right-2 -bottom-1 translate-y-full z-30") +
            " bg-white border border-gray-300 rounded shadow-lg text-sm max-h-56 overflow-auto"}
        >
          {state.items.map((it, i) => (
            <li
              key={`${it.kurz || it.text}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(ev) => { ev.preventDefault(); accept(it); }}
              className={`px-2 py-1 cursor-pointer flex gap-2 ${i === active ? "bg-blue-100" : "hover:bg-gray-100"}`}
            >
              {it.word
                ? <span className="text-[10px] uppercase tracking-wide text-gray-400 shrink-0 self-center" title="Wörterbuch (Österreich)">Wort</span>
                : <span className="font-mono text-gray-600 shrink-0">{it.kurz}</span>}
              <span className="truncate">{it.text}</span>
            </li>
          ))}
          <li className="px-2 py-0.5 text-[11px] text-gray-500 border-t bg-gray-50">Tab = übernehmen · ↑↓ wählen · Esc schließen</li>
        </ul>
      )}
    </div>
      {showAudio && <AudioFilePanel audio={audio} onInsert={insertText} />}
      {showMic && mic.error && (
        <div className="mt-1 text-xs text-red-700" role="status">
          {mic.error} <button type="button" className="underline" onClick={mic.clearError}>ok</button>
        </div>
      )}
    </>
  );
});

export default ThesaurusTextarea;
