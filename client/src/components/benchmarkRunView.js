// Texte und Auswahl der Laufliste im KI-Modellbenchmark (ohne React, getestet).
export const TASKS={"start":"Simulationsstart","operations":"Simulationsschritte","chat":"Stabschat","situation-question":"Lagefragen","analysis":"Lageanalyse","summarization":"Zusammenfassung","scan":"Meldezettel-Scan","rag":"Geo-Suche"};
const special={"operations/long":"Hochwasserübung","operations/experimental":"ScenarioPack","operations/pack-course":"ScenarioPack-Verlauf","scan/scan":"Meldezettel-Scan"};
const modes={quick:"Kurztest",full:"alle Fälle","knowledge-quick":"mit Wissensbasis · Kurztest","knowledge-full":"mit Wissensbasis · alle Fälle","operational-quick":"mit Einsatzdaten · Kurztest","operational-full":"mit Einsatzdaten · alle Fälle",custom:"eigene Fälle"};
const states={queued:"geplant",running:"läuft",paused:"pausiert",completed:"abgeschlossen",aborted:"abgebrochen",failed:"fehlgeschlagen",recovery:"Wiederherstellung erforderlich"};
const active=run=>["running","recovery"].includes(run.status);
const startable=run=>["queued","paused"].includes(run.status);

export function runTitle(run){
  const [task,mode]=String(run?.kind??"").split("/");
  const title=special[run?.kind]??[TASKS[task],modes[mode]].filter(Boolean).join(" · ");
  return (run?.retryOf?"Fehlerwiederholung · ":"")+(title||"Lauf");
}
// Dateiname nennt Test, Zeitpunkt und Kurzkennung, z. B. ESAS-KI_Lagefragen-Kurztest_2026-12-23_0755_1a2b3c4d_Pruefpaket.json
export function runFileName(run,suffix){
  const plain=runTitle(run).replace(/[äöüÄÖÜß]/g,c=>({"ä":"ae","ö":"oe","ü":"ue","Ä":"Ae","Ö":"Oe","Ü":"Ue","ß":"ss"})[c]).replace(/[^A-Za-z0-9]+/g,"-").replace(/^-|-$/g,"");
  const date=new Date(run.created_at),two=n=>String(n).padStart(2,"0");
  const time=Number.isNaN(date.getTime())?"":date.getFullYear()+"-"+two(date.getMonth()+1)+"-"+two(date.getDate())+"_"+two(date.getHours())+two(date.getMinutes());
  return ["ESAS-KI",plain,time,String(run.id).slice(0,8)].filter(Boolean).join("_")+suffix;
}
export const runModel=run=>run?.model?run.model+(run.moreModels?" + weitere":""):"";
export function runTime(run){
  const date=new Date(run?.created_at);
  return Number.isNaN(date.getTime())?"":date.toLocaleString("de-AT",{day:"2-digit",month:"2-digit",year:"2-digit",hour:"2-digit",minute:"2-digit"});
}
export const runSubtitle=run=>[runModel(run),runTime(run)].filter(Boolean).join(" · ");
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
// Mehrfachauswahl: nur löschbare Läufe aus der gerade sichtbaren Liste zählen,
// ausgeblendete Läufe werden nie mitgelöscht.
export const removableRuns=(runs,deletable)=>runs.filter(run=>runActions(run,{deletable}).remove);
export function deleteManyQuestion(runs){
  if(runs.length===1)return deleteQuestion(runs[0]);
  const stored=runs.filter(run=>run.nextIndex>0).length,shown=runs.slice(0,10);
  return runs.length+" Läufe endgültig löschen?\n\n"+shown.map(run=>"• "+runLabel(run)+" ("+runStatus(run)+")").join("\n")+
    (runs.length>shown.length?"\n… und "+(runs.length-shown.length)+" weitere":"")+"\n\n"+
    (stored?stored+" davon "+(stored===1?"enthält":"enthalten")+" Messwerte, Modellantworten oder Fachbewertungen. Bei Bedarf vorher CSV, JSON oder PDF herunterladen.":"Keiner davon enthält Ergebnisse.")+
    " Das lässt sich nicht rückgängig machen.";
}
// Einzeln löschen, damit jede Löschung geprüft und protokolliert wird. Eine
// Fehlerwiederholung geht vor ihrem Ursprungslauf, sonst bliebe dieser gesperrt.
export async function deleteRuns(runs,remove){
  const failed=[];let deleted=0;
  for(const run of [...runs].sort((a,b)=>Number(!!b.retryOf)-Number(!!a.retryOf))){
    try{await remove(run);deleted++;}
    catch(error){failed.push({run,message:error.message});}
  }
  return {deleted,failed};
}
export function deleteSummary({deleted,failed}){
  if(!failed.length)return "";
  const shown=failed.slice(0,5);
  return deleted+" gelöscht, "+failed.length+" nicht gelöscht: "+shown.map(({run,message})=>runLabel(run)+" – "+message).join(" | ")+
    (failed.length>shown.length?" | und "+(failed.length-shown.length)+" weitere":"");
}
// Warteschlange: ausgewählte, sonst alle startbaren Läufe in der Reihenfolge ihrer Planung.
export function queueSelection(runs,selected,canStart){
  const possible=runs.filter(run=>startable(run)&&canStart(run)).sort((a,b)=>new Date(a.created_at)-new Date(b.created_at));
  const chosen=possible.filter(run=>selected.has(run.id));
  return {possible,runs:chosen.length?chosen:possible,selected:chosen.length>0};
}
// Shown in both start dialogs: a blocked start may restart the service.
export const START_RESTART="Wartet beim Start noch ein Vorgang, versucht ESAS es selbst erneut. Endet er nicht, startet ESAS sich einmal neu und setzt die Läufe fort. Danach muss der Master-Key neu entsperrt werden.";
export function queueQuestion(runs,continueOnFailure){
  return runs.length+(runs.length===1?" Lauf":" Läufe")+" nacheinander starten?\n\n"+runs.map((run,i)=>(i+1)+". "+runLabel(run)).join("\n")+
    "\n\n"+(continueOnFailure?"Schlägt ein Lauf fehl, folgt der nächste.":"Schlägt ein Lauf fehl, bleiben die übrigen geplant.")+
    " „Pausieren“ oder „Abbrechen“ beendet auch die Warteschlange.\n\nBis zum letzten Lauf ist der Stabsbetrieb gesperrt, Fetcher, Chatbot und Worker bleiben gestoppt. Die Läufe gehen auch nach einer automatischen Abmeldung weiter. "+START_RESTART+"\n\nMit OK bestätigen Sie außerdem, dass außer ESAS kein Programm (z. B. eigene Skripte oder Fremdimporte) in die ESAS-Datenbanken schreibt.";
}
export function queueLines(live,nameOf){
  const {queue,lastQueue}=live??{};
  const restarted=source=>source.restarted?["ESAS wurde für den Start einmal neu gestartet. Master-Key neu entsperren, Auto-Import bei Bedarf wieder einschalten."]:[];
  if(queue)return [...(queue.single?[]:["Warteschlange · Lauf "+queue.position+" von "+queue.total+(queue.remaining.length?" · danach: "+nameOf(queue.remaining[0]):"")]),
    ...(queue.waiting?["Start wartet · "+nameOf(queue.current)+" · "+queue.waiting.text+". "+
      (queue.waiting.restarting?"ESAS startet jetzt neu und setzt danach fort.":"ESAS versucht es selbst erneut, bitte nichts tun.")]:[]),...restarted(queue)];
  if(!lastQueue)return [];
  if(lastQueue.single)return [...(lastQueue.reason?["Lauf nicht gestartet · "+lastQueue.reason]:[]),...restarted(lastQueue)];
  return ["Warteschlange beendet · "+lastQueue.completed+" abgeschlossen, "+lastQueue.failed+" fehlgeschlagen"+(lastQueue.open?", "+lastQueue.open+" offen":""),
    ...(lastQueue.reason?["Grund: "+lastQueue.reason]:[]),...restarted(lastQueue)];
}
