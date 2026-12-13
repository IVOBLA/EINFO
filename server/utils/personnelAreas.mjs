// Display classification of existing free-area cards only. SKKM S. 41, 12–13:
// S1 forms and provides reserve; deployment remains with EL/S3 (S. 43).
// "Bereitstellungsraum" is not a SKKM term. A free-area designation is not
// a tactical status; only explicit existing labels are recognized.
export function personnelArea(card){
  const kind=card?.cardKind??card?.card_kind;
  if(kind!=="area"||card?.archived||card?.archived_at||card?.column_id==="erledigt")return null;
  const title=String(card.content??card.title??"").trim().toLocaleLowerCase("de-AT");
  if(/^reserve(?:$|[\s:–-])/.test(title))return "reserve";
  if(/^bereitstellungsraum(?:$|[\s:–-])/.test(title))return "staging";
  return null;
}


// Allocation authority is independent of reserve/staging classification.
// Direct assignments to active sections and free areas are permitted; incidents are not.
export function personnelAssignmentTarget(card){
  const kind=card?.cardKind??card?.card_kind??(card?.isArea?"section":null);
  return !!card&&["section","area"].includes(kind)&&!card.archived&&!card.archived_at&&card.column_id!=="erledigt"&&card.colId!=="erledigt";
}
