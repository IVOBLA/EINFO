// Lifecycle events are mandatory and handled by the Core scenario transaction.
export const ETB_RULES = Object.freeze({
  "message.in": "Vorschlag bei eingehender Lagemeldung / Auftrag",
  "message.out": "Erfasster ausgehender Auftrag / Lagemeldung",
  "message.changed": "Inhaltlich geänderte Lagemeldung / Auftrag",
  "incident.created": "Einsatzstelle angelegt",
  "incident.status": "Status einer Einsatzstelle geändert",
  "incident.unit": "Einheit zugewiesen / entfernt",
  "task.created": "Aufgabe angelegt",
  "task.completed": "Aufgabe als erledigt gemeldet",
});
export const DEFAULT_ETB_RULES = Object.freeze(Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,"proposal"])));
const modes = new Set(["off","proposal","auto"]);
export function validateRules(value) {
  if(!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== Object.keys(ETB_RULES).length ||
    Object.keys(value).some(k=>!Object.hasOwn(ETB_RULES,k)||!modes.has(value[k])))
    throw Object.assign(new Error("Ungültiges ETB-Regelwerk"),{status:400});
  return Object.fromEntries(Object.keys(ETB_RULES).map(k=>[k,value[k]]));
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
  if(event?.rule?.startsWith("incident."))return /Auto-Import/i.test(event.information||"")?"Auto-Import":"Einsatzboard (Absender nicht erfasst)";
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
