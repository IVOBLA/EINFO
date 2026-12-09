// client/src/components/scan/ScanReferencePanel.jsx
// Im Protokollformular: der eingescannte Meldezettel als Vorlage – Hinweise, übernommene Ankreuzfelder und die
// Handschrift-Ausschnitte der beschriebenen Felder (zum Abtippen bzw. Prüfen der KI-Vorschläge).
import React, { useState } from "react";
import { shouldShowScanSuggestion, newScanInformation, scanSuggestionKeys } from "../../utils/scanSuggestions.js";
import { scanImageUrl } from "../../utils/scanApi.js";

const AI_STATUS = {
  queued: "KI wartet auf freie Kapazität …",
  running: "KI liest die Handschrift …",
  done: "KI-Auswertung abgeschlossen – bitte die Formularwerte prüfen.",
  error: "KI-Auswertung unvollständig oder fehlgeschlagen",
  interrupted: "KI-Auswertung wurde unterbrochen (Neustart).",
};

export default function ScanReferencePanel({ item, applied = [], aiFilled = [], suggestions = {}, onUseSuggestion = null, onRetryAi = null, existingInformation = "", isSuggestionMatched = () => false, canEditOriginal = () => false, accepted = new Set() }) {
  const [open, setOpen] = useState(true);
  if (!item) return null;
  const allCrops = scanSuggestionKeys(item);
  const crops = allCrops.filter(key =>
    shouldShowScanSuggestion(suggestions[key],isSuggestionMatched(key,suggestions[key]?.text),accepted.has(key)));
  const matchingLabels = allCrops.filter(key=>!crops.includes(key)).map(key=>item.fields[key].label);
  const warnings = (item.warnings || []).filter(w=>!matchingLabels.some(label=>w.startsWith(label+": in der Meldung inzwischen bereits ausgefüllt")));
  return (
    <section className="mb-3 border border-blue-200 bg-blue-50/60 rounded p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <button type="button" className="font-medium text-blue-900" onClick={() => setOpen((v) => !v)}>
          {open ? "▾" : "▸"} Eingescannter Meldezettel{item.kind === "entry" ? ` – Ergänzungen zu NR ${item.nr}` : " – neuer Eintrag"}
        </button>
        <a className="text-xs text-blue-700 underline" href={scanImageUrl(item.id)} target="_blank" rel="noreferrer">Ganze Seite anzeigen</a>
      </div>
      {open && (
        <div className="mt-2 space-y-2">
          {!!warnings.length && (
            <ul className="list-disc pl-5 text-amber-800">
              {warnings.map((w) => <li key={w}>{w.replace("als Rückmeldung 1 übernehmen. Der ursprüngliche Meldungstext bleibt gesperrt.", "im Feld Information/Auftrag ergänzen. Der vorhandene Meldungstext bleibt erhalten.")}</li>)}
            </ul>
          )}
          {!!applied.length && <div className="text-xs text-gray-700">Aus den Ankreuzfeldern übernommen: {applied.join(" · ")}</div>}
          {item.ai && crops.length > 0 && (
            <div className={`text-xs flex flex-wrap items-center gap-2 ${["error", "interrupted"].includes(item.ai.status) ? "text-rose-700" : "text-blue-900"}`}>
              <span>
                {AI_STATUS[item.ai.status] || ""}
                {item.ai.status === "running" && item.ai.total ? ` (${item.ai.done || 0}/${item.ai.total})` : ""}
                {item.ai.status === "error" && item.ai.error ? `: ${item.ai.error}` : ""}
              </span>
              {onRetryAi && ["error", "interrupted"].includes(item.ai.status) && (
                <button type="button" className="px-2 py-0.5 border rounded bg-white hover:bg-gray-50" onClick={onRetryAi}>KI erneut starten</button>
              )}
            </div>
          )}
          {!!aiFilled.length && <div className="text-xs text-blue-900">Von der KI vorbefüllt (bitte prüfen): {aiFilled.join(" · ")}</div>}
          {crops.length ? (
            <div className="grid gap-2 md:grid-cols-2">
              {crops.map((key) => {
                const f = item.fields[key];
                const s = suggestions[key];
                const addition = key === "informationAddition";
                const proposal = addition ? newScanInformation(existingInformation, s?.text) : s?.text;
                const coreAddition = item.kind === "entry" && ["informationAddition","anvon","kanal"].includes(key);
                const canUse = onUseSuggestion && (!coreAddition || canEditOriginal(key));
                return (
                  <div key={key} className="bg-white border rounded p-2">
                    <div className="text-xs font-medium text-gray-700 mb-1">{f.label}</div>
                    <img src={scanImageUrl(item.id, f.crop)} alt={f.label} className="max-w-full max-h-48 border" />
                    {s?.error && <div className="mt-1 text-xs text-rose-700">Handschrift nicht vollständig erkannt – bitte prüfen oder abtippen.</div>}
                    {!s && item.ai?.status === "error" && <div className="mt-1 text-xs text-rose-700">Noch nicht ausgewertet.</div>}
                    {proposal && (
                      <div className="mt-1 flex items-start gap-2 text-xs">
                        <span className="flex-1 text-gray-800 whitespace-pre-wrap"><span className="text-gray-500">{s?.error ? "Teilvorschlag: " : "KI-Vorschlag: "}</span>{proposal}</span>
                        {canUse && <button type="button" className="px-2 py-0.5 border rounded hover:bg-gray-50" onClick={() => onUseSuggestion(key, proposal)}>{addition ? "In Information/Auftrag ergänzen" : "Übernehmen"}</button>}
                      </div>
                    )}
                    {coreAddition && canEditOriginal(key) && <div className="mt-1 text-xs text-gray-600">Direkt im Feld {addition ? "Information/Auftrag" : f.label} ergänzen oder korrigieren.</div>}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-gray-600">{allCrops.length ? "Keine offenen Handschrift-Vorschläge." : "Keine Handschrift erkannt."}</div>
          )}
          <div className="text-xs text-gray-500">
            Bitte alle Angaben mit dem Zettel vergleichen. Erst „Speichern“ übernimmt die Meldung; danach wird der Scan in der
            Dateiablage unter „Meldezettel-Scans“ abgelegt.
          </div>
        </div>
      )}
    </section>
  );
}
