import EtbTransferButton from "./EtbTransferButton.jsx";
import { incidentEtbPrefill } from "../utils/etbPrefill.js";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useIncidentMail } from "../hooks/useIncidentMail";
import { normalizeLatLng, openIncidentPrintWindow } from "../utils/incidentPrint";
import {operationalHeaders,withOperationalRevision} from "../utils/operationalScope.js";
import IncidentWeather from "./IncidentWeather.jsx"; // Wetter an der Einsatzstelle
import ResponsibleContactField, { responsibleSummary, responsiblePayload } from "./ResponsibleContactField.jsx";
const DEFAULT_AREA_COLOR = "#2563eb";
function formatAreaLabel(card = {}) {
  const idPart = card?.humanId ? String(card.humanId) : "";
  const titlePart = card?.content ? String(card.content) : "";
  const joined = [idPart, titlePart].filter(Boolean).join(" – ");
  return joined || idPart || titlePart || "Abschnitt";
}

function initForm(info = {}) {
  return {
    title: info?.content || "",
    typ: info?.typ || info?.type || "",
    ort: info?.additionalAddressInfo || info?.ort || "",
    description: info?.description || "",
    cardKind: info?.cardKind || (info?.isArea ? "section" : "incident"),
    isArea: !!info?.isArea,
    areaCardId: info?.isArea && info.cardKind !== "area" ? "" : info?.areaCardId || "",
    areaColor: info?.isArea
      ? info?.areaColor || DEFAULT_AREA_COLOR
      : info?.areaColor || "",
    responsible: info?.responsible || null,
  };
}

export default function IncidentInfoModal({
  open,
  onClose,
  info = {},
  canEdit = false,
  contactOnly = false,
  canEditContact = false,
  onSave,
  areaOptions = [],
  areaLabelById = new Map(),
  forceEdit = false,
  types = [],
  // Lagekarte-Verknüpfung: in der Lagekarte anzeigen / Verknüpfung aufheben (Zeichnung und Kachel bleiben)
  onShowInLagekarte,
  onUnlinkMap,
  // Vorschlag aus der Lagekarte für die Bezeichnung (Übernahme nur durch Speichern im Standarddialog)
  titleSuggestion = "",
}) {
  if (!open) return null;

  const canUseIncidentActions = canEdit && !contactOnly;
  const isEditableCard = useMemo(
    () => info?.isEditable !== false,
    [info?.isEditable]
  );
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [form, setForm] = useState(() => initForm(info));
  const [error, setError] = useState("");
  const [uploads, setUploads] = useState([]);
  const [uploadsLoading, setUploadsLoading] = useState(false);
  const [uploadQrOpen, setUploadQrOpen] = useState(false);
  const [uploadInvite, setUploadInvite] = useState(null);
  const [uploadInviteLoading, setUploadInviteLoading] = useState(false);
  const [uploadInviteError, setUploadInviteError] = useState("");
  const [ttlMinutes, setTtlMinutes] = useState(60);
  const [smsPhone, setSmsPhone] = useState("");
  const [linkCopied, setLinkCopied] = useState(false);
  const { mailBusy, mailFeedback, sendMail, resetMailFeedback } = useIncidentMail();

  const alarmzeitSource = info?.timestamp;
  const alarmzeit = alarmzeitSource
    ? new Date(alarmzeitSource).toLocaleString("de-AT", { timeZone: "Europe/Vienna", hour12: false })
    : "—";

  const locationCombined = useMemo(() => {
    const locParts = [];
    if (info.location) locParts.push(String(info.location));
    if (Number.isFinite(info.latitude) && Number.isFinite(info.longitude)) {
      locParts.push(`(${info.latitude}, ${info.longitude})`);
    }
    return locParts.length ? locParts.join(" ") : undefined;
  }, [info]);

  const areaSelectOptions = useMemo(
    () => areaOptions.filter((opt) => opt.id !== info?.id),
    [areaOptions, info?.id]
  );

  const areaDisplayLabel = useMemo(() => {
    if (info?.isArea && info.cardKind !== "area") {
      return formatAreaLabel(info);
    }
    if (!info?.areaCardId) return "—";
    const fromMap = areaLabelById.get(info.areaCardId);
    if (fromMap) return fromMap;
    const opt = areaOptions.find((o) => o.id === info.areaCardId);
    if (opt) return opt.label;
    return String(info.areaCardId);
  }, [info, areaLabelById, areaOptions]);

  useEffect(() => {
    const next = initForm(info);
    if (titleSuggestion && forceEdit) next.title = titleSuggestion;
    setForm(next);
    setError("");
    setBusy(false);
    if (forceEdit && (contactOnly ? canEditContact : canEdit && isEditableCard)) {
      setEditing(true);
    } else {
      setEditing(false);
    }
  }, [info, forceEdit, canEdit, contactOnly, canEditContact, isEditableCard, open, titleSuggestion]);

  useEffect(() => {
    resetMailFeedback();
  }, [info?.id, open, resetMailFeedback]);

  useEffect(() => {
    const incidentId = String((info?.operationalScope?info.id:info?.humanId) || "").trim();
    if (contactOnly || !open || !incidentId) {
      setUploads([]);
      setUploadsLoading(false);
      return;
    }
    const loadUploads = async () => {
      setUploadsLoading(true);
      try {
        const response = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/uploads`,{headers:operationalHeaders(info),credentials:"include"});
        if (!response.ok) throw new Error("Uploads konnten nicht geladen werden.");
        const data = await response.json();
        setUploads(Array.isArray(data) ? data : []);
      } catch {
        setUploads([]);
      } finally {
        setUploadsLoading(false);
      }
    };
    loadUploads();
  }, [contactOnly, open, info?.humanId,info?.id,info?.operationalScope]);

  useEffect(() => {
    if (!canUseIncidentActions || !uploadQrOpen) {
      setSmsPhone("");
      setUploadInvite(null);
      setUploadInviteError("");
      setUploadInviteLoading(false);
      setTtlMinutes(60);
      return;
    }
    const incidentId = String((info?.operationalScope?info.id:info?.humanId) || "").trim();
    if (!incidentId) {
      setUploadInviteError("Keine Einsatz-ID vorhanden.");
      return;
    }
    let cancelled = false;
    const loadInvite = async () => {
      setUploadInviteLoading(true);
      setUploadInviteError("");
      try {
        const response = await fetch(`/api/incidents/${encodeURIComponent(incidentId)}/upload-invite`, {
          method: "POST",
          headers: { "Content-Type": "application/json",...operationalHeaders(info) },
          body: JSON.stringify(withOperationalRevision({ ttlMinutes },info)),
        });
        const data = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok || !data?.ok) {
          throw new Error(data?.error || "Upload-Link konnte nicht erzeugt werden.");
        }
        setUploadInvite(data);
      } catch (err) {
        if (!cancelled) setUploadInviteError(err?.message || "Upload-Link konnte nicht erzeugt werden.");
      } finally {
        if (!cancelled) setUploadInviteLoading(false);
      }
    };
    loadInvite();
    return () => { cancelled = true; };
  }, [canUseIncidentActions, uploadQrOpen, info?.humanId,info?.id,info?.operationalScope,info?.revision,ttlMinutes]);

  const normalizedPhone = useMemo(() => {
    const raw = String(smsPhone || "").trim();
    return raw.replace(/(?!^\+)\+/g, "").replace(/[^0-9+]/g, "");
  }, [smsPhone]);

  const smsBody = useMemo(() => {
    if (!uploadInvite?.uploadUrl || !uploadInvite?.incidentId) return "";
    return `EINFO: Upload zum Einsatz ${uploadInvite.incidentId}\nLink: ${uploadInvite.uploadUrl}`;
  }, [uploadInvite]);

  const qrPayload = useMemo(() => {
    if (!smsBody) return "";
    if (normalizedPhone) {
      return `smsto:${normalizedPhone}?body=${encodeURIComponent(smsBody)}`;
    }
    return `smsto:?body=${encodeURIComponent(smsBody)}`;
  }, [normalizedPhone, smsBody]);

  const copyTextToClipboard = useCallback(async (text) => {
    if (!text) return false;

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback mit execCommand
      }
    }

    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "absolute";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      const copied = document.execCommand("copy");
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }, []);


  const close = () => {
    if (busy) return;
    setEditing(false);
    setError("");
    onClose?.();
  };

  const openUploadFile = (url) => {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const startEdit = () => {
    if (contactOnly ? !canEditContact : !canEdit || !isEditableCard) return;
    setForm(initForm(info));
    setError("");
    setEditing(true);
  };

  const cancelEdit = () => {
    if (busy) return;
    setForm(initForm(info));
    setError("");
    setEditing(false);
  };

  const handlePrint = async () => {
    if (!canUseIncidentActions || printing) return;

    const title = info?.content || "";
    const type = info?.typ || info?.type || "";
    const locationLabel = info?.location || info?.additionalAddressInfo || info?.ort || "";
    const notes = info?.description || "";
    const coords = normalizeLatLng({
      lat: info?.latitude ?? info?.lat,
      lng: info?.longitude ?? info?.lng,
    });
    const areaLabelForPrint = info?.cardKind !== "section" && areaDisplayLabel && areaDisplayLabel !== "—"
      ? areaDisplayLabel
      : "";
    const incidentIdForPrint = [info?.humanId, info?.content, info?.id]
      .map((v) => (v != null ? String(v).trim() : ""))
      .find((v) => v);

    setPrinting(true);
    try {
      await openIncidentPrintWindow({
        title,
        type,
        locationLabel,
        notes,
        cardKind: info?.cardKind,
        isArea: !!info?.isArea,
        areaColor: info?.isArea ? info?.areaColor || DEFAULT_AREA_COLOR : undefined,
        areaLabel: areaLabelForPrint || undefined,
        coordinates: coords,
        incidentId: incidentIdForPrint,
      });
    } catch (err) {
      const msg = err?.message || err || "Drucken fehlgeschlagen.";
      alert(typeof msg === "string" ? msg : String(msg));
    } finally {
      setPrinting(false);
    }
  };

  const handleSave = async (e) => {
    e?.preventDefault?.();
    if (!onSave || !info?.id) {
      setEditing(false);
      return;
    }
    if (contactOnly) {
      if (!canEditContact) { setError("Keine Kontakt-Bearbeitungsberechtigung"); return; }
      const responsible = responsiblePayload(form.responsible);
      if (JSON.stringify(responsible) === JSON.stringify(responsiblePayload(initForm(info).responsible))) { setEditing(false); return; }
      setBusy(true); setError("");
      try { await onSave(info.id,{responsible}); setEditing(false); }
      catch (err) { setError(err?.message || "Speichern fehlgeschlagen."); }
      finally { setBusy(false); }
      return;
    }
    const nextTitle = (form.title || "").trim();
    if (!nextTitle) {
      setError("Titel darf nicht leer sein.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave(info.id, {
        title: nextTitle,
        typ: form.isArea ? "" : (form.typ || "").trim(),
        cardKind: form.cardKind,
        ort: (form.ort || "").trim(),
        description: (form.description || "").trim(),
        isArea: !!form.isArea,
        areaCardId: form.cardKind === "section" ? null : form.areaCardId || null,
        areaColor: form.isArea ? form.areaColor || DEFAULT_AREA_COLOR : undefined,
        // Nur bei tatsächlicher Änderung senden (ein verborgener Kontakt bleibt sonst unverändert).
        ...(JSON.stringify(responsiblePayload(form.responsible)) !== JSON.stringify(responsiblePayload(initForm(info).responsible))
          ? { responsible: responsiblePayload(form.responsible) } : {}),
      });
      setEditing(false);
    } catch (err) {
      const msg = err?.message || "Speichern fehlgeschlagen.";
      setError(msg);
    } finally {
      setBusy(false);
    }
  };


  const Row = ({ label, value }) => (
    <div className="flex items-start gap-3 py-1">
      <div className="w-32 shrink-0 text-gray-600">{label}</div>
      <div className="flex-1 font-medium break-words">{value ?? "—"}</div>
    </div>
  );

  const renderEditForm = () => {
    return (
      <form onSubmit={handleSave} className="space-y-3">
        <div className="grid grid-cols-1 gap-2">
          <fieldset disabled={contactOnly || busy} className="grid grid-cols-1 gap-2">
          <label className="text-sm font-medium text-gray-700">
            Titel
            {titleSuggestion && forceEdit && form.title === titleSuggestion && titleSuggestion !== info?.content && (
              <span className="block text-xs text-sky-800">Vorschlag aus der Lagekarte – wird erst mit „Speichern“ übernommen (bisher: {info?.content || "—"})</span>
            )}
            <input
              className="mt-1 w-full border rounded px-2 py-1"
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              disabled={busy}
            />
          </label>

          {!form.isArea && <label className="text-sm font-medium text-gray-700">
            Typ
            <input
              className="mt-1 w-full border rounded px-2 py-1"
              value={form.typ}
              onChange={(e) => setForm((prev) => ({ ...prev, typ: e.target.value }))}
              list="incident-info-types"
              disabled={busy}
            />
            <datalist id="incident-info-types">
              {(types || []).map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>}

          <label className="text-sm font-medium text-gray-700">
            Ort
            <input
              className="mt-1 w-full border rounded px-2 py-1"
              value={form.ort}
              onChange={(e) => setForm((prev) => ({ ...prev, ort: e.target.value }))}
              disabled={busy}
            />
          </label>

          <label className="text-sm font-medium text-gray-700">
            Alarmzeit
            <input
              className="mt-1 w-full border rounded px-2 py-1 bg-gray-100"
              value={alarmzeit}
              disabled
              readOnly
            />
          </label>

          <label className="text-sm font-medium text-gray-700">
            Notiz
            <textarea
              className="mt-1 w-full border rounded px-2 py-1 resize-y min-h-[90px]"
              value={form.description}
              onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              disabled={busy}
            />
          </label>

          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <label className="text-sm font-medium">
              Kachelart
              <select className="border rounded px-2 py-1 ml-2" value={form.cardKind} disabled={busy}
                onChange={e => { const kind = e.target.value; setForm(prev => ({
                  ...prev, cardKind: kind, isArea: kind !== "incident",
                  areaCardId: kind === "section" ? "" : prev.areaCardId,
                  areaColor: kind === "area" ? prev.areaColor || "#9333ea" : prev.areaColor || DEFAULT_AREA_COLOR
                })); }}>
                <option value="incident">Einsatz</option>
                <option value="section">Abschnitt</option>
                <option value="area">Freier Bereich</option>
              </select>
            </label>
            {form.cardKind !== "section" && (
              <select
                className="border rounded px-2 py-1 text-sm"
                value={form.areaCardId}
                onChange={(e) => setForm((prev) => ({ ...prev, areaCardId: e.target.value }))}
                disabled={busy || areaSelectOptions.length === 0}
              >
                <option value="">— Abschnitt auswählen —</option>
                {areaSelectOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>{opt.label}</option>
                ))}
              </select>
            )}
          </div>
          {form.cardKind !== "section" && areaSelectOptions.length === 0 && (
            <p className="text-xs text-gray-500">Noch keine Abschnitte vorhanden.</p>
          )}
		  {form.isArea && (
            <div className="flex items-center justify-between gap-3 text-sm text-gray-700">
              <span>Farbe</span>
              <input
                type="color"
                className="h-9 w-16 border rounded cursor-pointer"
                value={form.areaColor || DEFAULT_AREA_COLOR}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    areaColor: e.target.value,
                  }))
                }
                disabled={busy}
              />
            </div>
          )}
          </fieldset>
          <ResponsibleContactField value={form.responsible} onChange={(r) => setForm((prev) => ({ ...prev, responsible: r }))} disabled={busy || (contactOnly && !canEditContact)} idPrefix="edit-responsible" />
        </div>

        
		 {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button
type="button"
            className="px-3 py-1.5 rounded border"
            onClick={cancelEdit}
            disabled={busy}
          >
             Abbrechen
          </button>
		   <button
            type="submit"
            className="px-3 py-1.5 rounded bg-emerald-600 text-white disabled:opacity-60"
            disabled={busy}
          >
            {busy ? "Speichern…" : "Speichern"}
          </button>
        </div>
      </form>
    );
  };

  return (
    <>
      <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={close} />
      <div role="dialog" aria-modal="true" aria-label="Einsatz-Info" className="relative z-[101] w-[min(92vw,640px)] rounded-xl bg-white shadow-xl p-4 md:p-6">
        <div className="flex items-center justify-between mb-3 gap-2">
          <h2 className="text-lg md:text-xl font-bold">Einsatz-Info</h2>
          <div className="flex flex-wrap items-center gap-2">
            {!contactOnly && <>
            {info?.id&&<EtbTransferButton reference={{incidentId:String(info.id),label:"Einsatzstelle "+(info.humanId||info.id),prefill:incidentEtbPrefill(info)}} />}
            {canUseIncidentActions && <button
              type="button"
              className="px-3 py-1.5 rounded border bg-white text-sm hover:bg-gray-50 disabled:opacity-60"
              onClick={() => sendMail(info)}
              disabled={mailBusy || !info}
            >
              {mailBusy ? "Sende…" : "Mail senden"}
            </button>}
            {canEdit && isEditableCard  && !editing && (
              <button
                type="button"
                className="px-3 py-1.5 rounded border bg-white text-sm hover:bg-gray-50"
                onClick={startEdit}
              >
                Bearbeiten
              </button>
            )}
            {canUseIncidentActions && <button
              type="button"
              className="px-3 py-1.5 rounded border bg-white text-sm hover:bg-gray-50 disabled:opacity-60"
              onClick={() => setUploadQrOpen(true)}
              disabled={!info?.humanId}
            >
              Bild anfordern
            </button>}
            {canUseIncidentActions && <button
              type="button"
              className="px-3 py-1.5 rounded border bg-white text-sm hover:bg-gray-50 disabled:opacity-60"
              onClick={handlePrint}
              disabled={printing}
            >
              {printing ? "Drucken…" : "Drucken"}
            </button>}
            </>}
            {contactOnly && canEditContact && !editing && <button type="button" className="px-3 py-1.5 rounded border bg-white text-sm hover:bg-gray-50" onClick={startEdit}>{info.responsible?"Kontakt bearbeiten":"Kontakt erfassen"}</button>}
            <button
              className="h-8 w-8 rounded-full bg-gray-200 hover:bg-gray-300 flex items-center justify-center"
              onClick={close}
              aria-label="Schließen"
              title="Schließen"
            >
              <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true">
                <path d="M1 1 L11 11 M11 1 L1 11" stroke="black" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {mailFeedback && (
          <div
            className={`mb-3 rounded border px-3 py-2 text-sm ${
              mailFeedback.type === "error"
                ? "border-red-200 bg-red-50 text-red-700"
                : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {mailFeedback.message}
          </div>
        )}

        {editing ? (
          renderEditForm()
        ) : (
          <>
            <div className="space-y-1">
              <Row label="Titel" value={info.content} />
              <Row label="Kachelart" value={info.cardKind === "area" ? "Freier Bereich" : info.isArea ? "Abschnitt" : "Einsatz"} />
              {!info.isArea && <Row label="Typ" value={info.typ || info.type} />}
              <Row label="Einsatz ID" value={info.humanId} />
              <Row label="Alarmzeit" value={alarmzeit} />
              <Row label="Alarmiert" value={info.alerted} />
              <Row label="Notiz" value={info.description} />
              <Row label="Adresse" value={info.additionalAddressInfo || info.ort} />
              <Row label="Location" value={locationCombined} />
              <Row label="Verantwortlich" value={info.responsible ? (
                <span data-testid="info-responsible">
                  {responsibleSummary(info.responsible)}
                  {info.responsible.channelHidden && <span className="block text-xs text-gray-500">Kontaktmöglichkeit für Ihre Rolle nicht freigegeben</span>}
                  {info.responsible.contactMissing && <span className="block text-xs text-amber-700">Kontakt nicht mehr in der Kontaktdatenbank – Angaben bitte prüfen</span>}
                </span>) : "—"} />
              <Row label="Lagekarte" value={info.mapLink ? (
                <span className="inline-flex flex-wrap items-center gap-2" data-testid="info-maplink">
                  <span title="Mit einer Zeichnung der Lagekarte verknüpft; die Grenze wird automatisch abgeglichen">
                    verknüpft ({info.mapLink.geometryType === "Point" ? "Punkt" : "Fläche"})
                  </span>
                  {!contactOnly && onShowInLagekarte && <button type="button" className="text-xs px-2 py-0.5 rounded border hover:bg-gray-50"
                    title="Verknüpfte Zeichnung in der Lagekarte anzeigen" onClick={() => onShowInLagekarte(info)}>In Lagekarte zeigen</button>}
                  {!contactOnly && onUnlinkMap && canEdit && <button type="button" className="text-xs px-2 py-0.5 rounded border text-red-700 hover:bg-red-50"
                    title="Nur die Verknüpfung aufheben – Kachel, Kräfte und Zeichnung bleiben bestehen"
                    onClick={() => { if (window.confirm("Sind Sie sicher? Die Verknüpfung mit der Lagekarte wird aufgehoben. Kachel, Kräfte und Zeichnung bleiben bestehen.")) onUnlinkMap(info); }}>
                    Verknüpfung aufheben</button>}
                </span>) : "nicht verknüpft"} />
              <Row
                label="Abschnitt"
                value={
                  info.isArea && info.cardKind !== "area" && info.areaColor
                    ? (
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="h-4 w-4 rounded border"
                            style={{ backgroundColor: info.areaColor, borderColor: info.areaColor }}
                            aria-hidden
                          />
                          {areaDisplayLabel}
                        </span>
                      )
                    : areaDisplayLabel
                }
              />
              {/* Wetter an der Einsatzstelle (eigene Komponente) */}
              {!contactOnly && <IncidentWeather lat={info?.latitude ?? info?.lat} lng={info?.longitude ?? info?.lng} />}
              {!contactOnly && <div className="py-2">
                <div className="text-gray-600 mb-2">Uploads</div>
                {uploadsLoading ? (
                  <div className="text-sm text-gray-500">Lade Uploads…</div>
                ) : uploads.length === 0 ? (
                  <div className="text-sm text-gray-500">Keine Uploads vorhanden.</div>
                ) : (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {uploads.map((file) => (
                      <button
                        key={`${file.name}-${file.mtime}`}
                        type="button"
                        onClick={() => openUploadFile(file.url)}
                        className="h-20 w-20 shrink-0 rounded border border-gray-300 bg-gray-50 overflow-hidden text-xs text-gray-700"
                        title={file.name}
                      >
                        {file.kind === "image" ? (
                          <img src={file.url} alt={file.name} className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center px-1 text-center">
                            {String(file.name || "Datei").split(".").pop()?.slice(0, 6) || "Datei"}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>}
              {(!info.isArea || info.cardKind === "area") && info.areaColor && (
                <Row
                  label="Farbe"
                  value={
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="h-4 w-4 rounded border"
                        style={{ backgroundColor: info.areaColor, borderColor: info.areaColor }}
                        aria-hidden
                      />
                      {info.areaColor}
                    </span>
                  }
                />
              )}
            </div>

            <div className="mt-4 flex justify-end">
              <button
                className="px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                onClick={close}
              >
                OK
              </button>
            </div>
          </>
        )}
        </div>
      </div>
      {canUseIncidentActions && uploadQrOpen && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/50" onClick={() => setUploadQrOpen(false)} />
          <div className="relative z-[131] w-[min(92vw,420px)] rounded-xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold">Upload per QR</h3>
              <button
                type="button"
                className="rounded border px-2 py-1 text-sm"
                onClick={() => setUploadQrOpen(false)}
              >
                Schließen
              </button>
            </div>
            <label className="mb-2 block text-sm font-medium text-gray-700">
              Telefonnummer (optional)
              <input
                type="tel"
                value={smsPhone}
                onChange={(e) => setSmsPhone(e.target.value)}
                className="mt-1 w-full rounded border px-2 py-1"
                placeholder="+436601234567"
              />
            </label>
            <label className="mb-2 block text-sm font-medium text-gray-700">
              Gültigkeit
              <select
                value={ttlMinutes}
                onChange={(e) => setTtlMinutes(Number(e.target.value))}
                className="mt-1 w-full rounded border px-2 py-1"
                disabled={uploadInviteLoading}
              >
                <option value={60}>1 Stunde</option>
                <option value={120}>2 Stunden</option>
                <option value={240}>4 Stunden</option>
                <option value={480}>8 Stunden</option>
                <option value={720}>12 Stunden</option>
              </select>
            </label>
            {uploadInvite?.expiresAt && !uploadInviteLoading && (
              <p className="mb-2 text-xs text-gray-500">
                {(() => {
                  const exp = new Date(uploadInvite.expiresAt);
                  const remainMin = Math.max(0, Math.round((exp - Date.now()) / 60000));
                  const timeStr = exp.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", hour12: false });
                  return `Link gültig bis ${timeStr} (ca. ${remainMin} Min.)`;
                })()}
              </p>
            )}
            {uploadInviteLoading && <p className="text-sm text-gray-600">Lade Upload-Link…</p>}
            {uploadInviteError && <p className="rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-700">{uploadInviteError}</p>}
            {!uploadInviteLoading && !uploadInviteError && uploadInvite && (
              <>
                <div className="mt-3 flex justify-center rounded border bg-white p-3">
                  <img src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(qrPayload)}`} alt="Upload QR" className="h-[220px] w-[220px]" />
                </div>
                <div className="mt-2 text-xs text-gray-600 break-all">
                  SMS-Text: EINFO: Upload zum Einsatz {uploadInvite.incidentId}{"\n"}Link:{" "}
                  <a
                    href={uploadInvite.uploadUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 underline"
                  >
                    {uploadInvite.uploadUrl}
                  </a>
                </div>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    className="flex-1 rounded border px-2 py-1 text-sm"
                    onClick={async () => {
                      const copied = await copyTextToClipboard(uploadInvite.uploadUrl);
                      if (copied) {
                        setLinkCopied(true);
                        setTimeout(() => setLinkCopied(false), 2000);
                      }
                    }}
                  >
                    {linkCopied ? "Kopiert!" : "Link kopieren"}
                  </button>
                  {typeof navigator.share === "function" && (
                    <button
                      type="button"
                      className="flex-1 rounded border px-2 py-1 text-sm"
                      onClick={() =>
                        navigator.share({
                          title: `EINFO Upload ${uploadInvite.incidentId}`,
                          text: smsBody,
                          url: uploadInvite.uploadUrl,
                        })
                      }
                    >
                      Teilen
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
