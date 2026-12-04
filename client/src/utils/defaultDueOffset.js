const FALLBACK_MINUTES = 10;

export function getFallbackDueOffsetMinutes() {
  return FALLBACK_MINUTES;
}

export function ensureValidDueOffset(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, num) : FALLBACK_MINUTES;
}
