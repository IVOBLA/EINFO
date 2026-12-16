import React, { useEffect, useRef, useState } from "react";
import { usePlacesAutocomplete } from "../hooks/usePlacesAutocomplete";
import { geocodeAddress, normalizeLatLng, openIncidentPrintWindow } from "../utils/incidentPrint";
import { resolveNewCardTitle } from "../utils/newCardTitle.js";
import ResponsibleContactField, { responsiblePayload } from "./ResponsibleContactField.jsx";

const AREA_PRESETS = ["Bereitstellungsraum", "Reserve", "Sammelplatz", "Einsatzleitung", "Stabsstelle", "Versorgungsstelle", "Verpflegungsstelle", "Betreuungsstelle", "Patientenablage", "Hubschrauberlandeplatz", "Materiallager", "Ablösepunkt"];
const KIND_LABELS = { incident: "Einsatz", section: "Abschnitt", area: "Freier Bereich" };

// prefill (Anlage aus der Lagekarte): { title, cardKind, allowedKinds, areaColor, mapLink: { lid, geometry, style } }
export default function AddIncidentModal({ onClose, onCreate, types, areaOptions = [], prefill = null }) {
  const DEFAULT_AREA_COLOR = "#2563eb";
  const allowedKinds = Array.isArray(prefill?.allowedKinds) && prefill.allowedKinds.length ? prefill.allowedKinds : ["incident", "section", "area"];
  const [title, setTitle] = useState(prefill?.title || "");
  const [responsible, setResponsible] = useState(null);
  const [typ, setTyp] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [titleInvalid, setTitleInvalid] = useState(false);
  const titleRef = useRef(null);
  const [cardKind, setCardKind] = useState(allowedKinds.includes(prefill?.cardKind) ? prefill.cardKind : allowedKinds[0]);
  const isArea = cardKind !== "incident";
  const [areaCardId, setAreaCardId] = useState("");
  const [areaColor, setAreaColor] = useState(/^#[0-9a-f]{6}$/i.test(prefill?.areaColor || "") ? prefill.areaColor : DEFAULT_AREA_COLOR);
  const [notes, setNotes] = useState("");
  const [printing, setPrinting] = useState(false);

  // ⬇️ Fokus auf Typ-Dropdown
  const typRef = useRef(null);

  const {
    query: ortQuery,
    setQuery: setOrtQuery,
    predictions,
    getDetailsByPlaceId,
    resetSession,
    loading,
    error,
    clearPredictions,
  } = usePlacesAutocomplete({ country: "at", debounceMs: 300, minLength: 3 });

  useEffect(() => {
    // zuerst Typ fokussieren
    setTimeout(() => typRef.current?.focus(), 0);
  }, []);

  // Titel automatisch aus Typ (nur wenn Titel leer)
  useEffect(() => {
    const clean = (typ || "").replace(/^T\d+\s*,?\s*/i, "").trim();
    if (!title.trim() && clean) setTitle(clean);
  }, [typ]); // eslint-disable-line react-hooks/exhaustive-deps

  const placeDetailsRef = useRef(null);

  useEffect(() => {
    if (isArea) {
      if (cardKind === "section") setAreaCardId("");
      setAreaColor((prev) => prev || DEFAULT_AREA_COLOR);
    }
  }, [isArea, cardKind]);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (busy) return;
    const { title: finalTitle, error: validationError } = resolveNewCardTitle({ title, typ, cardKind });
    if (validationError) {
      setTitleInvalid(true);
      setSubmitError(validationError);
      titleRef.current?.focus();
      return;
    }
    setTitleInvalid(false);
    setSubmitError("");

    setBusy(true);
    try {
      let coords = null;
      let locationLabel = (ortQuery || "").trim();

      const stored = placeDetailsRef.current;
      if (stored) {
        const extracted = normalizeLatLng(stored.geometry?.location);
        if (extracted) coords = extracted;
        const formatted = stored.formatted_address || stored.name || "";
        if (formatted) locationLabel = formatted;
      }

      if (!coords && locationLabel) {
        const geo = await geocodeAddress(locationLabel);
        if (geo) {
          coords = { lat: geo.lat, lng: geo.lng };
          if (geo.formatted) locationLabel = geo.formatted;
        }
      }

      const cleanNotes = (notes || "").trim();

      await onCreate({
        title: finalTitle,
        ort: (ortQuery || "").trim(),
        typ: isArea ? "" : (typ || "").trim(),
        cardKind,
        isArea,
        areaCardId: cardKind === "section" ? null : areaCardId || null,
        areaColor: isArea ? areaColor : undefined,
        coordinates: coords,
        location: locationLabel,
        description: cleanNotes,
        responsible: responsiblePayload(responsible),
        ...(prefill?.mapLink ? { mapLink: prefill.mapLink } : {}),
      });
      setTitle("");
      setOrtQuery("");
      setTyp("");
      setCardKind("incident");
      setAreaCardId("");
      setAreaColor(DEFAULT_AREA_COLOR);
      setNotes("");
      setResponsible(null);
      placeDetailsRef.current = null;
      resetSession();
      clearPredictions();
      onClose?.();
    } catch (e) {
      setSubmitError("Kachel konnte nicht angelegt werden: " + (e?.message || "Unbekannter Fehler"));
    } finally {
      setBusy(false);
    }
  };

  const pickOrtPrediction = async (p) => {
    try {
      const details = await getDetailsByPlaceId(p.place_id, [
        "formatted_address",
        "geometry",
        "address_components",
        "place_id",
      ]);
      const addr = details?.formatted_address || p.description;
      setOrtQuery(addr);
      placeDetailsRef.current = details || null;
    } catch {
      placeDetailsRef.current = null;
      setOrtQuery(p.description);
    } finally {
      resetSession();
      clearPredictions();
    }
  };

  const handlePrint = async () => {
    if (printing) return;

    const cleanType = (isArea ? "" : typ || "").replace(/^T\d+\s*,?\s*/i, "").trim();
    const finalTitle = (title || cleanType).trim();
    const enteredOrt = (ortQuery || "").trim();
    const cleanNotes = (notes || "").trim();
    const selectedArea = areaOptions.find((opt) => String(opt.id) === String(areaCardId));

    try {
      setPrinting(true);

      let locationLabel = enteredOrt;
      let coords = null;

      const stored = placeDetailsRef.current;
      if (stored) {
        const extracted = normalizeLatLng(stored.geometry?.location);
        if (extracted) coords = extracted;
        const formatted = stored.formatted_address || stored.name || "";
        if (formatted) locationLabel = formatted;
      }

      await openIncidentPrintWindow({
        title: finalTitle,
        type: cleanType,
        locationLabel,
        notes: cleanNotes,
        isArea,
        cardKind,
        areaColor: isArea ? areaColor : undefined,
        areaLabel: cardKind !== "section" && selectedArea ? selectedArea.label : undefined,
        coordinates: coords,
        incidentId: finalTitle || cleanType || undefined,
      });
    } catch (e) {
      const message = e?.message || e || "Unbekannter Fehler";
      alert(`Drucken fehlgeschlagen: ${message}`);
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3">
      <form onSubmit={submit} className="bg-white rounded-xl shadow-lg w-[520px] max-w-full p-4 space-y-3">
        <h3 className="text-lg font-semibold">Einsatzkachel anlegen</h3>
        {prefill?.mapLink && (
          <p className="text-sm bg-sky-50 border border-sky-200 text-sky-900 rounded px-2 py-1" data-testid="lagekarte-prefill"
            title="Die Zeichnung bleibt in der Lagekarte bestehen und wird nach dem Speichern mit dieser Kachel verknüpft.">
            Geometrie aus der Lagekarte übernommen ({prefill.mapLink.geometry?.type === "Point" ? "Punkt" : "Fläche"}).
            Ohne Ortsangabe wird die Position aus der Zeichnung abgeleitet.
          </p>
        )}

        {/* ⬇️ Reihenfolge: Typ → Titel → Ort */}
        <div className="grid grid-cols-1 gap-2">
          <label className="text-sm font-medium">Kachelart
            <select className="border rounded px-2 py-1 w-full" value={cardKind} disabled={busy}
              onChange={e => { setCardKind(e.target.value); setTitleInvalid(false); setSubmitError(""); if (e.target.value !== "incident") setTyp(""); if (e.target.value === "area") setAreaColor("#9333ea"); }}>
              {allowedKinds.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
          </label>
          {/* Typ */}
          {!isArea && <select
            ref={typRef}
            className="border rounded px-2 py-1"
            value={typ}
            onChange={(e) => { setTyp(e.target.value); setTitleInvalid(false); setSubmitError(""); }}
          >
            <option value="">— Typ auswählen —</option>
            {(types || []).map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>}

          {cardKind === "area" && (
            <label className="text-sm font-medium">
              Bereichsart
              <select
                className="border rounded px-2 py-1 w-full"
                value={AREA_PRESETS.includes(title) ? title : ""}
                disabled={busy}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleInvalid(false);
                  setSubmitError("");
                  titleRef.current?.focus();
                }}
              >
                <option value="">Eigene Bezeichnung eingeben</option>
                {AREA_PRESETS.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </label>
          )}

          {/* Titel */}
          <label className="text-sm font-medium">
            {isArea ? "Bezeichnung *" : "Titel"}
            <input
              ref={titleRef}
              className={`border rounded px-2 py-1 w-full ${titleInvalid ? "border-red-600" : ""}`}
              placeholder={cardKind === "area" ? "z. B. Bereitstellungsraum" : isArea ? "z. B. Abschnitt Nord" : "Titel (wird aus Typ übernommen)"}
              value={title}
              aria-required={isArea}
              aria-invalid={titleInvalid}
              aria-describedby={titleInvalid ? "create-card-error" : undefined}
              disabled={busy}
              onChange={(e) => { setTitle(e.target.value); setTitleInvalid(false); setSubmitError(""); }}
            />
          </label>

          {/* Ort (nur Österreich) */}
          <div className="relative">
            <input
              className="border rounded px-2 py-1 w-full"
              placeholder="Ort (nur Österreich)"
              autoComplete="off"
              value={ortQuery}
              onChange={(e) => {
                placeDetailsRef.current = null;
                setOrtQuery(e.target.value);
              }}
            />
            {loading && (
              <div className="absolute z-10 mt-1 text-xs text-gray-500 bg-white border rounded px-2 py-1">Suche…</div>
            )}
            {error && (
              <div className="absolute z-10 mt-1 text-xs text-red-600 bg-white border rounded px-2 py-1">
                Fehler: {String(error)}
              </div>
            )}
            {!!predictions.length && (
              <ul className="absolute z-10 mt-1 w-full max-h-52 overflow-auto bg-white border rounded shadow">
                {predictions.map((p) => (
                  <li
                    key={p.place_id}
                    className="px-2 py-1 hover:bg-gray-100 cursor-pointer text-sm"
                    onClick={() => pickOrtPrediction(p)}
                    title={p.description}
                  >
                    {p.description}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Notiz */}
          <label className="text-sm font-medium text-gray-700">
            Notiz
            <textarea
              className="mt-1 w-full border rounded px-2 py-1 resize-y min-h-[90px]"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={busy}
            />
          </label>

          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            {cardKind !== "section" && (
              <select
                className="border rounded px-2 py-1 text-sm"
                value={areaCardId}
                onChange={(e) => setAreaCardId(e.target.value)}
                disabled={busy || areaOptions.length === 0}
              >
                <option value="">— Abschnitt auswählen —</option>
                {areaOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            )}
          </div>
          {isArea && (
            <div className="flex items-center justify-between gap-3 text-sm text-gray-700">
              <span>{cardKind === "area" ? "Bereichsfarbe" : "Abschnittsfarbe"}</span>
              <input
                type="color"
                className="h-9 w-16 border rounded cursor-pointer"
                value={areaColor}
                onChange={(e) => setAreaColor(e.target.value)}
                disabled={busy}
              />
            </div>
          )}
          {cardKind !== "section" && areaOptions.length === 0 && (
            <p className="text-xs text-gray-500">Noch keine Abschnitte vorhanden.</p>
          )}
          <ResponsibleContactField value={responsible} onChange={setResponsible} disabled={busy} idPrefix="create-responsible" />
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-xs text-gray-500">Informationen und Karte auf A4 drucken</span>
          <button
            type="button"
            onClick={handlePrint}
            className="px-3 py-1 rounded border bg-white hover:bg-gray-50 text-sm disabled:opacity-60"
            disabled={busy || printing}
          >
            {printing ? "Drucken…" : "Drucken"}
          </button>
        </div>


        {submitError && <p id="create-card-error" role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{submitError}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-3 py-1 rounded border" disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="px-3 py-1 rounded bg-emerald-600 text-white disabled:opacity-60" disabled={busy}>
            {busy ? "Anlegen…" : "Anlegen"}
          </button>
        </div>
      </form>
    </div>
  );
}
