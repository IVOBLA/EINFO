// client/src/utils/micSelect.js
//
// Mikrofon-Auswahl für die Spracheingabe. Die Geräte-IDs gelten nur für diesen Browser auf diesem
// Rechner (der Browser vergibt sie pro Website), deshalb wird die Wahl lokal im Browser gespeichert
// und nicht zentral im Adminpanel.

const KEY = "einfo.speech.micId";

export function getMicId() {
  try { return localStorage.getItem(KEY) || ""; } catch { return ""; }
}

export function setMicId(id) {
  try { id ? localStorage.setItem(KEY, id) : localStorage.removeItem(KEY); } catch { /* privat-Modus */ }
}

/** Audio-Constraints für getUserMedia (gewähltes Mikrofon, sonst Standard des Systems) */
export function micConstraints(id = getMicId()) {
  return {
    channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    ...(id ? { deviceId: { exact: id } } : {}),
  };
}

/**
 * Mikrofon-Stream öffnen. Ist das gespeicherte Mikrofon nicht mehr vorhanden (abgesteckt),
 * wird das Standard-Mikrofon genommen und die Auswahl zurückgesetzt.
 */
export async function openMic() {
  const id = getMicId();
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: micConstraints(id) });
  } catch (e) {
    if (id && (e?.name === "OverconstrainedError" || e?.name === "NotFoundError")) {
      setMicId("");
      return navigator.mediaDevices.getUserMedia({ audio: micConstraints("") });
    }
    throw e;
  }
}

/**
 * Liste der Mikrofone. Namen liefert der Browser erst nach erteilter Mikrofon-Berechtigung –
 * fehlen sie, wird einmal kurz das Mikrofon angefragt (Berechtigungsdialog) und sofort wieder geschlossen.
 */
export async function listMics() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  let devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
  if (devs.length && devs.every((d) => !d.label)) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
      devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
    } catch { /* ohne Berechtigung: nur unbenannte Geräte */ }
  }
  return devs
    .filter((d) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications")
    .map((d, i) => ({ id: d.deviceId, label: d.label || `Mikrofon ${i + 1}` }));
}

/** Spitzenpegel einer Aufnahme (0..1) – zur Erkennung von "kein Signal" */
export function peakLevel(pcm) {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; }
  return peak;
}
