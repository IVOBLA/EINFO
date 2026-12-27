// Einsatzdaten für den Lage-Chat, die Lageanalyse und den Benchmark aufbereiten (reine Funktionen, keine Datenbank).
//   createOperationalData      vereinheitlicht die Projektionen aus Core (oder eine Übungslage)
//   answerOperationalQuestion  direkte Antwort, wenn die Frage vollständig verstanden ist, sonst Text für das Sprachmodell
//   buildOperationalOverview   Überblick ohne Frage für die Lageanalyse
// Zahlen im Kopf zählen immer den gesamten Bestand. Abschnitte und Bereiche zählen nie als Einsatzstelle.
import { editDistance, stem } from "./textMatch.mjs";
import { canonicalRoleId } from "./protocolTaskRules.mjs";
import { needsProtocolConfirmation } from "./protocolConfirmation.mjs";
import { isDiscarded } from "./protocolDiscard.mjs";
import { directOperationalOrder, normalizeText, parseOperationalQuestion, viennaParts, viennaTime } from "./operationalQuestion.mjs";

export const OPERATIONAL_UNAVAILABLE = "Einsatzdaten derzeit nicht verfügbar.";
export const OPERATIONAL_EMPTY = "Es ist kein Einsatz angelegt.";
const FULL_TEXT = 4000, DETAIL_TEXT = 300, MAX_LIST = 12;
const flat = value => String(value ?? "").replace(/\s+/g, " ").trim();
const cut = (value, max) => value.length > max ? value.slice(0, max - 1) + "…" : value;
const time = value => { const at = typeof value === "number" ? value : Date.parse(value ?? ""); return Number.isFinite(at) ? at : null; };

/**
 * @param {object} input cards: Kacheln aus projectOperationalBoard, zusätzlich personnel (Kräfte aus Core);
 *   messages: projectOperationalProtocolRow; taskBoards: projectOperationalTaskBoards nur der lesbaren Stellen;
 *   units: {id,label,available,unavailableUntil,unavailableReason,deployedSince}; journal: ETB-Einträge oder null
 */
export function createOperationalData({ now = Date.now(), scenario = null, cards = [], messages = [], taskBoards = {}, units = [], journal = null,
  hiddenTaskRoles = [], journalHidden = false }) {
  const areas = [], incidents = [];
  for (const card of cards) (card.isArea ? areas : incidents).push({ id: card.id, nr: card.humanId, status: card.status, since: time(card.statusSince), created: time(card.createdAt),
    title: flat(card.content), type: flat(card.typ), place: flat(card.ort), address: flat(card.location), text: flat(card.description).slice(0, FULL_TEXT),
    notes: flat(card.notes).slice(0, 1000), lead: flat(card.responsible?.name), area: card.areaCardId ?? null, kind: card.cardKind ?? "incident",
    units: card.assignedVehicles ?? [], personnel: card.personnel ?? null,
    ...(Number.isFinite(card.latitude) && Number.isFinite(card.longitude) ? { lat: card.latitude, lon: card.longitude } : {}) });
  return { status: "ok", now, scenario, areas, incidents,
    units: units.map(unit => ({ id: unit.id, label: flat(unit.label), available: unit.available !== false, until: time(unit.unavailableUntil),
      reason: flat(unit.unavailableReason), since: time(unit.deployedSince) })),
    messages: messages.map(m => ({ id: m.id, nr: m.nr, at: viennaTime(m.datum, Number(m.zeit.slice(0, 2)) * 60 + Number(m.zeit.slice(3, 5))),
      incoming: m.uebermittlungsart?.ein === true, outgoing: m.uebermittlungsart?.aus === true, partner: flat(m.anvon), type: flat(m.infoTyp),
      text: flat(m.information).slice(0, FULL_TEXT), notes: flat(m.anmerkungen).slice(0, 1000), to: (m.ergehtAn ?? []).map(flat).filter(Boolean),
      done: m.DuMeBest === true, incident: m.relatedIncidentId ?? null,
      discarded: isDiscarded(m), unconfirmed: !isDiscarded(m) && needsProtocolConfirmation(m) && !m.otherRecipientConfirmation?.confirmed && !m.msManualLtStbConfirmation?.confirmed })),
    tasks: Object.entries(taskBoards).flatMap(([role, board]) => board.items.map(t => ({ id: t.id, role, status: t.status, title: flat(t.title),
      text: flat(t.desc).slice(0, 2000), due: time(t.dueAt), message: t.originProtocolNr ?? null,
      messages: [...new Set([t.originProtocolNr, ...(t.linkedProtocolNrs ?? [])].filter(v => v != null).map(Number))], incident: t.relatedIncidentId ?? null }))),
    taskRoles: Object.keys(taskBoards), hiddenTaskRoles, journalHidden,
    journal: journal?.map(e => ({ id: e.id, nr: e.nr, at: time(e.event_time ?? e.registered_at), sender: flat(e.sender), text: flat(e.information).slice(0, FULL_TEXT),
      notes: flat(e.notes).slice(0, 1000) })) ?? null };
}

// ---------------------------------------------------------------- Darstellung
function formatter(data) {
  const today = viennaParts(data.now).date;
  const clock = at => {
    if (at == null) return "";
    const { date, time: hhmm } = viennaParts(at);
    return date === today ? hhmm : `${date.slice(8)}.${date.slice(5, 7)}. ${hhmm}`;
  };
  const labels = new Map(data.units.map(u => [u.id, u.label])), areas = new Map(data.areas.map(a => [a.id, a]));
  const unitNames = ids => ids.map(id => labels.get(id) ?? id).join(", ");
  const placed = new Map();
  for (const card of [...data.incidents, ...data.areas]) if (card.status !== "Erledigt") for (const id of card.units) if (!placed.has(id)) placed.set(id, card);
  const line = parts => "- " + parts.filter(Boolean).join(" | ");
  const full = {
    incident: (i, max) => line([i.nr, i.status + (i.since ? " seit " + clock(i.since) : ""), i.type || (i.kind === "incident" ? "ohne Art" : ""), i.title,
      [...new Set([i.address, i.place])].filter(Boolean).join(", "), areas.get(i.area)?.title, i.units.length && "Einheiten: " + unitNames(i.units),
      i.personnel != null && (i.personnel > 0 || i.units.length) && "Kräfte: " + i.personnel, i.lead && "Verantwortlich: " + i.lead, cut(i.text, max),
      i.notes && "Notiz: " + cut(i.notes, max / 2)]),
    message: (m, max) => line([`Meldung ${m.nr}`, m.discarded && "VERWORFEN, gilt nicht", clock(m.at) + (m.incoming && m.outgoing ? " ein/aus" : m.incoming ? " ein" : m.outgoing ? " aus" : " intern"),
      m.partner + (m.to.length ? " → " + m.to.join(", ") : ""), m.type, m.unconfirmed && "Bestätigung offen", cut(m.text, max), m.notes && "Anmerkung: " + cut(m.notes, max / 2)]),
    task: (t, max) => line([t.role, t.status, t.title, t.due && "fällig " + clock(t.due), t.message && "zu Meldung " + t.message, cut(t.text, Math.max(200, max * 2 / 3))]),
    unit: u => line([u.label, placed.has(u.id) ? `zugeteilt: ${placed.get(u.id).nr} ${placed.get(u.id).title}` + (u.since ? " seit " + clock(u.since) : "")
      : u.available ? "frei" : "nicht verfügbar" + (u.until ? " bis " + clock(u.until) : "") + (u.reason ? " (" + u.reason + ")" : "")]),
    journal: (e, max) => line([`ETB ${e.nr}`, clock(e.at), e.sender, cut(e.text, max), e.notes && "Anmerkung: " + cut(e.notes, max / 2)])
  };
  const short = {
    incident: i => `- ${i.nr} ${i.status}: ${i.title}, ${i.place}${i.personnel > 0 ? ", Kräfte: " + i.personnel : ""}, ${cut(i.text, 70)}`,
    message: m => `- ${m.nr} ${clock(m.at)}${m.discarded ? " VERWORFEN" : ""} ${m.partner}: ${cut(m.text, 70)}`,
    task: t => `- ${t.role} ${t.status}: ${cut(t.title, 60)}${t.due ? " (fällig " + clock(t.due) + ")" : ""}`,
    unit: full.unit, journal: e => `- ETB ${e.nr} ${clock(e.at)}: ${cut(e.text, 70)}`
  };
  return { clock, full, short, unitNames, placed };
}
const isOpen = row => row.status !== "Erledigt";
const count = (rows, test) => rows.reduce((sum, row) => sum + (test(row) ? 1 : 0), 0);
const personnelOf = rows => rows.reduce((sum, row) => sum + (row.personnel ?? 0), 0);

/** Kopf mit Zahlen über den gesamten Bestand. extra: zusätzliche Zeilen (Trend, Ressourcen der Lageanalyse). */
function headLines(data, format, { taskRoles = data.taskRoles, extra = [] } = {}) {
  const { date, time: hhmm } = viennaParts(data.now), { scenario, incidents, areas, messages, tasks } = data;
  const open = incidents.filter(isOpen), active = [...open, ...areas.filter(isOpen)], deployed = [...format.placed.keys()];
  const names = [];
  for (const id of deployed) { if (names.join(", ").length > 500) break; names.push(format.unitNames([id])); }
  return [
    `LAGE IN ZAHLEN, Stand ${date.slice(8)}.${date.slice(5, 7)}.${date.slice(0, 4)}, ${hhmm} Uhr (von ESAS gezählt):`,
    scenario && `Einsatz: ${cut(flat(scenario.title) || "ohne Titel", 200)}${scenario.exercise ? " (Übung)" : ""}; ${scenario.active ? "Stab aktiv" : scenario.ended ? "Stab beendet" : "Stab nicht aktiv"}`,
    `Offene Einsatzstellen: ${open.length} (Neu ${count(incidents, i => i.status === "Neu")}, In Bearbeitung ${count(incidents, i => i.status === "In Bearbeitung")}); erledigt ${incidents.length - open.length}`,
    `Kräfte im Einsatz: ${personnelOf(active)}; Einheiten im Einsatz: ${deployed.length}${names.length ? " (" + names.join(", ") + (names.length < deployed.length ? ", …" : "") + ")" : ""}`,
    data.units.length > 0 && `Einheiten frei: ${count(data.units, u => u.available && !format.placed.has(u.id))}, nicht verfügbar: ${count(data.units, u => !u.available)}`,
    ...areas.filter(isOpen).map(a => {
      const own = open.filter(i => i.area === a.id);
      return `${a.title}: ${own.length} offene Einsatzstellen, ${personnelOf([a, ...own])} Kräfte${a.lead ? ", Verantwortlich: " + a.lead : ""}${a.text ? " | " + cut(a.text, 120) : ""}`;
    }),
    `Meldungen: ${messages.length} (eingegangen ${count(messages, m => m.incoming)}, ausgegangen ${count(messages, m => m.outgoing)}, unbestätigt ${count(messages, m => m.unconfirmed)}${messages.some(m => m.discarded) ? `, davon verworfen ${count(messages, m => m.discarded)}` : ""})`,
    ...taskRoles.map(role => `Aufgaben ${role}: offen ${count(tasks, t => t.role === role && isOpen(t))}, erledigt ${count(tasks, t => t.role === role && !isOpen(t))}`),
    data.hiddenTaskRoles.length > 0 && `Kein Leserecht für die Aufgaben von: ${data.hiddenTaskRoles.join(", ")}`,
    data.journalHidden && "Kein Leserecht für das Einsatztagebuch",
    ...extra
  ].filter(Boolean);
}

// ---------------------------------------------------------------- Direkte Antworten
const STATUS_LABEL = { offen: "offen", Neu: "Neu", "In Bearbeitung": "In Bearbeitung", Erledigt: "erledigt" };
const statusTest = status => row => !status || (status === "offen" ? isOpen(row) : row.status === status);
const noTaskRight = roles => `Für die Aufgaben von ${roles.join(", ")} haben Sie kein Leserecht.`;

function directAnswer(data, order, role, format, budget) {
  const stamp = `ESAS-Datenbank, Stand ${format.clock(data.now)}: `;
  const { full, short } = format;
  if (order.number != null) {
    const message = data.messages.find(m => m.nr === order.number);
    if (!message) return `Meldung ${order.number} gibt es in diesem Einsatz nicht.`;
    return [`ESAS-Datenbank, Stand ${format.clock(data.now)}:`, full.message(message, FULL_TEXT), ...data.tasks.filter(t => t.messages.includes(message.nr)).map(t => full.task(t, 1000))].join("\n");
  }
  if (order.card) {
    const card = [...data.incidents, ...data.areas].find(i => i.nr === order.card);
    return card ? `ESAS-Datenbank, Stand ${format.clock(data.now)}:\n${full.incident(card, FULL_TEXT)}` : `Einsatzstelle ${order.card} gibt es in diesem Einsatz nicht.`;
  }
  const roles = order.roles.map(r => r === "SELF" ? role : r), okStatus = statusTest(order.status);
  if (order.object === "task") {
    const denied = roles.filter(r => !data.taskRoles.includes(r));
    if (denied.length) return noTaskRight(denied);
  }
  const inTime = m => !order.time || (m.at >= order.time.from && m.at <= order.time.to);
  let rows = { task: () => data.tasks.filter(t => okStatus(t) && (!roles.length || roles.includes(t.role)) && (!order.due || (t.due && isOpen(t))) && (!order.overdue || t.due < data.now))
      .sort((a, b) => order.due ? a.due - b.due : 0),
    incident: () => data.incidents.filter(i => okStatus(i) && (!order.places.length || order.places.includes(i.place)) && (!order.area || i.area === order.area.id)),
    message: () => data.messages.filter(m => (order.incoming === null || (order.incoming ? m.incoming : m.outgoing)) && (!order.query || m.type === "Rückfrage") && inTime(m) &&
      (!order.received || m.to.some(to => roles.includes(canonicalRoleId(to))))),
    unit: () => data.units.filter(u => ({ alle: true, frei: u.available && !format.placed.has(u.id), zugeteilt: format.placed.has(u.id), "nicht verfügbar": !u.available })[order.units]) }[order.object]();
  if (order.last) rows = data.messages.slice(-order.last).reverse();
  if (order.last && !rows.length) return stamp + "noch keine Meldung.";
  const plural = { task: ["Aufgabe", "Aufgaben"], incident: ["Einsatzstelle", "Einsatzstellen"], unit: ["Einheit", "Einheiten"], message: order.query ? ["Rückfrage", "Rückfragen"] : ["Meldung", "Meldungen"] }[order.object];
  const range = order.time && (order.time.to === Infinity ? ` seit ${format.clock(order.time.from)}` : ` von ${format.clock(order.time.from)} bis ${format.clock(order.time.to)}`);
  const owner = order.object !== "task" ? "" : (roles.length ? roles.join(", ") : data.hiddenTaskRoles.length ? data.taskRoles.join(", ") : "alle Stellen") + ": ";
  let label = order.last ? "letzte Meldungen" : owner + `${rows.length} ${plural[rows.length === 1 ? 0 : 1]}` + (order.status ? " " + STATUS_LABEL[order.status] : "") +
    (order.overdue ? " überfällig" : order.due ? " mit Frist" : "") + (order.units && order.units !== "alle" ? " " + order.units : "") +
    (order.incoming === true ? " eingegangen" : order.incoming === false ? " ausgegangen" : "") + (order.received ? ` an ${roles.join(", ")}` : "") +
    (order.places.length ? " in " + order.places.join(" und ") : "") + (order.area ? ` im ${order.area.title}` : "") + (range || "");
  if (order.count) {
    // „Wie viele Einsätze?“ ohne Status: Aufschlüsselung statt einer missverständlichen Gesamtzahl.
    if (!order.status && !order.due && ["task", "incident"].includes(order.object)) label += ` (offen ${count(rows, isOpen)}, erledigt ${count(rows, r => !isOpen(r))})`;
    return stamp + label + ".";
  }
  const lines = [];
  let used = stamp.length + label.length;
  for (const row of rows) {
    const text = rows.length <= MAX_LIST ? full[order.object](row, DETAIL_TEXT) : short[order.object](row);
    if (used + text.length > budget) break;
    lines.push(text);
    used += text.length + 1;
  }
  return stamp + label + (lines.length ? ":\n" + lines.join("\n") : ".") + (rows.length > lines.length ? `\n… ${rows.length - lines.length} weitere` : "");
}

// ---------------------------------------------------------------- Suche und Auswahl
const ALIASES = [["rk", "rotes kreuz", "roten kreuz", "rettung"], ["pol", "polizei"], ["lawz", "landesalarm", "warnzentrale"],
  ["bh", "bezirkshauptmannschaft"], ["burgermeister", "bm", "gemeinde"]];
const digraphs = term => term.replaceAll("ae", "a").replaceAll("oe", "o").replaceAll("ue", "u");

function similarity(term, row) {
  if (row.words.has(term)) return 1;
  for (const group of ALIASES) if (group.includes(term) && group.some(a => a.includes(" ") ? row.text.includes(a) : row.words.has(a))) return 1;
  let best = 0;
  const root = term.length >= 5 ? stem(term) : null;
  for (const word of row.words) {
    if (!root) { if (word.length > term.length + 3 && word.startsWith(term)) best = Math.max(best, .6); continue; }
    // Zusammensetzungen: „Leitung“ in „Stromleitung“, „Sandsäcke“ zu „Säcke“
    if (word.length >= 5 && (word.includes(term) || term.includes(word))) { best = Math.max(best, .85); continue; }
    let same = 0;
    while (same < term.length && same < word.length && term[same] === word[same]) same++;
    if (same < 5) continue;
    best = Math.max(best, same >= Math.min(term.length, word.length) * .7 || stem(word) === root ? .75 : .35);
  }
  return best;
}
function scoreTerm(term, rows, vocabulary) {
  let hits = rows.map(row => similarity(term, row));
  if (!hits.some(Boolean) && digraphs(term) !== term) hits = rows.map(row => similarity(digraphs(term), row));
  // Tippfehler nur ausgleichen, wenn es keinen genauen Treffer gibt.
  if (!hits.some(Boolean) && term.length >= 5) {
    const max = term.length >= 8 ? 2 : 1;
    const near = [...vocabulary()].filter(word => word.length >= 5 && Math.abs(word.length - term.length) <= max && editDistance(term, word) <= max);
    if (near.length) hits = rows.map(row => near.some(word => row.words.has(word)) ? .6 : 0);
  }
  const found = hits.filter(Boolean).length;
  return found ? hits.map(hit => hit * Math.log(1 + rows.length / found)) : null;
}

// Gewichte der Regeln R5 (Einsatzstellen) und R2 (Meldungen). Sie reihen nur, sie werfen nichts hinaus.
function ruleWeight(rule) {
  const factors = rule?.enabled === false ? [] : (rule?.scoring?.factors ?? []).flatMap(f => {
    if (!f.pattern) return [{ weight: Number(f.weight) || 0, test: text => (f.keywords ?? []).some(k => text.includes(String(k).toLowerCase())) }];
    try { const pattern = new RegExp(f.pattern, "i"); return [{ weight: Number(f.weight) || 0, test: text => pattern.test(text) }]; } catch { return []; }
  });
  return text => { const lower = text.toLowerCase(); return factors.reduce((sum, f) => sum + (f.test(lower) ? f.weight : 0), 0); };
}

const TITLES = { incident: ["EINSATZSTELLEN", "WEITERE OFFENE EINSATZSTELLEN (KURZ)"], message: ["MELDUNGEN", "LETZTE MELDUNGEN (KURZ)"],
  task: ["AUFGABEN", "WEITERE OFFENE AUFGABEN (KURZ)"], unit: ["EINHEITEN", "WEITERE EINHEITEN"], journal: ["EINSATZTAGEBUCH", "WEITERE ETB-EINTRÄGE (KURZ)"] };

function assemble(data, format, { head, rows, budget, relevant, overview, role }) {
  const { short } = format;
  let used = head.length + 260;
  const detail = new Set(), brief = [];
  const take = (list, limit) => {
    for (const row of list) {
      if (detail.has(row) || used + row.line.length + 1 > limit) continue;
      detail.add(row);
      used += row.line.length + 1;
    }
  };
  const total = rows.reduce((sum, row) => sum + row.line.length + 1, used);
  if (total <= budget) for (const row of rows) detail.add(row);
  else {
    const byImportance = (a, b) => b.importance - a.importance;
    take(rows.filter(r => r.score > 0).sort((a, b) => b.score - a.score || byImportance(a, b) || (b.x.nr ?? 0) - (a.x.nr ?? 0)), budget * .6);
    if (overview || !relevant) take(rows.filter(r => r.importance > 0).sort(byImportance), budget * .6);
    const openOf = kind => rows.filter(r => r.kind === kind && isOpen(r.x));
    const pools = [openOf("incident"), openOf("task").filter(r => r.x.role === role), rows.filter(r => r.kind === "message").reverse(),
      openOf("task").filter(r => r.x.role !== role), rows.filter(r => r.kind === "journal").reverse()];
    [.45, .25, .3, 1, 1].forEach((share, i) => {
      const limit = used + (budget - used) * share;
      for (const row of pools[i].sort(byImportance)) {
        if (detail.has(row)) continue;
        const line = short[row.kind](row.x);
        if (used + line.length + 1 > limit) break;
        brief.push({ row, line });
        used += line.length + 1;
      }
    });
  }
  const block = (title, lines) => lines.length ? `\n${title}\n` + lines.join("\n") : "";
  const kinds = ["incident", "message", "task", "unit", "journal"], left = rows.length - detail.size - brief.length;
  const shownRows = [...detail, ...brief.map(b => b.row)], shown = kind => count(shownRows, r => r.kind === kind);
  let text = head + kinds.map(k => block(TITLES[k][0], [...detail].filter(r => r.kind === k).map(r => r.line))).join("") +
    ["incident", "task", "message", "journal"].map(k => block(TITLES[k][1], brief.filter(b => b.row.kind === k).map(b => b.line))).join("") +
    (left ? `\nNicht angeführt: ${left} weitere Einträge.` : "");
  if (text.length > budget) text = text.slice(0, Math.max(0, budget - 30)) + "\n… (Einsatzdaten gekürzt)";
  return { text, complete: !left, shown: { openIncidents: count(shownRows, r => r.kind === "incident" && isOpen(r.x)), messages: shown("message"), tasks: shown("task") },
    total: { openIncidents: count(data.incidents, isOpen), messages: data.messages.length, tasks: data.tasks.length } };
}

// „Ist das RLF Musterdorf einsatzbereit?“: Einheit beim Namen genannt
const namesUnit = (units, text) => units.some(({ label }) => { const name = normalizeText(label); return name && ` ${text} `.includes(` ${name} `); });

function searchRows(data, format, rules, { units = false } = {}) {
  const r5 = ruleWeight(rules?.R5_STABS_FOKUS), r2 = ruleWeight(rules?.R2_PROTOKOLL_RELEVANZ);
  const row = (kind, x, importance) => {
    const line = format.full[kind](x, DETAIL_TEXT), text = normalizeText(line + " " + (x.notes ?? "") + " " + (x.text ?? ""));
    return { kind, x, line, text, words: new Set(text.split(" ")), score: 0, importance: importance(line) };
  };
  return [
    ...data.incidents.map(x => row("incident", x, line => r5(line) + (isOpen(x) ? 0 : -5))),
    ...data.messages.map(x => row("message", x, () => r2(x.text) + (x.unconfirmed ? .2 : 0))),
    ...data.tasks.map(x => row("task", x, () => isOpen(x) ? (x.due ? .5 : 0) : -5)),
    ...(units ? data.units.map(x => row("unit", x, () => 0)) : []),
    ...(data.journal ?? []).map(x => row("journal", x, () => 0))
  ];
}

/**
 * @param {object} data createOperationalData
 * @param {string|string[]} questions aktuelle Frage zuerst, danach frühere Fragen einer Folgefrage
 * @param {{role:string,budget?:number,rules?:object,allowDirect?:boolean}} options rules: Regeln des Hybrid-Filters
 * @returns {{kind:"direct"|"context",text:string,matched?:boolean}} direct geht nie an ein Sprachmodell; matched: die Frage trifft Einsatzdaten
 */
export function answerOperationalQuestion(data, questions, { role, budget = 12000, rules = null, allowDirect = true } = {}) {
  const [question, ...earlier] = [questions].flat(), format = formatter(data);
  const cardIds = [...data.incidents, ...data.areas].map(i => i.nr), parse = q => parseOperationalQuestion(q, { now: data.now, cardIds });
  const p = parse(question), previous = earlier.map(parse);
  const inherit = key => p[key] ?? previous.find(q => q[key] != null)?.[key] ?? null;
  const roles = p.roles.length ? p.roles : previous.find(q => q.roles.length)?.roles ?? [];
  const asked = { ...p, object: inherit("object"), status: inherit("status"), time: inherit("time"), number: p.number ?? (p.card || p.terms.length ? null : inherit("number")),
    card: p.card ?? (p.terms.length ? null : inherit("card")), roles, due: p.due || (!p.object && previous.some(q => q.due)) };
  const placeNames = [...new Set(data.incidents.map(i => i.place).filter(Boolean))];
  const places = placeNames.filter(place => ` ${p.text} `.includes(` ${normalizeText(place)} `));
  const areaWords = area => normalizeText(area.title).split(" ").filter(w => w !== "abschnitt");
  const area = /abschnitt/.test(p.text) ? data.areas.filter(a => areaWords(a).length && areaWords(a).every(w => ` ${p.text} `.includes(` ${w} `)))
    .sort((a, b) => areaWords(b).length - areaWords(a).length)[0] ?? null : null;

  // Folgefragen gehen immer an das Sprachmodell, weil der Bezug aus dem Verlauf kommt.
  if (allowDirect && !earlier.length) {
    // Aufgaben einer Stelle ohne Leserecht: Das sagt ESAS selbst, sonst behauptet ein Modell, es gebe dort keine.
    const denied = p.roles.filter(r => data.hiddenTaskRoles.includes(r));
    if (denied.length && (p.object === "task" || p.doing) && !p.terms.length) return { kind: "direct", text: noTaskRight(denied) };
    const order = directOperationalOrder(p, { places: placeNames, areas: data.areas });
    // Orte stehen in ESAS teils im Ortsfeld, teils in der Adresse. Nur bei eindeutiger Zuordnung zählt ESAS selbst.
    const unclear = order?.places.length && data.incidents.some(i => !order.places.includes(i.place) &&
      order.places.some(place => ` ${normalizeText(i.place + " " + i.address)} `.includes(` ${normalizeText(place)} `)));
    if (order && !unclear) return { kind: "direct", text: directAnswer(data, order, role, format, budget) };
  }

  const rows = searchRows(data, format, rules, { units: p.units || previous.some(q => q.units) || namesUnit(data.units, p.text) });
  let words = null;
  const vocabulary = () => words ??= new Set(rows.flatMap(r => [...r.words]));
  const weighted = new Map();
  previous.flatMap(q => q.terms).forEach(term => weighted.set(term, .5));
  p.terms.forEach(term => weighted.set(term, 1));
  for (const [term, factor] of weighted) scoreTerm(term, rows, vocabulary)?.forEach((score, i) => { rows[i].score += score * factor; });
  let max = Math.max(0, ...rows.map(r => r.score));
  // Ausdrücklich genannte Nummern sind immer der beste Treffer.
  for (const r of rows) if ((r.kind === "message" && asked.number === r.x.nr) || (r.kind === "incident" && asked.card === r.x.nr)) r.score = max = Math.max(max, 1) * 1.5;
  if (max) relate(rows, max);

  const inTime = m => !asked.time || (m.at >= asked.time.from && m.at <= asked.time.to), okStatus = statusTest(asked.status);
  const lift = (share, base) => max * share + base;
  const toRole = m => m.to.some(to => canonicalRoleId(to) === role);
  const matches = { task: t => okStatus(t) && (!roles.length || roles.includes(t.role)) && (!asked.due || (t.due && isOpen(t))),
    incident: i => okStatus(i) && (!places.length || places.includes(i.place)) && (!area || i.area === area.id),
    message: m => (!p.incoming || m.incoming) && (!p.query || m.type === "Rückfrage") && inTime(m), journal: inTime };
  const filtered = asked.object && (asked.status || asked.time || asked.due || roles.length || p.query);
  const minuteOf = at => { const [h, m] = viennaParts(at).time.split(":"); return h * 60 + Number(m); };
  for (const r of rows) {
    if (roles.length && r.kind === "task" && roles.includes(r.x.role) && isOpen(r.x)) r.score += lift(.25, .5);
    if (p.toMe && r.kind === "message" && toRole(r.x)) r.score += lift(.5, 1);
    if (p.outgoing && r.kind === "message" && r.x.outgoing) r.score += lift(.35, .5);
    if (p.unconfirmed && r.kind === "message" && r.x.unconfirmed) r.score += lift(1, 2);
    if (p.point != null && ["message", "journal"].includes(r.kind) && r.x.at != null && minuteOf(r.x.at) === p.point) r.score += lift(1, 2);
    if (asked.object === "journal" && r.kind === "journal") r.score += lift(.25, .5);
    if (r.kind === "unit") r.score += lift(.1, .2);
    // Erkannte Filter heben passende Einträge, schließen aber nichts aus.
    if (filtered && r.kind === asked.object && matches[r.kind](r.x)) r.score += lift(.25, .5);
  }
  const head = headLines(data, format).join("\n");
  return { kind: "context", matched: max > 0 || Boolean(filtered) || p.overview, ...assemble(data, format, { head, rows, budget, relevant: max > 0, overview: p.overview, role }) };
}

// Zu einer getroffenen Einsatzstelle gehören Meldungen und Aufgaben mit derselben Adresse, zu einer Meldung ihre Aufgabe und umgekehrt.
function relate(rows, max) {
  const streets = new Set(), messageNumbers = new Set(), taskMessages = new Set(), incidents = new Set();
  for (const r of rows) {
    if (r.score < max * .5) continue;
    if (r.kind === "incident") {
      incidents.add(r.x.id);
      const street = normalizeText(r.x.address).split(" ").find(word => word.length >= 5);
      if (street) streets.add(street);
    } else if (r.kind === "task") r.x.messages.forEach(nr => messageNumbers.add(nr));
    else if (r.kind === "message") taskMessages.add(r.x.nr);
  }
  for (const r of rows) {
    const related = (r.kind !== "incident" && ((streets.size <= 3 && [...streets].some(s => r.words.has(s))) || (incidents.size <= 3 && incidents.has(r.x.incident)))) ||
      (r.kind === "message" && messageNumbers.has(r.x.nr)) || (r.kind === "task" && r.x.messages.some(nr => taskMessages.has(nr)));
    if (related) r.score = Math.max(r.score, max * .5);
  }
}

/** Überblick ohne Frage für die Lageanalyse. Aufgaben stehen nur als Anzahl je Stelle im Text. */
export function buildOperationalOverview(data, { budget = 10000, rules = null, extra = [] } = {}) {
  const format = formatter(data), counted = { ...data, tasks: [], messages: data.messages.filter(m => !m.discarded) }; // Verworfenes fließt nicht in die Lageanalyse ein
  const rows = searchRows(counted, format, rules).filter(r => r.kind !== "incident" || isOpen(r.x));
  for (const r of rows) if (r.kind === "incident") r.score = 10 + r.importance;
  const head = headLines(data, format, { extra }).join("\n");
  const result = assemble(counted, format, { head, rows, budget, relevant: true, overview: true, role: null });
  return { ...result, total: { ...result.total, tasks: data.tasks.length } };
}
/** Wichtigste offene Einsatzstellen nach den Gewichten der Regel R5, bei Gleichstand die neueste zuerst. */
export function topIncidents(data, rules, limit = 5) {
  const weight = ruleWeight(rules?.R5_STABS_FOKUS), format = formatter(data);
  return data.incidents.filter(isOpen).map(i => ({ i, w: weight(format.full.incident(i, DETAIL_TEXT)) }))
    .sort((a, b) => b.w - a.w || (b.i.since ?? 0) - (a.i.since ?? 0)).slice(0, limit).map(({ i }) => i);
}
/** Trend (R3) und Auslastung (R4) als Zahlen für den Kopf der Lageanalyse. */
export function analysisFigures(data, rules) {
  const figures = [], trend = rules?.R3_TRENDS_ERKENNUNG, resources = rules?.R4_RESSOURCEN_STATUS;
  if (trend?.enabled) {
    const minutes = Number(trend.time_windows?.[0]) || 60, since = (from, to) => count(data.incidents, i => i.created != null && i.created > data.now - from * 60000 && i.created <= data.now - to * 60000);
    figures.push(`Neue Einsatzstellen in den letzten ${minutes} Minuten: ${since(minutes, 0)}, in den ${minutes} Minuten davor: ${since(minutes * 2, minutes)}`);
  }
  if (resources?.enabled && data.units.length) {
    const placed = formatter(data).placed, used = count(data.units, u => placed.has(u.id)), usable = count(data.units, u => u.available || placed.has(u.id));
    const share = usable ? Math.round(used / usable * 100) : 0, limit = Number(resources.aggregation?.highlight_threshold?.utilization_percent) || 80;
    figures.push(`Auslastung der verfügbaren Einheiten: ${share} %${share > limit ? ` (über der Schwelle von ${limit} %)` : ""}`);
  }
  return figures;
}
/** Offene Aufgaben einer Stelle für ihren eigenen Rollenaufruf in der Lageanalyse. */
export function formatOwnTasks(data, role, max = 3000) {
  const format = formatter(data), lines = [];
  let used = 0;
  for (const task of data.tasks.filter(t => t.role === role && isOpen(t))) {
    const line = format.full.task(task, DETAIL_TEXT);
    if (used + line.length > max) break;
    lines.push(line);
    used += line.length + 1;
  }
  return lines.length ? `OFFENE AUFGABEN ${role}\n` + lines.join("\n") : "";
}
