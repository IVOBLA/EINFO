import React, { useMemo, useState } from "react";

const KIND_LABELS = { incident: "Einsatz", section: "Abschnitt", area: "Freier Bereich" };

// Bestehende Kachel auswählen und mit einer bereits gezeichneten Lagekarte-Geometrie verknüpfen
// (keine Neuanlage). Abschnitte brauchen eine Fläche; bereits verknüpfte und erledigte Kacheln
// werden nicht angeboten.
export default function LagekarteLinkModal({ board, geometryType, label = "", onLink, onClose }) {
  const [query, setQuery] = useState(label || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isPoint = geometryType === "Point";
  const candidates = useMemo(() => {
    const items = ["neu", "in-bearbeitung"].flatMap((col) => board?.columns?.[col]?.items || []);
    return items.filter((c) => !c.mapLink && !(isPoint && c.cardKind === "section"));
  }, [board, isPoint]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => `${c.humanId || ""} ${c.content || ""} ${c.ort || ""}`.toLowerCase().includes(q));
  }, [candidates, query]);
  // Bezeichnung aus der Lagekarte ist nur ein Suchvorschlag; ohne Treffer alle Kandidaten zeigen.
  const shown = filtered.length || !label || query !== label ? filtered : candidates;

  const choose = async (card) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await onLink(card); }
    catch (e) { setError(e?.message || "Verknüpfen fehlgeschlagen"); setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3">
      <div className="bg-white rounded-xl shadow-lg w-[560px] max-w-full p-4 space-y-3" role="dialog" aria-label="Mit bestehender Kachel verknüpfen">
        <h3 className="text-lg font-semibold">Zeichnung mit bestehender Kachel verknüpfen</h3>
        <p className="text-sm text-gray-600">
          Es wird keine neue Kachel angelegt. Status, Kräfte und Bezeichnung der gewählten Kachel bleiben unverändert;
          {isPoint ? " der Punkt" : " die Fläche"} wird als ihre Kartendarstellung übernommen.
        </p>
        <input className="border rounded px-2 py-1 w-full" placeholder="Suchen (Nummer, Bezeichnung, Ort)" value={query}
          onChange={(e) => setQuery(e.target.value)} disabled={busy} autoFocus />
        <ul className="max-h-72 overflow-auto border rounded divide-y" data-testid="lagekarte-link-candidates">
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" className="w-full text-left px-2 py-1.5 hover:bg-gray-50 disabled:opacity-50" disabled={busy} onClick={() => choose(c)}>
                <span className="inline-block h-3 w-3 rounded-sm border mr-2 align-middle" style={{ backgroundColor: c.areaColor || "transparent" }} aria-hidden />
                <span className="font-medium">{c.humanId} – {c.content}</span>
                <span className="text-xs text-gray-500 ml-2">{KIND_LABELS[c.cardKind] || ""}</span>
              </button>
            </li>
          ))}
          {!shown.length && <li className="px-2 py-2 text-sm text-gray-500">Keine passende, noch nicht verknüpfte Kachel vorhanden.</li>}
        </ul>
        {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{error}</p>}
        <div className="flex justify-end">
          <button type="button" className="px-3 py-1 rounded border" onClick={onClose} disabled={busy}>Abbrechen</button>
        </div>
      </div>
    </div>
  );
}
