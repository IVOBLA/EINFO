// client/src/components/scan/ScanReferencePanel.jsx
// Im Protokollformular: der eingescannte Meldezettel als Vorlage – Hinweise, übernommene Ankreuzfelder und die
// Handschrift-Ausschnitte der beschriebenen Felder (zum Abtippen bzw. Prüfen der KI-Vorschläge).
import React, { useState } from "react";
import { scanImageUrl } from "../../utils/scanApi.js";

export default function ScanReferencePanel({ item, applied = [], suggestions = {}, onUseSuggestion = null }) {
  const [open, setOpen] = useState(true);
  if (!item) return null;
  const crops = (item.handwritten || []).filter((key) => item.fields?.[key]?.crop);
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
          {!!item.warnings?.length && (
            <ul className="list-disc pl-5 text-amber-800">
              {item.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          )}
          {!!applied.length && <div className="text-xs text-gray-700">Aus den Ankreuzfeldern übernommen: {applied.join(" · ")}</div>}
          {crops.length ? (
            <div className="grid gap-2 md:grid-cols-2">
              {crops.map((key) => {
                const f = item.fields[key];
                const s = suggestions[key];
                return (
                  <div key={key} className="bg-white border rounded p-2">
                    <div className="text-xs font-medium text-gray-700 mb-1">{f.label}</div>
                    <img src={scanImageUrl(item.id, f.crop)} alt={f.label} className="max-w-full max-h-48 border" />
                    {s?.text && (
                      <div className="mt-1 flex items-start gap-2 text-xs">
                        <span className="flex-1 text-gray-800"><span className="text-gray-500">KI-Vorschlag: </span>{s.text}</span>
                        {onUseSuggestion && <button type="button" className="px-2 py-0.5 border rounded hover:bg-gray-50" onClick={() => onUseSuggestion(key, s.text)}>Übernehmen</button>}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-gray-600">Keine Handschrift erkannt.</div>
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
