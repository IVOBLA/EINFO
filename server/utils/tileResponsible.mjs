// server/utils/tileResponsible.mjs
// Verantwortlicher und Kontaktmöglichkeit je Kachel (Einsatzstelle, Einsatzabschnitt, freier Bereich).
// Gespeichert als einsatzbezogene Momentaufnahme in incidents.details.responsible (Core). Bei Auswahl aus
// der Kontaktdatenbank (Config) wird zusätzlich die stabile Kontakt-ID gemerkt – keine zweite
// Kontaktdatenbank, keine Stammdatenpflege. Revision und Historie laufen über die Kachel selbst.
const fail = (message, status = 400) => Object.assign(new Error(message), {status});
export const CHANNEL_TYPES = Object.freeze(["phone", "mobile", "email", "radio", "fax", "other"]);
const clean = (v, max) => {
  if (v == null) return "";
  if (typeof v !== "string" || v.includes("\0")) throw fail("Verantwortlicher: Eingabe ungültig");
  const t = v.trim().replace(/\s+/g, " ");
  if (t.length > max) throw fail(`Verantwortlicher: höchstens ${max} Zeichen`);
  return t;
};

export function normalizeChannelType(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "telefon" || raw === "tel") return "phone";
  if (raw === "handy" || raw === "mobil") return "mobile";
  if (raw === "mail" || raw === "e-mail") return "email";
  if (raw === "funk" || raw === "funkrufname") return "radio";
  return CHANNEL_TYPES.includes(raw) ? raw : "other";
}

/**
 * Prüft die Eingabe aus dem Dialog. null/leer = Angaben entfernen.
 * @returns {null | {source:"contact"|"manual", contactId?:number, name:string, function:string,
 *   channel: null | {type:string, value:string, label:string}}}
 */
export function normalizeResponsibleInput(raw) {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) throw fail("Verantwortlicher ungültig");
  const name = clean(raw.name, 200), fn = clean(raw.function, 200);
  const ch = raw.channel && typeof raw.channel === "object" ? raw.channel : null;
  const channelValue = ch ? clean(ch.value, 200) : "";
  const channel = channelValue ? {type: normalizeChannelType(ch.type), value: channelValue, label: clean(ch.label, 100)} : null;
  let contactId = null;
  if (raw.contactId != null && raw.contactId !== "") {
    contactId = Number(raw.contactId);
    if (!Number.isSafeInteger(contactId) || contactId < 1) throw fail("Kontakt-ID ungültig");
  }
  if (!name && !fn && !channel && contactId == null) return null;
  if (!name && contactId == null) throw fail("Verantwortlicher: Name fehlt");
  return {source: contactId != null ? "contact" : "manual", ...(contactId != null ? {contactId} : {}), name, function: fn, channel};
}

/**
 * Ergänzt eine Auswahl aus der Kontaktdatenbank mit den dort gespeicherten Werten. Der Kontakt muss für
 * die Rollen des Bearbeiters sichtbar sein; der gewählte Kanal muss zum Kontakt gehören.
 */
export function mergeContact(input, contact) {
  if (!input || input.source !== "contact") return input;
  if (!contact) throw fail("Kontakt nicht gefunden oder nicht sichtbar", 404);
  const channels = Array.isArray(contact.channels) ? contact.channels : [];
  let channel = input.channel;
  if (channel) {
    const match = channels.find(c => String(c.value ?? "").trim() === channel.value);
    if (!match) throw fail("Gewählte Kontaktmöglichkeit gehört nicht zum Kontakt");
    channel = {type: normalizeChannelType(match.type), value: String(match.value).trim(), label: String(match.label ?? "").trim().slice(0, 100)};
  }
  return {...input, name: input.name || String(contact.display_name ?? "").trim().slice(0, 200),
    function: input.function || String(contact.role_function ?? "").trim().slice(0, 200), channel};
}

/** Gespeicherten Wert aus details lesen (fremde/defekte Werte werden ignoriert, nie vertraut). */
export function readResponsible(details) {
  const r = details?.responsible;
  if (!r || typeof r !== "object" || Array.isArray(r) || typeof r.name !== "string") return null;
  const channel = r.channel && typeof r.channel === "object" && typeof r.channel.value === "string" && r.channel.value
    ? {type: normalizeChannelType(r.channel.type), value: r.channel.value, label: typeof r.channel.label === "string" ? r.channel.label : ""} : null;
  return {source: r.source === "contact" ? "contact" : "manual", ...(Number.isSafeInteger(r.contactId) ? {contactId: r.contactId} : {}),
    name: r.name, function: typeof r.function === "string" ? r.function : "", channel};
}

/**
 * Anzeige für einen Leser: ist der Stammkontakt für dessen Rollen nicht sichtbar, wird die
 * Kontaktmöglichkeit verborgen (Name/Funktion bleiben als einsatzbezogene Angabe sichtbar).
 * visibility: Map contactId -> "full" | "none" | "missing"; fehlt die Map (Config nicht erreichbar),
 * wird die Kontaktmöglichkeit eines Stammkontakts verborgen.
 */
export function projectResponsible(r, visibility) {
  if (!r) return null;
  const {contactId, ...rest} = r;
  if (rest.source !== "contact") return rest;
  // Sichtbarkeit nicht prüfbar (Kontaktdatenbank nicht erreichbar): Kontaktmöglichkeit verbergen.
  if (!visibility) return {...rest, channel: null, channelHidden: Boolean(rest.channel)};
  const state = visibility.get(contactId);
  if (state === "missing") return {...rest, contactMissing: true};
  if (state === "none") return {...rest, channel: null, channelHidden: Boolean(rest.channel)};
  return {...rest, contactId};
}
