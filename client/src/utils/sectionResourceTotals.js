// These totals are presentation-only. The board's original cards and their
// assignedVehicles/manualPersonnel fields remain the source of column KPIs.
const isSection = card => card?.cardKind === "section" ||
  (card?.cardKind == null && card?.isArea === true);

export function sectionResourceTotals(board, vehiclesById, cloneIds = new Set()) {
  const entries = Object.entries(board?.columns || {}).flatMap(([colId, col]) =>
    (col?.items || []).filter(card => card && !card.archived).map(card => ({card, done: colId === "erledigt"})));
  const sections = new Map();
  const add = (total, card, done) => {
    const ids = done ? card.everVehicles : card.assignedVehicles;
    for (const id of ids || []) {
      const key = String(id);
      if (!cloneIds.has(key)) total.vehicleIds.add(key);
    }
    const manual = done ? card.everPersonnel : card.manualPersonnel;
    if (Number.isFinite(manual)) total.persons += manual;
    else if (!done) {
      for (const id of ids || []) {
        const key = String(id);
        if (total.countedCrew.has(key)) continue;
        total.countedCrew.add(key);
        const crew = vehiclesById.get(id)?.mannschaft;
        if (Number.isFinite(crew)) total.persons += crew;
      }
    }
  };

  for (const {card, done} of entries) {
    if (!isSection(card)) continue;
    const total = {done, vehicleIds: new Set(), countedCrew: new Set(), persons: 0};
    add(total, card, done);
    sections.set(String(card.id), total);
  }
  for (const {card, done} of entries) {
    if (isSection(card) || card?.areaCardId == null) continue;
    const total = sections.get(String(card.areaCardId));
    // Active sections show current assignments across Neu/In Bearbeitung;
    // completed sections show historical resources of completed children.
    if (total && total.done === done) add(total, card, done);
  }
  return new Map([...sections].map(([id, total]) => [id, {
    vehicles: total.vehicleIds.size, persons: total.persons
  }]));
}
