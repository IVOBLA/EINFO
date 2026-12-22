// Texte und Auswahl der Laufliste im KI-Modellbenchmark (ohne React, getestet).
export const TASKS={"start":"Simulationsstart","operations":"Simulationsschritte","chat":"Stabschat","situation-question":"Lagefragen","analysis":"Lageanalyse","summarization":"Zusammenfassung","scan":"Meldezettel-Scan","rag":"Geo-Suche"};
const special={"operations/long":"Hochwasserübung","operations/experimental":"ScenarioPack","operations/pack-course":"ScenarioPack-Verlauf","scan/scan":"Meldezettel-Scan"};
const modes={quick:"Kurztest",full:"alle Standardfälle","knowledge-quick":"mit Wissensbasis · Kurztest","knowledge-full":"mit Wissensbasis · alle Standardfälle",custom:"eigene Fälle"};
const states={queued:"geplant",running:"läuft",paused:"pausiert",completed:"abgeschlossen",aborted:"abgebrochen",failed:"fehlgeschlagen",recovery:"Wiederherstellung erforderlich"};
const active=run=>["running","recovery"].includes(run.status);
const startable=run=>["queued","paused"].includes(run.status);

export function runTitle(run){
  const [task,mode]=String(run?.kind??"").split("/");
  const title=special[run?.kind]??[TASKS[task],modes[mode]].filter(Boolean).join(" · ");
  return (run?.retryOf?"Fehlerwiederholung · ":"")+(title||"Lauf");
}
export function runSubtitle(run){
  const date=new Date(run?.created_at);
  return [run?.model?run.model+(run.moreModels?" und weitere":""):null,
    Number.isNaN(date.getTime())?null:date.toLocaleString("de-AT",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})].filter(Boolean).join(" · ");
}
export const runLabel=run=>[runTitle(run),runSubtitle(run)].filter(Boolean).join(" · ");
export function runStatus(run){
  const state=states[run.status]??run.status;
  if(run.outdated&&startable(run))return "veraltet, bitte neu planen";
  if(startable(run)&&run.failure?.code)return "Start gescheitert, "+run.nextIndex+"/"+run.total;
  return state+", "+run.nextIndex+"/"+run.total+(run.outdated?", älterer Katalog":"");
}
// Fester Text aus dem Fehlerkatalog, auch nach einem Neustart. Bei unbekannten
// Fehlern hilft der Zeitpunkt beim Suchen im Serverlog.
export function failureLines({code,text,hint,at}={}){
  if(!text)return [];
  const time=new Date(at??NaN),stamp=code==="UNKNOWN"&&!Number.isNaN(time.getTime())?time.toLocaleString("de-AT"):null;
  return [text+(code?" (Code "+code+")":"")+(stamp?" · "+stamp:""),hint].filter(Boolean);
}
export const runFailure=run=>run?.failure?failureLines({...run.failure,at:run.updated_at}):[];
export const jobFailure=job=>failureLines({code:job?.errorCode,text:job?.error,hint:job?.errorHint,at:job?.failedAt});
// Laufende und wiederherzustellende Läufe sind immer sichtbar.
export function visibleRuns(runs,showOlder){
  const older=runs.filter(run=>run.outdated&&!active(run));
  return {rows:showOlder?runs:runs.filter(run=>!older.includes(run)),older:older.length};
}
export function runActions(run,{locked=false,executionAvailable=false,deletable=false}={}){
  const done=run.status==="completed"&&run.total>0,stored=run.nextIndex>0;
  return {
    results:stored&&["completed","paused","aborted","failed"].includes(run.status),
    review:done&&!locked,
    exports:stored&&run.status!=="running",
    package:done&&!locked&&!run.scan&&!run.outdated,
    retry:executionAvailable&&run.retryable===true&&["completed","failed"].includes(run.status),
    remove:deletable&&!active(run)
  };
}
export function deleteQuestion(run){
  return "Lauf endgültig löschen?\n\n"+runTitle(run)+"\n"+runSubtitle(run)+"\n"+runStatus(run)+
    "\n\nMesswerte, Modellantworten und Fachbewertungen dieses Laufs werden gelöscht. Das lässt sich nicht rückgängig machen. Bei Bedarf vorher CSV, JSON oder PDF herunterladen.";
}
