// server/utils/protocolDiscard.mjs
//
// Meldung verwerfen (Vorgabe 27.12.2026): Der Leiter des Stabes darf eine Meldung verwerfen. Entscheidet er
// auf Papier, trägt die Meldestelle das nach. Die Meldung wird nie gelöscht: Geschäftszahl, Inhalt und
// Verlauf bleiben, sie ist aber vollständig gesperrt und überall als „VERWORFEN“ gekennzeichnet.
//
// Das Feld wird NUR vom Server gesetzt – nie aus dem Browser übernommen:
//   discarded = {by, byRole, at, paper, reason, text}   (text = fertiger Vermerk für Anzeige und Druck)
//   paper=false  der Leiter des Stabes (bzw. seine Vertretung) hat selbst in ESAS verworfen
//   paper=true   Entscheidung am Ausdruck, eingetragen durch die Meldestelle (by = Name der Meldestelle)
import {availableConfirmRoles} from "./protocolConfirmation.mjs";

const fail=(message,status)=>Object.assign(Error(message),{status});
const ROLE_LABEL={LTSTB:"Leiter Stab",LTSTBSTV:"Stellv. Leiter Stab",S3:"S3 in Vertretung des LtStb"};
export const MAX_REASON=500;
const time=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});

/** Gilt für Core-Zeile (details.discarded) und Projektion (discarded). */
export const isDiscarded=entry=>!!(entry?.discarded??entry?.details?.discarded);

/** „Verworfen durch Huber (Leiter Stab) 27.12.2026, 09:15 – Grund: …“ */
export function discardText(discarded){
  if(!discarded||typeof discarded!=="object")return "";
  if(typeof discarded.text==="string"&&discarded.text)return discarded.text;
  const by=String(discarded.by??"").trim()||"Unbekannt",at=new Date(discarded.at);
  const when=Number.isNaN(at.getTime())?"":" "+time.format(at);
  const reason=String(discarded.reason??"").trim();
  return (discarded.paper?`Verworfen durch Leiter Stab am Ausdruck, eingetragen von ${by} (Meldestelle)${when}`
    :`Verworfen durch ${by} (${ROLE_LABEL[discarded.byRole]??discarded.byRole})${when}`)+(reason?` – Grund: ${reason}`:"");
}

/**
 * Darf der Benutzer verwerfen? Gleiche Rollenregel wie bei der Bestätigung: LtStb und Stellvertretung,
 * S3 nur, solange keiner von beiden angemeldet ist. Die Meldestelle nur mit ausdrücklicher Angabe,
 * dass der Leiter des Stabes am Ausdruck verworfen hat.
 */
export async function authorizeDiscard({roles,actor,reason="",paperDecision=false,isPrimaryOnline,now=Date.now()}){
  if(typeof paperDecision!=="boolean")throw fail("Angabe zur Papierentscheidung ungültig",400);
  if(typeof reason!=="string"||reason.length>MAX_REASON||reason.includes("\0"))throw fail(`Grund ungültig (höchstens ${MAX_REASON} Zeichen)`,400);
  const base={by:actor.label,at:now,reason:reason.trim()};
  const [role]=await availableConfirmRoles(roles,isPrimaryOnline);
  const finish=value=>({...value,text:discardText(value)});
  if(role)return finish({...base,byRole:role,paper:false});
  if(!roles.has("MS")&&!roles.has("MELDESTELLE"))throw fail("DISCARD_NOT_ALLOWED",403);
  if(!paperDecision)throw fail("PAPER_DECISION_REQUIRED",409);
  return finish({...base,byRole:"MS",paper:true});
}
