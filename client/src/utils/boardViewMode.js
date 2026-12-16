export const BOARD_VIEW_MODE_KEY = "einfo_einsatzboard_view_mode";

export function readBoardViewMode(storage) {
  try {
    return (storage ?? globalThis.localStorage).getItem(BOARD_VIEW_MODE_KEY) === "bawz" ? "bawz" : "stab";
  } catch {
    return "stab";
  }
}

export function saveBoardViewMode(mode, storage) {
  try {
    (storage ?? globalThis.localStorage).setItem(BOARD_VIEW_MODE_KEY, mode === "bawz" ? "bawz" : "stab");
  } catch {
    // View switching still works if the browser blocks persistent storage.
  }
}

// This never mutates or removes cards from the actual Board.
export function selectDisplayedCards(items, mode) {
  if (mode === "bawz") return items;
  return items.filter(card =>
    card?.cardKind === "section" || card?.cardKind === "area" ||
    (card?.cardKind == null && card?.isArea === true)
  );
}

// Only these panels use the Stab/BAWZ card filter.
export function boardViewModeApplies(panels) {
  return panels.some(id => ["board", "sections", "contacts"].includes(id));
}
