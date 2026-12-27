// Socket-Hinweise nach einem Core-Commit. Sie enthalten keine Einsatzdaten; jeder Browser liest danach
// selbst mit seinen Rechten nach.
// Meldungen (anlegen, bearbeiten, abschließen, verwerfen) und Aufgaben ändern weder Einsatzstellen noch Einheiten:
// ihre Befehle laufen ohne die Board-Sperre (domain.atomic ohne board:true). Nur diese bekannten Wege
// tragen board:false. Alles andere, auch künftige Wege, lädt das Einsatzboard weiterhin neu.
const WITHOUT_BOARD=/^\/api\/(?:protocol(?:\/\d+(?:\/(?:finalize|ms-done|discard))?)?|aufgaben(?:\/.*)?)\/?$/;
const LOCK_ONLY=/^\/api\/protocol\/\d+\/lock$/;
export function isLockOnly(url){return LOCK_ONLY.test(url);}
export function coreChangeEvents({url="",nr=null,ts=Date.now()}={}){
  const events=[["protocol:changed",{nr,ts}]];
  if(!isLockOnly(url))events.push(["operational:changed",WITHOUT_BOARD.test(url)?{ts,board:false}:{ts}]);
  return events;
}
