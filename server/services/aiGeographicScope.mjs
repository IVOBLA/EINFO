import {validPegelBbox} from "./regionalPegelScope.mjs";
// The AI area is independent of RAG, map filters and the hydro acquisition area.
export const validAiBbox = validPegelBbox;
export function resolveAiBbox(incident, weather) {
  return validAiBbox(incident) ? [...incident] : validAiBbox(weather) ? [...weather] : null;
}
export function inAiBbox(p, b) {
  return validAiBbox(b) && Number.isFinite(p?.lat) && Number.isFinite(p?.lon) &&
    p.lon >= b[0] && p.lon <= b[2] && p.lat >= b[1] && p.lat <= b[3];
}
