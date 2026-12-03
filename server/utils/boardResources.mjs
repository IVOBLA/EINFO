// Compute the complete resource change before mutating the board.
export const cardKind = card =>
  ["incident", "section", "area"].includes(card?.cardKind)
    ? card.cardKind : card?.isArea ? "section" : "incident";

export const isBrigadeVehicle = vehicle => !!vehicle?.id && !vehicle.cloneOf &&
  vehicle.isClone !== true && vehicle.clone !== true && vehicle.clone !== "clone";

export function planAssignment(board, vehicles, targetId, expectedSources = {}) {
  const cards = Object.entries(board.columns).flatMap(([col, column]) =>
    (column.items || []).filter(card => !card.archived).map(card => ({col, card, arr: column.items, i: column.items.indexOf(card)})));
  const target = cards.find(ref => ref.card.id === targetId);
  if (!target) return { status: 404, error: "Kachel nicht gefunden" };
  if (target.col === "erledigt") return { status: 409, error: "Erledigte Kachel kann keine Einheiten aufnehmen" };
  if (!vehicles.length) return { status: 404, error: "Keine Fahrzeuge gefunden" };
  const changes = [];
  for (const vehicle of new Map(vehicles.map(v => [String(v.id), v])).values()) {
    const id = String(vehicle.id);
    const sources = cards.filter(ref => ref !== target &&
      ref.card.assignedVehicles?.some(v => String(v) === id));
    if (sources.length > 1 || sources.some(ref => ref.col === "erledigt"))
      return { status: 409, error: "Widersprüchliche Fahrzeugzuordnung: " + vehicle.label };
    const source = sources[0];
    const already = target.card.assignedVehicles?.some(v => String(v) === id);
    if (source && expectedSources[id] !== source.card.id)
      return { status: 409, error: "Fahrzeug bereits anderweitig zugeordnet: " + vehicle.label };
    if (!source && Object.hasOwn(expectedSources, id) && !already)
      return { status: 409, error: "Fahrzeugzuordnung wurde inzwischen geändert: " + vehicle.label };
    if (vehicle.available === false && (!already || source))
      return { status: 409, error: "Fahrzeug nicht verfügbar: " + vehicle.label };
    if (!already || source) changes.push({vehicle, source, already});
  }
  return {target, changes};
}
