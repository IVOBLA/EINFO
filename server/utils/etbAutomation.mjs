// Lifecycle events are mandatory and handled by the Core scenario transaction.
export const ETB_RULES = Object.freeze({
  "message.in": "Vorschlag bei eingehender Lagemeldung / Auftrag",
  "message.out": "Erfasster ausgehender Auftrag / Lagemeldung",
  "message.changed": "Inhaltlich geänderte Lagemeldung / Auftrag",
  // Einsatzstellen getrennt nach Kachelart (Vorgabe 07.12.2026):
  // incident = Einsatz, section = Abschnitt, area = Freier Bereich.
  "incident.created": "Einsatz angelegt",
  "incident.status": "Status eines Einsatzes geändert",
  "incident.unit": "Einheit einem Einsatz zugewiesen / entfernt",
  "section.created": "Abschnitt angelegt",
  "section.status": "Status eines Abschnitts geändert",
  "section.unit": "Einheit einem Abschnitt zugewiesen / entfernt",
  "area.created": "Freier Bereich angelegt",
  "area.status": "Status eines freien Bereichs geändert",
  "area.unit": "Einheit einem freien Bereich zugewiesen / entfernt",
  "task.created": "Aufgabe angelegt",
  "task.completed": "Aufgabe als erledigt gemeldet",
});
export const DEFAULT_ETB_RULES = Object.freeze(Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,"proposal"])));
const modes = new Set(["off","proposal","auto"]);
// Kachelart der Einsatzstelle -> Regelpräfix. Unbekannte Arten zählen als Einsatz.
export const ETB_CARD_KIND_RULE_PREFIX = Object.freeze({incident:"incident",section:"section",area:"area"});
export function etbIncidentRulePrefix(cardKind) {
  return ETB_CARD_KIND_RULE_PREFIX[cardKind] ?? "incident";
}
// Regelwerke vor der Trennung nach Kachelart kennen nur incident.*. Fehlen die
// Abschnitt-/Bereichsregeln, übernehmen sie die Einstellung der Einsatzregel.
// Alle übrigen Regeln bleiben Pflicht.
function withCardKindDefaults(value) {
  const result={...value};
  for(const prefix of ["section","area"]){
    for(const event of ["created","status","unit"]){
      const key=prefix+"."+event;
      if(!Object.hasOwn(result,key)&&Object.hasOwn(result,"incident."+event))result[key]=result["incident."+event];
    }
  }
  return result;
}
export function validateRules(value) {
  if(!value || typeof value !== "object" || Array.isArray(value))
    throw Object.assign(new Error("Ungültiges ETB-Regelwerk"),{status:400});
  const rules=withCardKindDefaults(value);
  if(Object.keys(rules).length !== Object.keys(ETB_RULES).length ||
    Object.keys(rules).some(k=>!Object.hasOwn(ETB_RULES,k)||!modes.has(rules[k])))
    throw Object.assign(new Error("Ungültiges ETB-Regelwerk"),{status:400});
  return Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,rules[k]]));
}
const text = value => String(value??"").trim();
const bounded = (v,max=10000)=>text(v).slice(0,max);
// Sender is the origin of the information, not the person who later accepts the proposal.
export function etbActorLabel(name,roles=[],id="") {
  const who=text(name)||text(id);
  const roleNames=[...new Set((Array.isArray(roles)?roles:[]).map(r=>text(typeof r==="string"?r:r?.id)).filter(Boolean))];
  const roleLabel=roleNames.join(" / ");
  return bounded([roleLabel,who].filter((v,i,a)=>v&&a.indexOf(v)===i).join(" – ")||"Absender nicht erfasst",1000);
}
export function etbSourceSender(event) {
  const explicit=text(event?.sender);
  if(explicit)return bounded(explicit,1000);
  if(event?.direction==="ein"&&text(event.address))return bounded(event.address,1000);
  // Legacy pending proposals already carry the original source actor in their notes.
  const recorded=text(event?.notes).match(/; erfasst von (.+)$/u)?.[1]?.trim();
  if(recorded)return bounded(recorded,1000);
  if(/^(incident|section|area)\./.test(event?.rule||""))return /Auto-Import/i.test(event.information||"")?"Auto-Import":"Einsatzboard (Absender nicht erfasst)";
  if(event?.rule?.startsWith("task."))return "Aufgabenboard (Absender nicht erfasst)";
  if(event?.rule?.startsWith("message."))return "Meldestelle (Absender nicht erfasst)";
  return "Absender nicht erfasst";
}
// Legacy board/task audit rows store whole seconds, unlike message history.
// Keep their actual timestamp and use the same precision at every lifecycle
// check, otherwise events created in the first active second are lost.
export function eventInActiveWindow(event,start,now=Date.now()) {
  const at=Date.parse(event?.eventTime);
  const lower=typeof event?.key==="string"&&event.key.startsWith("audit:")?Math.floor(start/1000)*1000:start;
  return Number.isFinite(at)&&at>=lower&&at<=now;
}
