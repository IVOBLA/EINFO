// client/src/components/admin/adminHelpPosition.js
// Reine Positionsberechnung für Hoverhelp und Panel-Hilfe (ohne DOM, testbar mit node --test).
const GAP = 8;

/** Position eines schwebenden Elements an einem Anker berechnen (unten bevorzugt, sonst oben). */
export function placeFloating(anchorRect, size, viewport) {
  const vw = viewport.width, vh = viewport.height;
  const width = Math.min(size.width, vw - 2 * GAP);
  let left = anchorRect.left + anchorRect.width / 2 - width / 2;
  left = Math.max(GAP, Math.min(left, vw - width - GAP));
  const below = vh - anchorRect.bottom - GAP;
  const above = anchorRect.top - GAP;
  const placeBelow = below >= size.height || below >= above;
  const maxHeight = Math.max(80, (placeBelow ? below : above) - GAP);
  const height = Math.min(size.height, maxHeight);
  const top = placeBelow ? anchorRect.bottom + GAP : Math.max(GAP, anchorRect.top - GAP - height);
  return { left, top, maxHeight, placement: placeBelow ? "bottom" : "top" };
}

