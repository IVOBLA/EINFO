// Fixed geometry and pacing shared by both isolated recording suites.
export const VIEWPORT = Object.freeze({width: 1920, height: 1080});
export const DEVICE_SCALE = 1;
export const BEFORE_ACTION_MS = 2500;
export const AFTER_ACTION_MS = 3500;
export const AFTER_EXPLANATION_MS = 4000;
export const MIN_STEP_MS = 12000;
export const SPEECH_WPM = 105;
export const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export const stepHold = (speechMs, elapsedMs, requestedMs = 0) =>
  Math.max(AFTER_ACTION_MS, AFTER_EXPLANATION_MS, MIN_STEP_MS - elapsedMs,
    speechMs + AFTER_EXPLANATION_MS - elapsedMs, requestedMs);

// Each caption contains a short readable phrase; no giant paragraphs.
export function captionCues(text, start, end, maxChars = 76) {
  const groups = [];
  for (const word of text.trim().split(/\s+/)) {
    const last = groups.at(-1);
    if (!last || (last + " " + word).length > maxChars) groups.push(word);
    else groups[groups.length - 1] += " " + word;
  }
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  let position = start;
  return groups.map((group, i) => {
    const next = i === groups.length - 1 ? end : position + (end - start) * group.length / total;
    const cue = {start: position, end: next, text: group};
    position = next;
    return cue;
  });
}
