import {selectDisplayedCards} from "./boardViewMode.js";

export const CONTACT_STATUSES = Object.freeze({
  missing: "Kein Kontakt",
  incomplete: "Kontaktmöglichkeit fehlt",
  present: "Kontakt vorhanden",
  hidden: "Kontakt vorhanden – nicht freigegeben",
  stale: "Stammkontakt fehlt – prüfen",
});
const COLUMN_LABELS = {neu:"Neu","in-bearbeitung":"In Bearbeitung",erledigt:"Erledigt"};
export function contactStatus(responsible){
  if (!responsible?.name?.trim()) return "missing";
  if (responsible.contactMissing) return "stale";
  if (responsible.channelHidden) return "hidden";
  return responsible.channel?.value?.trim() ? "present" : "incomplete";
}
export function contactRows(board,mode="stab"){
  return Object.entries(board?.columns??{}).flatMap(([column, col])=>selectDisplayedCards(col.items??[],mode)
    .filter(card=>!card.archived&&!card.archivedAt)
    .map(card=>({card,column,label:COLUMN_LABELS[column]??column,status:contactStatus(card.responsible),
      kind:card.cardKind==="area"?"Freier Bereich":card.cardKind==="section"||card.isArea?"Abschnitt":"Einsatzstelle"})));
}
export function filterContactRows(rows,filter,query){
  const needle=String(query??"").trim().toLocaleLowerCase("de-AT");
  return rows.filter(row=>(filter==="all"|| (filter==="open"?["missing","incomplete","stale"].includes(row.status):filter==="complete"?["present","hidden"].includes(row.status):row.status===filter))&&
    (!needle||[row.card.humanId,row.card.content,row.card.ort,row.card.responsible?.name,row.kind,row.label].some(v=>String(v??"").toLocaleLowerCase("de-AT").includes(needle))));
}
