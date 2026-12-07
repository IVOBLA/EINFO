// client/src/components/WeatherSettingsAdminPanel.jsx
// Adminpanel (Karte & Geodaten): übrige Wetter-Einstellungen aus Config-Datenbank (Modul weather)
// (Anbieter je Aufgabe, Abrufe, Adressen/Datensätze, Gewässer, Schwellwerte, KI, Einsatzstellen, Hinweis im Stab) + Status.
// Das Gebiet hat ein eigenes Panel (WeatherAdminPanel.jsx). Felder, die es in der gültigen
// Konfiguration nicht gibt, werden nicht angezeigt (Panel passt damit auch zu älteren/neueren Ständen).
import React, { useEffect, useMemo, useState } from "react";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

const API = "/api/weather/admin/settings";
const RESET = "__standard__"; // Entwurfswert: eigenen Wert entfernen

const DS_LABEL = { measured: "Gemessen (INCA)", nowcast: "Nowcast (3 h)", forecast: "Prognose (NWP)" };
const PARAM_LABEL = {
  precip: "Niederschlag", temp: "Temperatur", windU: "Wind U", windV: "Wind V", gust: "Böen",
  precipType: "Niederschlagsart", snow: "Schneefall", snowLimit: "Schneefallgrenze", cape: "CAPE (Gewitter)",
};
const LABELS = {
  enabled: "Wetter eingeschaltet",
  // Wetter: Anbieter je Aufgabe
  "providers.warnings": "Warnungen",
  "providers.measured": "Gemessen (letzte Stunden)",
  "providers.nowcast": "Nowcast (nächste 3 h)",
  "providers.forecast": "Prognose (48 h)",
  "providers.stations": "Messstationen",
  "openmeteo.label": "Bezeichnung",
  "openmeteo.attribution": "Quellenangabe",
  "openmeteo.baseUrl": "Adresse",
  "openmeteo.apiKey": "API-Schlüssel (nur kommerziell)",
  "openmeteo.models": "Modelle (leer = automatisch)",
  "openmeteo.maxPointsPerRequest": "Punkte je Anfrage",
  "openmeteo.timeoutMs": "Zeitlimit (ms, 0 = allgemein)",
  "ai.floodHint": "Hinweis Hochwasserprognosen (Text für die KI)",
  "http.timeoutMs": "Zeitlimit je Anfrage (ms)",
  "warnings.enabled": "Warnungen abrufen",
  "warnings.checkMinutes": "Prüfung auf Änderungen alle (min)",
  "warnings.forceRefreshMinutes": "Voller Abruf spätestens nach (min)",
  "warnings.baseUrl": "Warn-API Adresse",
  "warnings.statusPath": "Pfad Änderungsprüfung",
  "warnings.coordsPath": "Pfad Warnungen je Punkt",
  "warnings.thunderstormPath": "Pfad Gewitter-Automatik (leer = aus)",
  "warnings.language": "Sprache",
  "datasets.baseUrl": "Dataset-API Adresse",
  "datasets.maxPointsPerRequest": "Punkte je Anfrage (allgemein)",
  "stations.enabled": "Messstationen abrufen",
  "stations.resource": "Datensatz",
  "stations.mode": "Modus aktuell",
  "stations.historyMode": "Modus Verlauf",
  "stations.refreshMinutes": "Abruf alle (min)",
  "stations.historyHours": "Niederschlag-Verlauf (h, 0 = aus)",
  "stations.timeoutMs": "Zeitlimit (ms, 0 = allgemein)",
  "stations.stationIds": "Stations-IDs (mit Komma, leer = alle im Gebiet)",
  "waters.enabled": "Gebietsniederschlag je Gewässer",
  "waters.minCatchmentKm2": "Einzugsgebiet mindestens (km²)",
  "waters.maxCatchmentKm2": "Einzugsgebiet höchstens (km²)",
  "waters.maxWaters": "Höchstens Gewässer",
  "thresholds.precip24hMm": "Niederschlag 24 h gemessen (mm)",
  "thresholds.precip3hMm": "Niederschlag nächste 3 h (mm)",
  "thresholds.precip48hMm": "Niederschlag nächste 48 h (mm)",
  "thresholds.gustKmh": "Böen (km/h)",
  "ai.enabled": "Wetterdaten an die KI",
  "ai.includeInSituation": "in der Lageanalyse",
  "ai.includeInSimulation": "in der Simulation",
  "incidents.enabled": "Wetter an den Einsatzstellen",
  "incidents.columns": "Board-Spalten (mit Komma)",
  "incidents.maxIncidents": "Höchstens Einsätze",
  "notify.enabled": "Hinweis in der Kopfzeile",
  "notify.sound": "Ton bei neuer/höherer Warnung",
  "notify.minLevel": "ab Stufe (1 gelb, 2 orange, 3 rot)",
  "notify.includeUpcoming": "auch kommende Warnungen",
  "notify.pollSeconds": "Abfrage im Browser alle (s)",
};
const dsFields = (key) => [
  `datasets.${key}.enabled`, `datasets.${key}.resource`, `datasets.${key}.refreshMinutes`, `datasets.${key}.hours`,
  `datasets.${key}.timeoutMs`, `datasets.${key}.maxPointsPerRequest`,
];
const dsLabel = (p) => {
  const k = p.split(".").slice(2).join(".");
  if (k.startsWith("params.")) return `Parameter ${PARAM_LABEL[k.slice(7)] || k.slice(7)}`;
  return ({ enabled: "abrufen", resource: "Datensatz", refreshMinutes: "Abruf alle (min)", hours: "Zeitraum (h)",
    timeoutMs: "Zeitlimit (ms, 0 = allgemein)", maxPointsPerRequest: "Punkte je Anfrage (0 = allgemein)" })[k] || k;
};

const STATION_PARAM = { temp: "Temperatur", precip10m: "Niederschlag 10 min", wind: "Wind", gust: "Windspitze",
  windDir: "Windrichtung", humidity: "rel. Feuchte", snowDepth: "Schneehöhe", pressure: "Luftdruck" };
const SRC_LABEL = { label: "Bezeichnung", url: "Adresse", attribution: "Quellenangabe", sourceCrs: "Koordinatensystem (auto / EPSG:…)",
  stepMinutes: "Messintervall Niederschlag (min)", timeoutMs: "Zeitlimit (ms, 0 = allgemein)" };
const labelOf = (p) => (p.startsWith("stationSources.") ? (() => {
    const k = p.split(".").slice(2).join(".");
    return k.startsWith("fields.") ? `Feld ${k.slice(7)}` : k.startsWith("series.") ? `Verlauf ${k.slice(7)}` : (SRC_LABEL[k] || k);
  })()
  : p.startsWith("datasets.") && p.split(".").length > 2 ? dsLabel(p)
  : p.startsWith("stations.params.") ? `Parameter ${STATION_PARAM[p.slice(16)] || p.slice(16)}`
  : (LABELS[p] || p));
const getPath = (o, p) => p.split(".").reduce((x, k) => (x && typeof x === "object" ? x[k] : undefined), o);
const typeOf = (v) => (Array.isArray(v) ? "array" : typeof v);
const toDraft = (v) => (Array.isArray(v) ? v.join(", ") : v);
const fromDraft = (d, type) => {
  if (type === "number") return d === "" ? NaN : Number(d);
  if (type === "array") return String(d).split(",").map((x) => x.trim()).filter(Boolean);
  return d;
};
const fmt = (iso) => {
  if (!iso) return "–";
  try { return new Date(iso).toLocaleString("de-AT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); }
  catch { return iso; }
};

/** Felder je Gruppe; nur Pfade, die es in der gültigen Konfiguration gibt. */
function buildGroups(info) {
  if (!info) return [];
  const eff = info.effective;
  const keysOf = (sec) => Object.keys(eff[sec] || {}).map((k) => `${sec}.${k}`);
  const ds = ["measured", "nowcast", "forecast"].filter((k) => eff.datasets?.[k]).map((k) => [
    `Datensatz ${DS_LABEL[k]}`,
    [...dsFields(k), ...Object.keys(eff.datasets[k].params || {}).map((p) => `datasets.${k}.params.${p}`)],
  ]);
  // Wetter: je Stationsquelle (GeoJSON) Adresse, Bezeichnung und Feldzuordnung
  const stSrc = Object.entries(eff.stationSources || {}).map(([n, x]) => [
    `Stationsquelle ${x.label || n}`,
    [...["label", "url", "attribution", "sourceCrs", "stepMinutes", "timeoutMs"].map((k) => `stationSources.${n}.${k}`),
      ...Object.keys(x.fields || {}).map((k) => `stationSources.${n}.fields.${k}`),
      ...(x.series ? ["precip", "time", "value", "compressed"].map((k) => `stationSources.${n}.series.${k}`) : [])],
  ]);
  return [
    ["Allgemein", ["enabled", "http.timeoutMs"]],
    ["Anbieter", ["providers.warnings", "providers.measured", "providers.nowcast", "providers.forecast", "providers.stations"]],
    ["Open-Meteo", keysOf("openmeteo")],
    ...stSrc,
    ["Warnungen (GeoSphere)", ["warnings.enabled", "warnings.checkMinutes", "warnings.forceRefreshMinutes", "warnings.baseUrl",
      "warnings.statusPath", "warnings.coordsPath", "warnings.thunderstormPath", "warnings.language"]],
    ["Datensätze (GeoSphere)", ["datasets.baseUrl", "datasets.maxPointsPerRequest"]],
    ...ds,
    ["Messstationen (TAWES = GeoSphere; Abruf/Verlauf gilt für alle Quellen)", [...keysOf("stations"), ...Object.keys(eff.stations?.params || {}).map((p) => `stations.params.${p}`)]],
    ["Gewässer (Gebietsniederschlag)", keysOf("waters")],
    ["Schwellwerte für Hinweise", keysOf("thresholds")],
    ["KI", keysOf("ai")],
    ["Einsatzstellen", keysOf("incidents")],
    ["Hinweis im Stab", keysOf("notify")],
  ].map(([t, paths]) => [t, paths.filter((p) => {
    const v = getPath(eff, p);
    return v !== undefined && (typeof v !== "object" || Array.isArray(v));
  })]).filter(([, paths]) => paths.length);
}

const draftOf = (info) => ({...Object.fromEntries(buildGroups(info).flatMap(([, p]) => p).map((p) => [p, toDraft(getPath(info.effective, p))])),
  sourceName:"",sourceDefinition:"",sourceDelete:""});
const sampleSource={type:"geojson",label:"",url:"https://",fields:{id:"id",name:"name",time:"time",precipStep:"precip"},stepMinutes:15};

async function call(url, method = "GET", body) {
  const r = await fetch(url, {
    method, credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

export default function WeatherSettingsAdminPanel({ locked = false }) {
  const [info, setInfo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const groups = useMemo(() => buildGroups(info), [info]);

  const allPaths = useMemo(() => groups.flatMap(([, p]) => p), [groups]);

  const load = async () => {
    const d = await call(API);
    setInfo(d);
    setDraft(draftOf(d)); // im selben Schritt wie info/version -> gilt als unverändert
    setVersion((v) => v + 1);
  };
  const loadStatus = () => call("/api/weather/status").then(setStatus).catch(() => {});
  useEffect(() => { load().catch((e) => setErr(e.message)); loadStatus(); }, []);

  const changes = () => {
    const out = {};
    const invalid = [];
    for (const p of allPaths) {
      const d = draft?.[p];
      if (d === RESET) { if (getPath(info.custom, p) !== undefined) out[p] = null; continue; }
      const cur = getPath(info.effective, p);
      const val = fromDraft(d, typeOf(cur));
      // leeres/ungültiges Zahlenfeld: Fehler zeigen (NaN würde als null = „Standard“ gesendet)
      if (typeof cur === "number" && !Number.isFinite(val)) { invalid.push(labelOf(p)); continue; }
      if (JSON.stringify(val) !== JSON.stringify(cur)) out[p] = val;
    }
    if(draft.sourceName||draft.sourceDefinition){
      const name=draft.sourceName.trim();
      if(!/^[A-Za-z0-9-][A-Za-z0-9_-]{0,39}$/.test(name))throw Error("Gültige Stations-ID angeben");
      try{out["stationSources."+name]=JSON.parse(draft.sourceDefinition);}catch{throw Error("Stationsdefinition enthält ungültiges JSON");}
    }
    if(draft.sourceDelete)out["stationSources."+draft.sourceDelete]=null;
    if (invalid.length) throw new Error(`Bitte eine gültige Zahl eingeben: ${invalid.join(", ")} (für den Standardwert „Standard“ verwenden)`);
    return out;
  };

  useAdminSave("weathersettings", {
    label: "Wetter-Einstellungen", value: draft ?? undefined, setValue: setDraft, baseKey: `v${version}-${allPaths.length}`,
    enabled: !!draft && allPaths.length > 0,
    save: async () => {
      setErr(""); setMsg("");
      let ch;
      try { ch = changes(); } catch (e) { setErr(e.message); throw e; }
      if (!Object.keys(ch).length) return;
      await call(API, "PUT", { changes: ch });
      await load();
      setTimeout(loadStatus, 1500);
      setMsg("Gespeichert – Wetterdaten werden neu abgerufen.");
    },
  });

  const refreshNow = async () => {
    setBusy(true); setErr(""); setMsg("");
    try { setStatus(await call("/api/weather/refresh", "POST")); setMsg("Abruf abgeschlossen."); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  };

  if (!info || !draft) {
    return <AdminSection helpId="weathersettings" title="Wetter-Einstellungen" description="Wählt Wetterdatenquellen und Grenzwerte für Kartenansicht und Wetterauswertung und bestimmt, ab wann Wetterlagen hervorgehoben werden."><div className="text-sm text-gray-500">{err || "Lade …"}</div></AdminSection>;
  }

  const set = (p, v) => setDraft((d) => ({ ...d, [p]: v }));
  const field = (p) => {
    const cur = getPath(info.effective, p);
    const type = typeOf(cur);
    const isCustom = getPath(info.custom, p) !== undefined;
    const reset = draft[p] === RESET;
    const def = getPath(info.defaults, p);
    const label = labelOf(p);
    const val = reset ? toDraft(def ?? cur) : draft[p];
    // Wetter: Anbieter als Auswahl (Stationen: mehrere möglich)
    const opts = p.startsWith("providers.") ? info.providerOptions?.[p.slice(10)] : null;
    const optLabel = (o) => info.providerLabels?.[o] || o;
    return (
      <div key={p} className="flex flex-wrap items-center gap-2 py-0.5">
        <span className="w-64 text-gray-700">{label}</span>
        {opts && type === "array" ? (
          <span className="flex flex-wrap gap-3">
            {opts.map((o) => {
              const list = String(val ?? "").split(",").map((x) => x.trim()).filter(Boolean);
              return (
                <label key={o} className="flex items-center gap-1">
                  <input data-help={"weathersettings." + p.split(".")[0]} type="checkbox" disabled={locked || reset} checked={list.includes(o)}
                    onChange={(e) => set(p, (e.target.checked ? [...list, o] : list.filter((x) => x !== o)).join(", "))} />
                  {optLabel(o)}
                </label>
              );
            })}
          </span>
        ) : opts ? (
          <select data-help={"weathersettings." + p.split(".")[0]} className="rounded border px-2 py-0.5" value={val ?? ""} disabled={locked || reset} onChange={(e) => set(p, e.target.value)}>
            {opts.map((o) => <option key={o} value={o}>{optLabel(o)}</option>)}
          </select>
        ) : type === "boolean" ? (
          <input data-help={"weathersettings." + p.split(".")[0]} type="checkbox" checked={!!val} disabled={locked || reset} onChange={(e) => set(p, e.target.checked)} />
        ) : (
          <input data-help={"weathersettings." + p.split(".")[0]}
            type={p === "openmeteo.apiKey" ? "password" : type === "number" ? "number" : "text"}
            placeholder={p === "openmeteo.apiKey" && info.apiKeySet ? "Schlüssel gesetzt (neuer Wert ersetzt ihn)" : undefined}
            className={`rounded border px-2 py-0.5 ${type === "number" ? "w-28" : "w-80 max-w-full"}`}
            value={val ?? ""} disabled={locked || reset}
            onChange={(e) => set(p, e.target.value)}
          />
        )}
        {(isCustom || reset) && (
          <button data-help="weathersettings.reset" type="button" className="text-xs text-gray-500 underline" disabled={locked}
            title={`Standard: ${JSON.stringify(def)}`}
            onClick={() => set(p, reset ? toDraft(cur) : RESET)}>
            {reset ? "doch eigener Wert" : "Standard"}
          </button>
        )}
        {isCustom && !reset && <span className="text-[11px] text-blue-700">eigener Wert</span>}
        {reset && <span className="text-[11px] text-amber-700">wird auf Standard gesetzt</span>}
      </div>
    );
  };

  const src = status?.sources || {};
  return (
    <AdminSection helpId="weathersettings" title="Wetter-Einstellungen" description="Wählt Wetterdatenquellen und Grenzwerte für Kartenansicht und Wetterauswertung und bestimmt, ab wann Wetterlagen hervorgehoben werden.">
      <div className="grid gap-3 text-sm">
        <div className="rounded border bg-gray-50 p-2 text-xs">
          <div className="mb-1 flex items-center justify-between">
            <strong>Status</strong>
            <span className="flex gap-2">
              <button data-help="weathersettings.statusRefresh" type="button" className="underline" onClick={loadStatus}>aktualisieren</button>
              <button data-help="weathersettings.fetchNow" type="button" className="rounded border bg-white px-2 py-0.5" disabled={locked || busy} onClick={refreshNow}>
                {busy ? "Abruf läuft …" : "Jetzt abrufen"}
              </button>
            </span>
          </div>
          {status ? (
            <div className="grid gap-0.5">
              {["warnings", "measured", "nowcast", "forecast", "stations"].filter((k) => src[k]).map((k) => (
                <div key={k} className={src[k]?.error ? "text-red-700" : "text-gray-700"}>
                  {k === "warnings" ? "Warnungen" : k === "stations" ? `Messstationen (${src[k].count ?? 0})` : DS_LABEL[k]}
                  {src[k]?.provider ? ` [${info.providerLabels?.[src[k].provider] || src[k].provider}]` : ""}: {src[k]?.updatedAt ? `Stand ${fmt(src[k].updatedAt)}` : "kein Stand"}
                  {src[k]?.referenceTime ? ` · Modelllauf ${fmt(src[k].referenceTime)}` : ""}
                  {src[k]?.splits ? ` · ${src[k].splits}× Paket geteilt` : ""}
                  {src[k]?.error ? ` · Fehler: ${src[k].error}` : ""}
                </div>
              ))}
              <div className="text-gray-500">
                {status.area?.gridPoints ?? "?"} Rasterpunkte · {status.area?.gemeinden ?? "?"} Gemeinden · {status.area?.waters ?? "?"} Gewässer
                {status.configError ? ` · ${status.configError}` : ""}
              </div>
            </div>
          ) : <div className="text-gray-500">Lade Status …</div>}
        </div>

        {groups.map(([title, paths]) => (
          <fieldset key={title} className="rounded border px-3 py-2">
            <legend className="px-1 text-xs font-semibold text-gray-600">{title}</legend>
            {paths.map(field)}
          </fieldset>
        ))}

        <fieldset className="rounded border px-3 py-2 space-y-2">
          <legend className="px-1 font-semibold">Zusätzliche Messstationsquelle</legend>
          <div className="text-xs text-gray-600">GeoJSON-Quelle mit ID, Adresse und Feldzuordnung anlegen oder vollständig bearbeiten. Danach steht sie in der Anbieterauswahl zur Verfügung.</div>
          <input data-help="weathersettings.sourceName" aria-label="Neue Stations-ID" placeholder="z. B. land-stationen" className="border rounded px-2 py-1" value={draft.sourceName} disabled={locked} onChange={e=>set("sourceName",e.target.value)}/>
          <button data-help="weathersettings.sourceSample" type="button" className="border rounded px-2 ml-2" disabled={locked} onClick={()=>set("sourceDefinition",JSON.stringify(sampleSource,null,2))}>Beispiel einsetzen</button>
          <select data-help="weathersettings.sourceLoad" aria-label="Stationsquelle bearbeiten" className="border rounded ml-2" disabled={locked} value="" onChange={e=>{
            const name=e.target.value;if(!name)return;
            const {error,...source}=info.effective.stationSources[name];
            setDraft(d=>({...d,sourceName:name,sourceDefinition:JSON.stringify(source,null,2)}));
          }}><option value="">Vorhandene Quelle laden …</option>{Object.keys(info.effective.stationSources||{}).map(n=><option key={n} value={n}>{n}</option>)}</select>
          <textarea data-help="weathersettings.sourceDefinition" aria-label="Stationsdefinition" rows={7} className="block w-full border rounded p-2 font-mono text-xs" value={draft.sourceDefinition} disabled={locked} onChange={e=>set("sourceDefinition",e.target.value)}/>
          <label className="block">Eigene Quelle beim Speichern entfernen: <select data-help="weathersettings.sourceDelete" className="border rounded" disabled={locked} value={draft.sourceDelete} onChange={e=>set("sourceDelete",e.target.value)}>
            <option value="">Keine</option>
            {Object.keys(info.effective.stationSources||{}).filter(n=>!Object.hasOwn(info.defaults.stationSources||{},n)).map(n=><option key={n} value={n}>{n}</option>)}
          </select></label>
        </fieldset>
        <div className="text-xs text-gray-500">
          Gespeichert in {info.configFile} (nur abweichende Werte). Grenzen werden beim Speichern geprüft – angezeigt wird danach der gültige Wert.
          Anbieter umschalten wirkt beim nächsten Abruf (oder „Jetzt abrufen“). Adressen und Datensätze nur ändern, wenn der Anbieter sie umstellt.
        </div>
        {info.configError && <div className="text-red-700">{info.configError}</div>}
        {msg && <div className="text-emerald-700">{msg}</div>}
        {err && <div className="text-red-700">{err}</div>}
      </div>
    </AdminSection>
  );
}
