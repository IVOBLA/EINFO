export function normalizeAvailabilityReason(available,reason){
  if(available)return null;
  if(typeof reason!=="string"||!reason.trim()||reason.trim().length>500||reason.includes("\0"))
    throw Object.assign(new Error("Grund der Nicht-Verfügbarkeit erforderlich (max. 500 Zeichen)."),{status:400});
  return reason.trim();
}
