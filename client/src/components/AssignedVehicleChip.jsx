import React from "react";
import { useDraggable } from "@dnd-kit/core";

/**
 * Chip einer bereits zugeordneten Einheit.
 * - ist selbst draggable (id: "ass:<cardId>:<vehicleId>")
 * - Doppelklick klont die Einheit (onClone)
 * - rotes X entfernt die Einheit von der Karte (onUnassign)
 * - NEU: near => Proximity-Pulse/Highlight
 */
export default function AssignedVehicleChip({
  cardId,
  vehicle,
  pillWidthPx = 160,
  onUnassign,
  onClone,
  near = false, 
  distKm = null,
  readonly = false,
  allowUnassign = !readonly,
  showUnknownCrew = false,
  compact = false,
  dragInstance = "",
}) {
  const id = `ass:${cardId}:${vehicle.id}${dragInstance?":"+dragInstance:""}`;

  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id,
    data: { type: "assigned", vehicleId: vehicle.id, fromCardId: cardId },
    disabled: readonly,
  });

  // A locked drag handle must not disable its independent remove action.
  const dragAttributes = readonly && allowUnassign ? {} : attributes;

  const style = {
    width: compact ? "100%" : pillWidthPx,
    transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...dragAttributes}
      {...listeners}
      className={`relative self-start border-2 ${compact?(!readonly?"rounded-md bg-blue-50 hover:bg-blue-100":"rounded-md bg-slate-100"):"rounded-2xl bg-white"} ${compact?(allowUnassign?"px-1 pr-6 py-1 min-h-8 flex items-center gap-1":"px-1 py-1 min-h-8 flex items-center gap-1"):"px-2 pr-9 py-1"} shadow-sm
                  select-none ${readonly ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"}
                  ${near ? "border-emerald-500 ring-2 ring-emerald-300" : compact?(readonly?"border-slate-300":"border-blue-500"):"border-red-300"}
                  ${isDragging ? "opacity-50" : ""}`}
      title={(compact?(vehicle.label||vehicle.id)+" – ":"")+(readonly
        ? "Einheit kann derzeit nicht verschoben werden"
        : onClone ? "Ziehen: auf andere Karte verschieben · Doppelklick: klonen" : "Ziehen: auf andere Karte verschieben")}
      onDoubleClick={() => { if (!readonly) onClone?.(vehicle.id, cardId); }}
      aria-disabled={readonly && !allowUnassign}
    >
      {compact&&!readonly&&<span aria-hidden="true" className="text-blue-700 text-base leading-none shrink-0">⠿</span>}
      {/* Proximity-Pulse (dezent) */}
      {near && (
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-0.5 rounded-2xl border-2 border-emerald-400/50 animate-ping"
        />
      )}

      {/* Zeile 1: Name */}
      <div className="text-[13px] font-semibold leading-5 truncate">
        {vehicle.label || vehicle.id}
      </div>
      {/* Zeile 2: Ort + 👥 */}
 {!compact&&<div className="text-[12px] text-gray-600 leading-4 truncate flex justify-between items-center">
   <span>{vehicle.ort || "—"} · 👥 {vehicle.mannschaft ?? (showUnknownCrew ? "–" : 0)}</span>
   {near && Number.isFinite(Number(distKm)) && (
     <span className="absolute top-1 right-8 text-[11px] tabular-nums text-gray-800 bg-gray-100 px-1.5 py-0.5 rounded whitespace-nowrap">
       {Number(distKm)} Km
     </span>
   )}
 </div>}

      {/* X-Button – stoppt Drag-Events */}
      {allowUnassign && (
      <button
        type="button"
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onUnassign?.(cardId, vehicle.id);
        }}
        title="Einheit entfernen"
        className={`absolute top-1/2 -translate-y-1/2 rounded-full bg-red-600 text-white shadow flex items-center justify-center ${compact?"right-0.5 h-4 w-4":"right-2 h-6 w-6"}`}
        aria-label="Einheit entfernen"
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M1 1 L11 11 M11 1 L1 11" stroke="white" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
      )}
    </div>
  );
}
