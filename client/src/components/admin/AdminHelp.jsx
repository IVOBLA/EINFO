// client/src/components/admin/AdminHelp.jsx
//
// Zentrale Hoverhelp des Adminpanels (AP3–AP5, Arbeitsauftrag 07.12.2026).
//
// * Controls: jedes bedienbare Element trägt data-help="<schlüssel>". Die Texte stehen ausschließlich in
//   adminHelpTexts.js (eine Quelle für Oberfläche, Inventar und Hilfe_Admin.md).
// * <AdminHelpLayer> hängt EINEN delegierten Listener-Satz an den Inhalt des Adminpanels:
//     - Maus: Überfahren zeigt die Hilfe nach kurzer Verzögerung (kein Klick nötig, löst nichts aus)
//     - Tastatur: Fokus per Tab zeigt die Hilfe; F1 schaltet sie am fokussierten Control um; Esc schließt
//     - Touch: langes Drücken (0,6 s) zeigt die Hilfe; der darauf folgende Klick wird verworfen,
//       damit die darunterliegende Funktion NICHT ausgelöst wird
// * <AdminPanelHelp> ist das „?“ in jeder Abschnittskopfzeile: ausführliche, scrollbare Panel-Hilfe mit
//   Zweck, Funktionsweise, … sowie der Liste aller Bedienelemente des Abschnitts. Damit sind auch
//   Hilfen deaktivierter Controls erreichbar (deaktivierte Elemente erhalten in manchen Browsern
//   keine Maus- oder Fokusereignisse).
// Die Position wird automatisch gewählt (unten/oben, seitlich begrenzt), sodass nichts abgeschnitten wird.
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CONTROL_HELP, PANEL_HELP, PANEL_SECTIONS, controlHelpFor, controlsOfPanel } from "./adminHelpTexts.js";
import { placeFloating } from "./adminHelpPosition.js";

const SHOW_DELAY = 350;
const HIDE_DELAY = 150;
const LONG_PRESS = 600;

function useFloatingPosition(anchor, open, deps = []) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const update = useCallback(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const size = { width: el.offsetWidth, height: el.scrollHeight };
    setPos(placeFloating(r, size, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchor]);
  useLayoutEffect(() => { if (open) update(); }, [open, update, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return undefined;
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => { window.removeEventListener("resize", update); window.removeEventListener("scroll", update, true); };
  }, [open, update]);
  return [ref, pos];
}

/** Strukturierte Control-Hilfe als Liste darstellen (Zweck/Wirkung, Einheit, Standard, …). */
export function ControlHelpBody({ help }) {
  if (!help) return null;
  const rows = [
    ["Einheit/Bereich", help.range],
    ["Standard", help.default],
    ["Abhängig von", help.depends],
    ["Im Betrieb", help.runtime],
    ["Deaktiviert, wenn", help.disabled],
  ].filter(([, v]) => v);
  return (
    <div className="space-y-1">
      <p>{help.text}</p>
      {rows.length > 0 && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-2 gap-y-0.5 text-[11px] text-slate-200">
          {rows.map(([k, v]) => <React.Fragment key={k}><dt className="font-semibold text-slate-300">{k}:</dt><dd>{v}</dd></React.Fragment>)}
        </dl>
      )}
      {help.warn && <p className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-100"><span aria-hidden="true">⚠ </span>{help.warn}</p>}
    </div>
  );
}

// Die Kurzhilfe ist bewusst nicht anklickbar (pointer-events: none): Sie darf das darunterliegende Bedienelement
// nie verdecken oder blockieren. Ausführliche, scrollbare Inhalte stehen in der Panel-Hilfe („?“).
function Tooltip({ anchor, helpKey, id }) {
  const help = controlHelpFor(helpKey);
  const [ref, pos] = useFloatingPosition(anchor, !!anchor, [helpKey]);
  if (!anchor || !help) return null;
  return createPortal(
    <div ref={ref} id={id} role="tooltip" data-admin-help-tooltip=""
      className="pointer-events-none fixed z-[1000] max-w-sm overflow-y-auto rounded-md bg-slate-800 px-3 py-2 text-xs leading-snug text-white shadow-lg"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, maxHeight: pos?.maxHeight }}>
      {help.title && <div className="mb-1 font-semibold">{help.title}</div>}
      <ControlHelpBody help={help} />
    </div>,
    document.body,
  );
}

/**
 * Hängt die Control-Hoverhelp an alle Elemente mit data-help innerhalb von children.
 * Ändert keine Berechtigungen und keine Abläufe: Die Listener lesen nur und unterdrücken ausschließlich
 * den Klick direkt nach einem langen Touch-Druck, der die Hilfe geöffnet hat.
 */
export function AdminHelpLayer({ children, className = "" }) {
  const rootRef = useRef(null);
  const [state, setState] = useState(null); // { el, key }
  const stateRef = useRef(null);
  stateRef.current = state;
  const timers = useRef({ show: 0, hide: 0, press: 0 });
  const suppressClick = useRef(false);
  const tipId = useId();

  const clear = (name) => { clearTimeout(timers.current[name]); timers.current[name] = 0; };
  const show = useCallback((el) => {
    clear("hide");
    const key = el.getAttribute("data-help");
    if (!key || !controlHelpFor(key)) return;
    setState((s) => (s && s.el === el ? s : { el, key }));
  }, []);
  const hideSoon = useCallback(() => {
    clear("show");
    clear("hide");
    timers.current.hide = setTimeout(() => setState(null), HIDE_DELAY);
  }, []);

  // Solange die Hilfe sichtbar ist: aria-describedby setzen (Screenreader) und ein natives title-Attribut
  // vorübergehend entfernen, damit nicht zwei Tooltips übereinander erscheinen.
  useEffect(() => {
    const el = state?.el;
    if (!el) return undefined;
    const prev = el.getAttribute("aria-describedby");
    const title = el.getAttribute("title");
    el.setAttribute("aria-describedby", prev ? `${prev} ${tipId}` : tipId);
    if (title !== null) el.removeAttribute("title");
    return () => {
      if (prev) el.setAttribute("aria-describedby", prev); else el.removeAttribute("aria-describedby");
      if (title !== null && !el.hasAttribute("title")) el.setAttribute("title", title);
    };
  }, [state, tipId]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    // Die Hilfeknöpfe „?“ selbst bekommen nie eine Hoverhelp – auch nicht die des umgebenden Elements.
    const helpOf = (node) => (node instanceof Element && !node.closest("[data-help-none]") ? node.closest("[data-help]") : null);
    const target = (e) => helpOf(e.target);
    const inRoot = (el) => !!el && root.contains(el);
    let pending = null;
    const onOver = (e) => {
      if (e.pointerType === "touch") return;
      const el = target(e);
      if (!inRoot(el)) return;
      clear("hide"); clear("show");
      pending = el;
      timers.current.show = setTimeout(() => { pending = null; show(el); }, SHOW_DELAY);
    };
    // Fallback: liegt der Zeiger nach einer Layoutänderung (z. B. „Alle aufklappen“) schon über einem Element,
    // gibt es kein pointerover – die erste Bewegung startet die Hilfe trotzdem.
    const onHoverMove = (e) => {
      if (e.pointerType === "touch") return;
      const el = target(e);
      if (!inRoot(el) || el === pending || el === stateRef.current?.el) return;
      onOver(e);
    };
    const onOut = (e) => {
      if (e.pointerType === "touch") return;
      const el = target(e);
      if (!inRoot(el)) return;
      const to = e.relatedTarget;
      if (to instanceof Element && el.contains(to)) return;
      hideSoon();
    };
    const onFocusIn = (e) => {
      const el = target(e);
      if (!inRoot(el)) return;
      // nur bei Tastaturfokus automatisch öffnen (nicht nach jedem Mausklick)
      let keyboard = true;
      try { keyboard = el.matches(":focus-visible"); } catch { /* ältere Browser */ }
      if (keyboard) show(el);
    };
    const onFocusOut = (e) => { if (inRoot(target(e))) hideSoon(); };
    const onKey = (e) => {
      if (e.key === "Escape") { if (stateRef.current) setState(null); return; }
      if (e.key === "F1") {
        const el = helpOf(document.activeElement);
        if (!inRoot(el)) return;
        e.preventDefault();
        setState((s) => (s && s.el === el ? null : { el, key: el.getAttribute("data-help") }));
      }
    };
    const onDown = (e) => {
      if (e.pointerType !== "touch") return;
      const el = target(e);
      if (!inRoot(el)) return;
      clear("press");
      suppressClick.current = false;
      timers.current.press = setTimeout(() => { suppressClick.current = true; show(el); }, LONG_PRESS);
    };
    const cancelPress = () => clear("press");
    const onMove = (e) => { if (e.pointerType === "touch") cancelPress(); else onHoverMove(e); };
    const onClick = (e) => {
      if (suppressClick.current) {
        // Klick direkt nach einem langen Druck: nur Hilfe zeigen, Funktion NICHT auslösen
        suppressClick.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (stateRef.current) setState(null);
    };
    const onContext = (e) => { if (suppressClick.current) e.preventDefault(); };
    const listeners = [
      ["pointerover", onOver], ["pointerout", onOut], ["focusin", onFocusIn], ["focusout", onFocusOut],
      ["pointerdown", onDown], ["pointerup", cancelPress], ["pointercancel", cancelPress], ["pointermove", onMove],
      ["contextmenu", onContext],
    ];
    listeners.forEach(([n, f]) => root.addEventListener(n, f));
    root.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey);
    const t = timers.current;
    return () => {
      listeners.forEach(([n, f]) => root.removeEventListener(n, f));
      root.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey);
      Object.keys(t).forEach((name) => { clearTimeout(t[name]); t[name] = 0; });
    };
  }, [show, hideSoon]);

  return (
    <div ref={rootRef} className={className} data-admin-help-layer="">
      {children}
      <Tooltip anchor={state?.el} helpKey={state?.key} id={tipId} />
    </div>
  );
}

/** Ausführliche Panel-Hilfe: „?“-Schaltfläche, öffnet eine scrollbare, verschiebungsfreie Hilfekarte. */
export function AdminPanelHelp({ helpId, title }) {
  const help = PANEL_HELP[helpId];
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  const dialogId = useId();
  const [ref, pos] = useFloatingPosition(btnRef.current, open, [helpId]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") { setOpen(false); btnRef.current?.focus(); } };
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDown); };
  }, [open, ref]);
  useEffect(() => { if (open) ref.current?.focus(); }, [open, ref]);
  if (!help) return null;
  const controls = controlsOfPanel(helpId);
  return (
    <>
      <button ref={btnRef} type="button" data-help-none=""
        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-blue-300 bg-blue-50 text-xs font-bold text-blue-800 hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        aria-label={`Ausführliche Hilfe: ${help.title || title || ""}`} aria-expanded={open} aria-controls={open ? dialogId : undefined}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}>?</button>
      {open && createPortal(
        <div ref={ref} id={dialogId} role="dialog" aria-label={`Hilfe: ${help.title || title || ""}`} tabIndex={-1}
          className="fixed z-[1001] w-[min(42rem,calc(100vw-16px))] overflow-y-auto rounded-lg border border-slate-300 bg-white p-4 text-sm leading-relaxed text-gray-800 shadow-2xl focus:outline-none"
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, maxHeight: pos?.maxHeight }}>
          <div className="mb-2 flex items-start gap-2">
            <h3 className="flex-1 text-base font-semibold text-gray-900">{help.title || title}</h3>
            <button type="button" className="rounded px-2 text-lg leading-none text-gray-500 hover:bg-gray-100"
              aria-label="Hilfe schließen" onClick={() => { setOpen(false); btnRef.current?.focus(); }}>×</button>
          </div>
          {PANEL_SECTIONS.map(([k, label]) => help[k] ? (
            <section key={k} className="mb-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-blue-900">{label}</h4>
              <HelpText text={help[k]} />
            </section>
          ) : null)}
          {controls.length > 0 && (
            <section className="mt-3 border-t pt-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-blue-900">Bedienelemente in diesem Abschnitt</h4>
              <ul className="mt-1 space-y-1.5">
                {controls.map(([key, c]) => (
                  <li key={key} className="rounded bg-slate-50 px-2 py-1 text-xs">
                    <div className="font-semibold">{c.title}</div>
                    <div>{c.text}</div>
                    {c.range && <div className="text-gray-600">Einheit/Bereich: {c.range}</div>}
                    {c.default && <div className="text-gray-600">Standard: {c.default}</div>}
                    {c.depends && <div className="text-gray-600">Abhängig von: {c.depends}</div>}
                    {c.runtime && <div className="text-gray-600">Im Betrieb: {c.runtime}</div>}
                    {c.disabled && <div className="text-gray-600">Deaktiviert, wenn: {c.disabled}</div>}
                    {c.warn && <div className="text-amber-800">⚠ {c.warn}</div>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

/** Mehrzeiliger Hilfetext: Leerzeile = Absatz, Zeilen mit „- “ = Aufzählung. */
export function HelpText({ text }) {
  const blocks = String(text).split(/\n\s*\n/);
  return blocks.map((b, i) => {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length && lines.every((l) => l.startsWith("- "))) {
      return <ul key={i} className="ml-4 list-disc">{lines.map((l, j) => <li key={j}>{l.slice(2)}</li>)}</ul>;
    }
    return <p key={i}>{lines.join(" ")}</p>;
  });
}

export { CONTROL_HELP };
