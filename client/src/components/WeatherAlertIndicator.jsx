// client/src/components/WeatherAlertIndicator.jsx
// Wetterwarnungen (GeoSphere Austria) als Hinweis im Stab: Symbol mit Anzahl in der Kopfzeile,
// Farbe nach höchster Stufe; bei neuer oder höherer Warnung blinkt es und es kommt einmal ein Ton.
// Gesehen = Liste geöffnet; gemerkt je Browser in localStorage (Warnungs-ID -> gesehene Stufe).
// Einstellungen (an/aus, Ton, ab welcher Stufe, auch kommende) kommen vom Server (Config-Modul weather → notify).
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { initSound, getSoundContext } from "../sound";

const API = "/api/weather/alerts";
const LS_SEEN = "esas_wx_alert_seen";
const LS_SOUNDED = "esas_wx_alert_sounded"; // Warnungs-ID -> Stufe, für die schon ein Ton kam (über Remount/Board-Wechsel hinweg)
const COLORS = { 1: "#f5c400", 2: "#ff9100", 3: "#e53935" };
const LEVEL_CLS = {
  1: "border-yellow-300 bg-yellow-50",
  2: "border-orange-300 bg-orange-50",
  3: "border-red-300 bg-red-50",
};

function loadSeen() {
  try { return JSON.parse(localStorage.getItem(LS_SEEN) || "{}") || {}; } catch { return {}; }
}
function saveSeen(seen) {
  try { localStorage.setItem(LS_SEEN, JSON.stringify(seen)); } catch { /* privat */ }
}
function loadSounded() {
  try { return JSON.parse(localStorage.getItem(LS_SOUNDED) || "{}") || {}; } catch { return {}; }
}
function saveSounded(map) {
  try { localStorage.setItem(LS_SOUNDED, JSON.stringify(map)); } catch { /* privat */ }
}
const fmt = (iso) => {
  if (!iso) return "–";
  try { return new Date(iso).toLocaleString("de-AT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
};

// Eigener, vom Protokoll-Gong unterscheidbarer Warnton (zwei Doppeltöne); höhere Stufe = höher.
// Verwendet den AudioContext aus sound.js, der bei der ersten Benutzergeste freigeschaltet wird – ein neuer
// Kontext außerhalb einer Geste (z. B. nach einem Abruf) bliebe wegen der Autoplay-Regeln stumm.
// Noch nicht freigeschaltet: "sound:needsUnlock" -> SoundGate zeigt „Ton aktivieren“. Rückgabe: true = gespielt.
function warnTone(level = 1) {
  try {
    const ctx = getSoundContext();
    if (!ctx || ctx.state !== "running") {
      window.dispatchEvent(new CustomEvent("sound:needsUnlock"));
      return false;
    }
    const base = level >= 3 ? 988 : level === 2 ? 880 : 784;
    [0, 0.22, 0.6, 0.82].forEach((t, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = i % 2 ? base * 0.75 : base;
      o.connect(g); g.connect(ctx.destination);
      const s = ctx.currentTime + t;
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.12, s + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
      o.start(s); o.stop(s + 0.2);
    });
    return true;
  } catch { return false; /* Ton ist Zusatz */ }
}

export default function WeatherAlertIndicator({ className = "" }) {
  const [data, setData] = useState(null);
  const [seen, setSeen] = useState(loadSeen);
  const [open, setOpen] = useState(false);
  const [unlockTick, setUnlockTick] = useState(0);
  const boxRef = useRef(null);
  const popRef = useRef(null); // Liste liegt per Portal in <body> (über Spaltenköpfen u. Ä.)
  const [pos, setPos] = useState(null);

  useEffect(() => { initSound(); }, []); // Freischaltung an die erste Benutzergeste hängen (auch im Aufgabenboard)

  const load = useCallback(async () => {
    try {
      const r = await fetch(API, { credentials: "include", cache: "no-store" });
      if (!r.ok) return;
      setData(await r.json());
    } catch { /* offline: alten Stand behalten */ }
  }, []);

  useEffect(() => {
    load();
    const ms = Math.max(15, Number(data?.pollSeconds) || 60) * 1000;
    const t = setInterval(() => { if (!document.hidden) load(); }, ms);
    const onVis = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [load, data?.pollSeconds]);

  // Gesehen-Stand in anderen Tabs übernehmen
  useEffect(() => {
    const onStorage = (e) => { if (e.key === LS_SEEN) setSeen(loadSeen()); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Liste schließen bei Klick außerhalb
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (boxRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const warnings = data?.enabled ? data.warnings || [] : [];
  const unseen = warnings.filter((w) => (seen[w.key] || 0) < (w.level || 1));
  const maxLevel = warnings.reduce((m, w) => Math.max(m, w.level || 0), 0);

  // Ton nur, wenn eine ungesehene Warnung NEU ist oder HÖHER als beim letzten Ton – je Warnung gemerkt,
  // damit weder das Wegfallen einer anderen Warnung noch ein Board-Wechsel (Remount) erneut tönt
  useEffect(() => {
    if (!data?.enabled || !unseen.length) return;
    const sounded = loadSounded();
    const fresh = unseen.filter((w) => (sounded[w.key] || 0) < (w.level || 1));
    if (!fresh.length) return;
    // erst als „getönt“ merken, wenn der Ton wirklich gespielt wurde (sonst nach der Freischaltung nachholen)
    if (data.sound && !warnTone(Math.max(...fresh.map((w) => w.level || 1)))) return;
    for (const w of fresh) sounded[w.key] = w.level || 1;
    saveSounded(sounded);
  }, [data, unseen, unlockTick]);

  // AudioContext bei der nächsten Bedienung freischalten (resume) und einen ausstehenden Ton nachholen.
  // Nötig, weil sound.js "freigeschaltet" aus localStorage übernimmt, der Kontext je Seitenaufruf aber erst
  // nach einer Geste läuft.
  useEffect(() => {
    const kick = () => setUnlockTick((n) => n + 1);
    const resume = async () => {
      const c = getSoundContext();
      if (c && c.state !== "running") { try { await c.resume(); } catch { /* weiter blockiert */ } }
      if (c?.state === "running") kick();
    };
    window.addEventListener("pointerdown", resume);
    window.addEventListener("keydown", resume);
    window.addEventListener("sound:unlocked", kick);
    return () => {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      window.removeEventListener("sound:unlocked", kick);
    };
  }, []);

  // Abgelaufene Warnungen aus dem Gesehen-Stand entfernen
  useEffect(() => {
    if (!data?.enabled) return;
    const keys = new Set((data.warnings || []).map((w) => w.key));
    const next = Object.fromEntries(Object.entries(seen).filter(([k]) => keys.has(k)));
    if (Object.keys(next).length !== Object.keys(seen).length) { setSeen(next); saveSeen(next); }
    const sounded = loadSounded();
    const keep = Object.fromEntries(Object.entries(sounded).filter(([k]) => keys.has(k)));
    if (Object.keys(keep).length !== Object.keys(sounded).length) saveSounded(keep);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Position der Liste am Knopf ausrichten (fest, unabhängig von Scroll-/Stapel-Kontexten der Boards)
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const r = boxRef.current?.getBoundingClientRect();
      if (r) setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  if (!data?.enabled || !warnings.length) return null;

  const markSeen = () => {
    const next = { ...seen };
    for (const w of warnings) next[w.key] = Math.max(next[w.key] || 0, w.level || 1);
    setSeen(next); saveSeen(next);
  };
  const toggle = () => {
    const willOpen = !open;
    setOpen(willOpen);
    if (willOpen) markSeen();
  };

  return (
    <div ref={boxRef} className={`relative inline-flex ${className}`}>
      <button
        type="button"
        onClick={toggle}
        className={`header-btn inline-flex items-center gap-1 ${unseen.length ? "animate-pulse" : ""}`}
        style={{ borderColor: COLORS[maxLevel], boxShadow: unseen.length ? `0 0 0 2px ${COLORS[maxLevel]}` : undefined }}
        title={`${warnings.length} Wetterwarnung(en) – höchste Stufe ${warnings[0]?.levelName || ""}`}
        aria-label="Wetterwarnungen"
      >
        <span aria-hidden style={{ color: COLORS[maxLevel] }}>⚠</span>
        <span>Wetter</span>
        <span className="rounded-full px-1.5 text-xs font-bold text-white" style={{ backgroundColor: COLORS[maxLevel] }}>{warnings.length}</span>
      </button>
      {open && pos && createPortal(
        <div ref={popRef} style={{ position: "fixed", top: pos.top, right: pos.right, zIndex: 10000 }}
          className="w-[min(92vw,420px)] rounded-lg border bg-white p-2 text-left text-sm text-gray-900 shadow-xl">
          <div className="mb-1 flex items-center justify-between">
            <strong>Wetterwarnungen</strong>
            <button type="button" className="text-xs text-gray-500 underline" onClick={() => setOpen(false)}>schließen</button>
          </div>
          <div className="grid max-h-[60vh] gap-1.5 overflow-y-auto">
            {warnings.map((w) => (
              <div key={w.key} className={`rounded border px-2 py-1 ${LEVEL_CLS[w.level] || LEVEL_CLS[1]}`}>
                <div className="font-semibold">
                  {w.active ? "AKTIV" : "kommend"}: {w.typeName} – Stufe {w.levelName}
                </div>
                <div className="text-xs text-gray-700">{fmt(w.start)} – {fmt(w.end)}</div>
                <div className="text-xs text-gray-700">Gemeinden: {(w.gemeinden || []).join(", ")}</div>
                {w.text && <div className="mt-0.5 text-xs">{w.text}</div>}
                {w.recommendations && <div className="mt-0.5 text-xs text-gray-600">Empfehlung: {w.recommendations}</div>}
              </div>
            ))}
          </div>
          <div className="mt-1 text-[11px] text-gray-400">
            Stand {fmt(data.updatedAt)}{data.error ? ` · ${data.error}` : ""} · {data.attribution || "Datenquelle: GeoSphere Austria (CC BY 4.0)"}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
