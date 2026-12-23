// Fragen an die Einsatzdaten zerlegen (reine Funktionen, kein Sprachmodell). Hauptserver, Chatbot und Benchmark
// verwenden dieselben Regeln.
//   parseOperationalQuestion  erkennt Objekt, Filter und Suchwörter. Unsicheres ist erlaubt, es hebt Treffer nur hervor.
//   directOperationalOrder    liefert den vollständig verstandenen Auftrag oder null. Schon ein unbekanntes Wort führt
//                             zum Sprachmodell, denn eine direkte Antwort gilt im Stab als geprüfte Zahl.

export function normalizeText(value) {
  return String(value ?? "").toLowerCase().normalize("NFC").replaceAll("ä", "a").replaceAll("ö", "o").replaceAll("ü", "u").replaceAll("ß", "ss")
    .replace(/[^a-z0-9:]+/g, " ").trim();
}

// ---------------------------------------------------------------- Zeit (Europe/Vienna, auch über Mitternacht)
const viennaFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
export function viennaParts(at) {
  const p = Object.fromEntries(viennaFormat.formatToParts(new Date(at)).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, second: p.second };
}
/** Zeitpunkt (ms) einer Wiener Ortszeit. date „JJJJ-MM-TT“, minutes ab Mitternacht, auch über 24 Stunden hinaus. */
export function viennaTime(date, minutes = 0) {
  const local = Date.parse(date + "T00:00:00Z") + minutes * 60000;
  const offset = at => { const p = viennaParts(at); return Date.parse(`${p.date}T${p.time}:${p.second}Z`) - Math.floor(at / 1000) * 1000; };
  return local - offset(local - offset(local));
}
const shiftDate = (date, days) => new Date(Date.parse(date + "T12:00:00Z") + days * 86400000).toISOString().slice(0, 10);
const NUMBER_WORDS = { einer: 1, eine: 1, ein: 1, einem: 1, zwei: 2, drei: 3, vier: 4, funf: 5, sechs: 6, acht: 8, zehn: 10, zwolf: 12 };
const amount = word => word === undefined ? 1 : NUMBER_WORDS[word] ?? Number(word);
const CLOCK = "(\\d{1,2})(?::(\\d{2}))?";
const DAY_RE = /(?:^| )(vorgestern|gestern|heute)(?= |$)/;
const RELATIVE_RE = /(?:^| )(?:(?:seit|in|innerhalb|wahrend)(?: den| der| von)?(?: letzten?r?| vergangenen?r?)?|letzten?r?) (?:(\d{1,3}|zwei|drei|vier|funf|sechs|acht|zehn|zwolf|einer|einem|eine) )?(stunden?|minuten?)(?= |$)/;
const RANGE_RE = new RegExp(`(?:^| )(?:zwischen|von) ${CLOCK}(?: uhr)? (?:und|bis) ${CLOCK}(?: uhr)?(?= |$)`);
const SINCE_RE = new RegExp(`(?:^| )(?:seit ${CLOCK}(?: uhr)?|(?:ab|nach) (?:(\\d{1,2}) uhr|(\\d{1,2}):(\\d{2})(?: uhr)?))(?= |$)(?! (?:stunden?|minuten?|tagen?))`);
const POINT_RE = /(?:^| )(\d{1,2}):(\d{2})(?: uhr)?(?= |$)/;
const validClock = (h, m = "0") => Number(h) <= 24 && Number(m) < 60;
const clockMinutes = (h, m) => Number(h) * 60 + Number(m ?? 0);

/** Zeitraum der Frage. match ist der erkannte Text und wird bei direkten Antworten aus der Frage entfernt. */
function timeRange(n, now) {
  const today = viennaParts(now).date, matched = [];
  const day = DAY_RE.exec(n)?.[1] ?? null;
  const base = day === "gestern" ? shiftDate(today, -1) : day === "vorgestern" ? shiftDate(today, -2) : today;
  if (day) matched.push(day);
  let m;
  if ((m = RELATIVE_RE.exec(n))) {
    const unit = m[2].startsWith("stunde") ? 3600000 : 60000;
    return { from: now - amount(m[1]) * unit, to: Infinity, matched: [m[0].trim(), ...matched] };
  }
  if ((m = RANGE_RE.exec(n)) && validClock(m[1], m[2]) && validClock(m[3], m[4])) {
    const start = clockMinutes(m[1], m[2]);
    let end = clockMinutes(m[3], m[4]);
    if (end < start) end += 1440;
    // Ohne Datum ist der letzte Zeitraum gemeint, der schon begonnen hat (um 00:30 Uhr „zwischen 22 und 24 Uhr“ = Vortag).
    const date = !day && viennaTime(base, start) > now ? shiftDate(base, -1) : base;
    return { from: viennaTime(date, start), to: viennaTime(date, end) + 59999, matched: [m[0].trim(), ...matched] };
  }
  if ((m = SINCE_RE.exec(n))) {
    const [h, min] = m[1] !== undefined ? [m[1], m[2]] : m[3] !== undefined ? [m[3], undefined] : [m[4], m[5]];
    if (validClock(h, min)) {
      const start = clockMinutes(h, min), date = !day && viennaTime(base, start) > now ? shiftDate(base, -1) : base;
      return { from: viennaTime(date, start), to: Infinity, matched: [m[0].trim(), ...matched] };
    }
  }
  if (!day) return null;
  const since = new RegExp(`(?:^| )seit ${day}(?= |$)`).exec(n);
  return { from: viennaTime(base), to: since || day === "heute" ? Infinity : viennaTime(shiftDate(base, 1)) - 1, matched: [since ? since[0].trim() : day] };
}

// ---------------------------------------------------------------- Wortlisten (normalisiert)
const words = text => new Set(text.split(/\s+/));
const STOP = words(`der die das des dem den ein eine einen einem einer eines und oder aber ist is sind war waren wird werden wurde
  wurden hat haben hatte habe hamma ich du er sie es wir ma ihr mir mich uns unser unsere mein meine meiner man was wer wie wo wohin wann
  warum welche welcher welches welchen wieviel wieviele viel viele alle alles aller gibt gib es im in ins am an auf aus bei beim bis fur
  gegen mit nach seit uber um unter vom von vor zu zum zur zwischen noch schon nicht kein keine bitte mussen muss mussten kann konnen soll
  sollen darf durfen dort hier jetzt heute gestern aktuell aktuelle derzeit gerade bisher uhr stand status los ganz mehr sehr auch nur so da
  dann als ob gehort gehoren kommen kommt gebraucht braucht brauch brauchen zeig zeige mal nenne liste details wegen sich weg lange hoch
  steht stehen einsatz einsatze einsatzen einsatzstelle einsatzstellen meldung meldungen gemeldet aufgabe aufgaben anzahl offen offene
  offenen erledigt erledigte erledigen erledigung abgeschlossen abgeschlossene tun machen neu neue neuen neues begonnen laufen lauft
  laufende bearbeitung eingegangen eingegangene reingekommen eingang passiert ruckfrage ruckfragen angaben uberblick lage nachstes nachste
  fallig uberfallig termin termine frist fristen nr nummer gz letzte letzten neueste neuesten jungste jungsten gemacht einheiten krafte
  leute personen stunden stunde minuten einsatztagebuch etb`);
const PLAIN = words(`der die das den dem des ein eine einen es ist sind gibt gibts wir ich mir uns haben hat habe hab hamma meine meiner
  meinen unsere unserer mal bitte derzeit aktuell aktuelle aktuellen momentan gerade jetzt insgesamt bisher schon noch alle an in im von zu
  zur zum bei fur und zeig zeige zeigt nenne nenn liste auf was steht welche welcher welches welchen wie viele wieviele wieviel anzahl uhr
  details mich ma`);
const OBJECTS = {
  journal: /\b(?:etb|einsatztagebuch\w*|tagebuch\w*|entschlu(?:ss|sse|sses|ssen))\b/,
  task: /\b(?:aufgabe|aufgaben|todo)\b/,
  incident: /\b(?:einsatz|einsatze|einsatzen|einsatzstelle|einsatzstellen|abschnitt)\b/,
  message: /\b(?:meldung|meldungen|gemeldet|ruckfrage|ruckfragen|protokoll|geschaftsbuch)\b/
};
const ROLE = "s[1-6]|ltstb(?:stv)?";
const RECEIVED = "bekommen|erhalten|gegangen|gerichtet";

/** Fragt jemand nach dem Einsatztagebuch? Nur dann wird es gelesen. */
export const asksForJournal = questions => [questions].flat().some(q => OBJECTS.journal.test(normalizeText(q)));

// „E-6“, „M4“: Bundesstraßen wie „B 95“ oder „B95“ sind nur dann eine Kachel, wenn es sie gibt.
function cardNumber(question, known) {
  for (const m of question.matchAll(/(?<![\p{L}\p{N}])([EMB])(-| )?(\d{1,5})(?![\p{L}\p{N}])/giu)) {
    const id = `${m[1].toUpperCase()}-${Number(m[3])}`, upper = m[1] === m[1].toUpperCase();
    if (known.has(id) && (upper || m[2] !== " ")) return { id, text: m[0] };
    if (upper && m[2] === "-" && m[1] !== "B") return { id, text: m[0] };
  }
  return null;
}
// Uhrzeiten mit Punkt („10.35 Uhr“, „zwischen 10.00 und 10.35“) vereinheitlichen, Datumsangaben („31.05.“) nicht.
const unifyClock = text => text.replace(/(?<![\d.])(\d{1,2})\.(\d{2})(?!\d|\.\d|\.(?:\s|$))(?=\s*(?:uhr|und|bis|-|–)|[\s?!]*$)/giu, "$1:$2")
  .replace(/(\d)\s*[-–]\s*(?=\d{1,2}(?::\d{2})?\s*uhr)/giu, "$1 bis ");

/**
 * @param {string} question
 * @param {{now?:number, cardIds?:Iterable<string>}} options cardIds: vorhandene Kachelnummern („E-6“)
 */
export function parseOperationalQuestion(question, { now = Date.now(), cardIds = [] } = {}) {
  const raw = unifyClock(String(question ?? "")), card = cardNumber(raw, new Set(cardIds));
  const text = normalizeText(raw), has = pattern => pattern.test(text);
  const number = /\b(?:meldung|nr|nummer|gz|geschaftszahl) (?:nr )?(\d{1,6})\b/.exec(text)?.[1];
  const time = timeRange(text, now), point = time ? null : POINT_RE.exec(text);
  const doing = has(/\b(?:tun|erledigen|machen|dran)\b/), own = has(/\b(?:ich|meine|meiner|meinen|wir|ma|unsere)\b/);
  const due = has(/\b(?:fallig|uberfallig|termin|termine|frist|fristen|bis wann)\b/);
  const roles = [...new Set([...text.matchAll(new RegExp(`\\b(${ROLE})\\b`, "g"))].map(m => m[1].toUpperCase()))];
  const status = has(/nicht begonnen|noch neu/) ? "Neu" : has(/in bearbeitung|\blauf/) ? "In Bearbeitung"
    : has(/\b(?:erledigt|erledigte|abgeschlossen|abgeschlossene|fertig)\b/) ? "Erledigt"
      : has(/\boffen/) || (doing && has(/noch/)) ? "offen" : null;
  let object = Object.keys(OBJECTS).find(key => OBJECTS[key].test(text)) ?? null;
  if (!object || (object === "incident" && has(/im einsatz\b/)))
    object = due || (doing && (roles.length || own)) ? "task" : time || has(/reingekommen|eingegangen/) ? "message" : status ? "incident" : object;
  const last = /\b(?:letzte|letzten|neueste|neuesten|jungste|jungsten) (?:(\d{1,2}) )?(meldung|meldungen)\b/.exec(text);
  const terms = [];
  for (const word of (card ? raw.replace(card.text, " ") : raw).normalize("NFC").split(/[^\p{L}\p{N}:]+/u)) {
    const term = normalizeText(word);
    if (!term || STOP.has(term) || /^\d{1,2}(?::\d{2})?$/.test(term) || new RegExp(`^(?:${ROLE})$`).test(term)) continue;
    if (term.length >= 3 || /^\p{Lu}/u.test(word)) terms.push(term);
  }
  return { question: raw, text, object, count: has(/^(?:wie ?viele?|wieviele?|anzahl)\b/), status, roles, own, time, due, doing,
    number: number ? Number(number) : null, card: card?.id ?? null, last: last ? (last[1] ? Number(last[1]) : last[2] === "meldung" ? 1 : 5) : null,
    point: point && validClock(point[1], point[2]) ? clockMinutes(point[1], point[2]) : null,
    query: has(/ruckfrage/), incoming: has(/eingegangen|reingekommen|eingang/), overview: has(/uberblick|wie ist die lage|zusammenfass/),
    toMe: has(/\b(?:mich|mir|uns)\b/) && has(/gegangen|geschrieben|geschickt|bekommen|gemeldet|meldung/),
    outgoing: has(/beauftragt|auftrag|angefordert|ausgegangen|hinaus|raus/), unconfirmed: has(/unbestatigt|nicht bestatigt|bestatigung (?:offen|ausstandig|fehlt)|offene bestatigung/),
    units: has(/\b(?:einheit|einheiten|fahrzeug|fahrzeuge|fahrzeugen|frei|freie|freien|verfugbar\w*|gebunden\w*)\b/),
    terms: [...new Set(terms)] };
}

/** Handelt die Frage von Einsatzstellen, Meldungen, Aufgaben, Einheiten oder dem Einsatztagebuch in ESAS? */
export function mentionsOperationalObject(question) {
  const text = normalizeText(question);
  return OBJECTS.journal.test(text) || OBJECTS.task.test(text) || OBJECTS.message.test(text) ||
    /\b(?:einsatz|einsatze|einsatzen|einsatzstellen?|einsatzkrafte?|abschnitte?|einheit|einheiten|krafte)\b/.test(text);
}

const YES_NO = /^(?:und )?(?:ist|sind|hat|haben|gibt|gibts|war|waren|kann|konnen|darf|durfen|soll|sollen|muss|mussen|wurde|wurden|wird|werden|warum|wieso|weshalb|wer|wo|wohin|woher|wann|wie lange|wozu)\b/;

/**
 * Vollständig verstandener Auftrag oder null.
 * @param {ReturnType<parseOperationalQuestion>} parsed
 * @param {{places?:string[], areas?:{id:string,title:string}[]}} known Orte und Abschnitte des Einsatzes
 */
export function directOperationalOrder(parsed, { places = [], areas = [] } = {}) {
  let rest = ` ${parsed.text} `;
  const take = pattern => {
    const m = pattern.exec(rest);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  if (YES_NO.test(parsed.text) || (parsed.question.match(/\?/g) ?? []).length > 1) return null;
  if ((rest.match(/\b(?:wie viele|wieviele|wieviel|welche[rsn]?|was)\b/g) ?? []).length > 1) return null;
  const order = { object: null, count: parsed.count, status: null, due: false, overdue: false, roles: [], self: false, incoming: null, received: false,
    query: false, time: parsed.time, places: [], area: null, number: null, card: null, last: null, units: null };
  for (const text of parsed.time?.matched ?? []) if (!take(new RegExp(` ${text} `))) return null;
  // Kachelnummer vor den Rollen und Zahlen entfernen („E-6“ wird zu „e 6“).
  if (parsed.card && take(new RegExp(` ${parsed.card[0].toLowerCase()} ?${parsed.card.slice(2)} `))) order.card = parsed.card;
  // Verneinung nur in festen Formen, jede andere geht an das Sprachmodell.
  if (take(/ nicht verfugbar(?:en|e)? /)) order.units = "nicht verfügbar";
  if (take(/ nicht (?:erledigt|abgeschlossen|fertig)(?:en|e)? /)) order.status = "offen";
  else if (take(/ nicht begonnen(?:en|e)? /)) order.status = "Neu";
  else if (take(/ nicht offen(?:en|e)? /)) order.status = "Erledigt";
  else if (take(/ in bearbeitung /) || take(/ laufen(?:de|den)? /)) order.status = "In Bearbeitung";
  else if (take(/ (?:erledigt|abgeschlossen)(?:en|e)? /)) order.status = "Erledigt";
  else if (take(/ offen(?:en|e)? /)) order.status = "offen";
  else if (take(/ neu(?:en|e)? /)) order.status = "Neu";
  if (/ (?:nicht|kein|keine|keinen|keiner|keinem|ohne|ausser|nie|weder) /.test(rest)) return null;
  if (take(/ uberfallig(?:en|e)? /)) order.overdue = order.due = true;
  else if (take(/ (?:als )?nachstes fallig /) || take(/ fallig(?:en|e)? /)) order.due = true;
  let m;
  while ((m = take(new RegExp(` (${ROLE}) `)))) order.roles.push(m[1].toUpperCase());
  if ((m = take(/ (?:meldung|gz|geschaftszahl) (?:nr |nummer )?(\d{1,6}) /))) order.number = Number(m[1]);
  if ((m = take(/ (?:letzte[nr]?|neueste[nr]?) (?:(\d{1,2}) )?(meldung|meldungen) /))) {
    order.last = m[1] ? Number(m[1]) : m[2] === "meldung" ? 1 : 5;
    order.object = "message";
  }
  if (take(new RegExp(` (?:${RECEIVED}) `))) order.received = true;
  // „von mir“ nennt den Absender. Den filtert ESAS nicht.
  if (/ von (?:mir|uns) /.test(rest)) return null;
  // „an mich eingegangen“ nennt den Empfänger, „Aufgaben für mich“ die eigene Stelle. Nie als Füllwort übergehen.
  const toMe = / (?:an|fur) mich /.test(rest);
  if (toMe && !/ aufgaben? /.test(rest)) order.received = true;
  // „Zeig mir …“ meint nicht die eigenen Einträge, „an mich gegangen“ schon.
  order.self = toMe || (order.received ? / (?:ich|mich|mir|meine|meiner|meinen) / : / (?:ich|meine|meiner|meinen) /).test(rest);
  if (take(/ eingegangen(?:en|e)? /) || take(/ reingekommen /)) order.incoming = true;
  else if (take(/ ausgegangen(?:en|e)? /)) order.incoming = false;
  if (take(/ ruckfragen? /)) { order.object = "message"; order.query = true; }
  const units = take(/ (?:einheit(?:en)?|fahrzeuge?n?) /);
  if (units) {
    if (order.object) return null;
    order.object = "unit";
    if (!order.units) order.units = take(/ frei(?:en|e)? /) || take(/ verfugbar(?:en|e)? /) ? "frei"
      : take(/ (?:gebunden|zugeteilt|zugeordnet)(?:en|e)? /) || take(/ im einsatz /) ? "zugeteilt" : "alle";
  } else if (order.units) return null;
  for (const [key, pattern] of [["task", / aufgaben? /], ["incident", / (?:einsatzstellen?|einsatze|einsatzen|einsatz) /], ["message", / (?:meldungen?|gemeldet) /]])
    if (take(pattern)) {
      if (order.object && order.object !== key) return null;
      order.object = key;
    }
  // Längere Namen zuerst: „Abschnitt Nord Ost“ vor „Abschnitt Nord“, „Markt Musterdorf“ vor „Musterdorf“.
  const byLength = (a, b) => normalizeText(b).length - normalizeText(a).length;
  for (const place of [...places].sort(byLength)) if (take(new RegExp(` ${normalizeText(place)} `))) order.places.push(place);
  if (/ abschnitts? /.test(rest)) {
    order.area = [...areas].sort((a, b) => byLength(a.title, b.title)).find(area => normalizeText(area.title) && take(new RegExp(` ${normalizeText(area.title)} `))) ?? null;
    if (!order.area) return null;
  }
  if (rest.split(" ").some(word => word && !PLAIN.has(word))) return null;

  const { object, status, places: inPlaces, area, roles, due, time, incoming, query, last, received, count, self } = order;
  const filtered = status || inPlaces.length || area || roles.length || due || time || incoming !== null || query || last || received;
  // Nummern stehen für sich allein: Jeder weitere Filter bliebe unbeantwortet.
  if (order.number != null || order.card) {
    if (filtered || count || order.units || (order.number != null && order.card) || (object && object !== (order.card ? "incident" : "message"))) return null;
    return order;
  }
  if (!order.object && due) order.object = "task";
  if (!order.object && (incoming !== null || received || (time && status === null))) order.object = "message";
  // „Was ist offen?“ lässt offen, ob Einsatzstellen oder Aufgaben gemeint sind.
  if (!order.object) return null;
  // Jeder erkannte Filter muss zum Objekt passen und angewendet werden.
  if (order.object === "message") {
    if (status || inPlaces.length || due || area) return null;
    // „hat S3 bekommen“ filtert nach dem Empfänger. Ohne dieses Wort bleibt offen, ob S3 Absender oder Empfänger ist.
    if (received ? !roles.length && !self : roles.length) return null;
    if (received && self) order.roles = roles.length ? null : ["SELF"];
    if (!order.roles) return null;
    if (last && (time || incoming !== null || query || received || count)) return null;
  } else if (received) return null;
  if (self && order.object !== "task" && !received) return null;
  if (order.object === "task") {
    if (inPlaces.length || area || time || incoming !== null) return null;
    if (self) { if (roles.length) return null; order.roles = ["SELF"]; }
  }
  if (order.object === "incident" && (roles.length || due || time || incoming !== null)) return null;
  if (order.object === "unit" && (filtered || (order.units === "alle" && !count))) return null;
  // Eine Aufzählung ohne jeden Filter („Welche Einsatzstellen gibt es?“) bleibt beim Sprachmodell.
  if (!count && !filtered && !(order.object === "task" && order.roles.length) && order.object !== "unit") return null;
  return order;
}
