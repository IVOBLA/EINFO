// Fixed reasons of a benchmark run that did not complete. Admin panel and
// database only ever receive these codes and texts, never a raw error message:
// that could contain model output or operational data.
// A new code also needs a Core migration (CHECK on ki_benchmark_runs).
const entry=(text,hint)=>Object.freeze({text,hint});
const REPLAN="Lauf neu planen.";
export const FAILURES=Object.freeze({
  ABORTED:entry("Auf Anforderung abgebrochen","Bei Bedarf einen neuen Lauf planen."),
  INTERRUPTED:entry("Lauf durch Prozessende unterbrochen und nach Prüfung freigegeben",REPLAN),
  TASK_CONFIG_CHANGED:entry("Aufgaben-Konfiguration wurde seit der Planung geändert",REPLAN+" Bis zum Abschluss die KI-Einstellungen dieser Aufgabe nicht ändern."),
  BASE_PROFILE_CHANGED:entry("Produktives Basisprofil wurde seit der Planung geändert",REPLAN),
  PROFILE_INVALID:entry("Parameterprofil des Laufs ist ungültig oder weicht vom Plan ab",REPLAN),
  TEMPLATES_CHANGED:entry("Vorlagen, Rollen oder Kontextgrenzen wurden seit der Planung geändert",REPLAN),
  TEMPLATE_INVALID:entry("Vorlage enthält den Testauftrag oder den nötigen Kontext nicht","Vorlage im Adminpanel prüfen oder auf den Standard zurücksetzen, dann den Lauf neu planen."),
  CATALOG_OUTDATED:entry("Lauf stammt aus einem älteren Katalog. Bitte neu planen.","Neuen Lauf planen, den alten bei Bedarf löschen."),
  PLAN_INVALID:entry("Laufplan ist unvollständig oder passt nicht mehr zum Testbestand",REPLAN),
  CUSTOM_CASE_CHANGED:entry("Eigener Testfall oder Scan-Referenz wurde geändert oder entfernt",REPLAN),
  RUN_NOT_STARTABLE:entry("Lauf fehlt oder kann in diesem Zustand nicht gestartet werden","Laufliste neu laden und bei Bedarf einen neuen Lauf planen."),
  SEQUENCE_INCONSISTENT:entry("Gespeicherter Übungsverlauf ist unvollständig oder passt nicht zum Lauf",REPLAN),
  SERVER_CHANGED:entry("Konfigurierter Ollama-Server wurde seit der Planung geändert oder fehlt","Servereinstellung in der KI-Modell-Verwaltung prüfen und den Lauf neu planen."),
  OLLAMA_VERSION_CHANGED:entry("Ollama-Version wurde seit der Planung oder während des Laufs geändert",REPLAN+" Ollama während eines Laufs nicht aktualisieren."),
  OLLAMA_UNREACHABLE:entry("Ollama-Server nicht erreichbar","Ollama-Dienst, Serveradresse und Netzwerk prüfen, dann den Lauf neu planen."),
  OLLAMA_RESPONSE_INVALID:entry("Ollama hat eine ungültige oder unvollständige Antwort geliefert","Ollama-Dienst prüfen und den Lauf neu planen."),
  MODEL_MISSING:entry("Modell ist auf dem Server nicht installiert","Modell in der KI-Modell-Verwaltung am Server laden und den Lauf neu planen."),
  MODEL_CHANGED:entry("Installiertes Modell weicht vom geplanten Stand ab",REPLAN+" Modelle während eines Laufs nicht aktualisieren."),
  MODEL_LOAD_FAILED:entry("Modell konnte vom Server nicht geladen oder ausgeführt werden","ESAS hat das Modell entladen und den Fall einmal wiederholt. Ollama-Protokoll sowie Grafik- und Arbeitsspeicher prüfen, bei Bedarf ein kleineres Modell oder kleineren Kontext wählen und den Lauf neu planen."),
  MODEL_UNSUPPORTED:entry("Modell unterstützt die Aufgabe oder den gewählten Denkmodus nicht","Anderes Modell oder anderen Denkmodus wählen und den Lauf neu planen."),
  MODEL_NO_ANSWER:entry("Modell hat im Denkmodus keine Antwort geliefert","Max. Tokens der Aufgabe erhöhen oder den Denkmodus ausschalten und den Lauf neu planen."),
  FOREIGN_MODEL:entry("Fremdes oder abweichendes Modell auf dem Benchmark-Server geladen","Andere Programme beenden, die den Ollama-Server nutzen, und den Lauf neu planen."),
  MODEL_NOT_UNLOADED:entry("Modell konnte nicht vollständig entladen werden","Ollama-Dienst prüfen. Bei bestehender Sperre muss die Systemadministration die Wiederherstellung prüfen."),
  TIMEOUT:entry("Zeitlimit überschritten","Timeout der Aufgabe erhöhen oder ein schnelleres Modell wählen und den Lauf neu planen."),
  KNOWLEDGE_CHANGED:entry("Wissensbasis, Embedding-Modell oder Suchgrenzen wurden seit der Planung geändert",REPLAN+" Während des Laufs nicht indexieren."),
  KNOWLEDGE_UNAVAILABLE:entry("Wissensbasis oder Embedding-Modell nicht verfügbar","Im Adminpanel „Indexierung starten“ ausführen, Embedding-Modell und Server prüfen, dann den Lauf neu planen."),
  APPLICATION_UNCONFIRMED:entry("Anwendung oder Rücknahme eines Simulationsschritts nicht bestätigt","Systemadministration muss die Wiederherstellung prüfen."),
  WORKER_FAILED:entry("Benchmark-Prozess unerwartet beendet oder nicht erreichbar","Freien Arbeitsspeicher prüfen und den Lauf neu planen. Einzelheiten stehen im Serverlog."),
  EXECUTION_DISABLED:entry("Benchmark-Modul oder Ausführung nicht freigegeben","Im Benchmark „Ausführung freigeben“ wählen und den Lauf erneut starten."),
  NOT_AUTHORIZED:entry("Administratorrechte nicht mehr bestätigt","Neu anmelden und den Lauf erneut starten."),
  STAFF_ACTIVE:entry("Stab oder Demomodus aktiv","Stab beenden oder Demomodus ausschalten und den Lauf erneut starten."),
  MASTER_LOCKED:entry("Master-Lock aktiv","Master-Key entsperren und den Lauf erneut starten."),
  OTHER_OPERATION:entry("Anderer Vorgang läuft: Simulation, Meldezettel-Scan oder Sicherung","Vorgang abwarten oder beenden und den Lauf erneut starten."),
  EXTERNAL_ACCESS:entry("Fremder Datenbankzugriff oder Import aktiv","Offene Datenbankprogramme (psql, pgAdmin) und andere Programme mit Datenbankzugriff schließen, laufenden Import abwarten und den Lauf erneut starten."),
  OPEN_REQUESTS:entry("Offene Anfragen oder Hintergrundvorgänge wurden nicht rechtzeitig beendet","ESAS wartet darauf und startet sich bei Bedarf selbst neu. Bleibt der Fehler bestehen, den ESAS-Dienst neu starten und den Lauf erneut starten."),
  MAINTENANCE_LOCK:entry("Exklusive Wartungssperre nicht erhalten oder verloren","Andere Wartung abwarten und den Lauf erneut starten. Bleibt die Sperre bestehen, muss die Systemadministration die Wiederherstellung prüfen."),
  STORAGE_FAILED:entry("Laufdaten konnten nicht gespeichert oder gelesen werden","Datenbankdienst und freien Speicherplatz prüfen und den Lauf neu planen."),
  UNKNOWN:entry("Unbekannter Fehler","Details im Serverlog.")
});
export const isFailureCode=code=>typeof code==="string"&&Object.hasOwn(FAILURES,code);
// Error of this module with a catalog code. `extra` keeps the established
// properties: status for refusals, code for the recovery decision.
export class BenchmarkFailure extends Error{
  constructor(failureCode,message,{cause,...extra}={}){
    if(!isFailureCode(failureCode))throw TypeError("Unbekannter Fehlercode des Benchmarks");
    super(message??FAILURES[failureCode].text,cause===undefined?undefined:{cause});
    Object.assign(this,extra,{failureCode});
  }
}
// Codes set by Core, Node, PostgreSQL and the recovery decision.
const byCode=Object.freeze({
  BENCHMARK_KNOWLEDGE_CHANGED:"KNOWLEDGE_CHANGED",BENCHMARK_APPLICATION_UNCONFIRMED:"APPLICATION_UNCONFIRMED",
  EINFO_ROLLBACK_UNCONFIRMED:"APPLICATION_UNCONFIRMED",BENCHMARK_MODEL_RESIDENCY_MISMATCH:"MODEL_CHANGED",
  BENCHMARK_MODEL_NOT_EXCLUSIVE:"FOREIGN_MODEL",BENCHMARK_MODEL_UNCONFIRMED:"MODEL_NOT_UNLOADED",BENCHMARK_START_REJECTED:"RUN_NOT_STARTABLE",
  EINFO_MAINTENANCE_UNAUTHORIZED:"NOT_AUTHORIZED",EINFO_MAINTENANCE_STAFF_ACTIVE:"STAFF_ACTIVE",EINFO_MAINTENANCE_MASTER_LOCKED:"MASTER_LOCKED",
  EINFO_MAINTENANCE_OPERATION_ACTIVE:"OTHER_OPERATION",EINFO_MAINTENANCE_EXTERNAL_ACCESS:"EXTERNAL_ACCESS",EINFO_MAINTENANCE_OPEN_REQUESTS:"OPEN_REQUESTS",
  EINFO_MAINTENANCE_CONFLICT:"MAINTENANCE_LOCK",EINFO_MAINTENANCE_RECOVERY_REQUIRED:"MAINTENANCE_LOCK"
});
const sqlState=/^[0-9][0-9A-Z]{4}$/;
export function failureCode(error){
  for(let current=error,depth=0;current&&typeof current==="object"&&depth<5;current=current.cause,depth++){
    if(isFailureCode(current.failureCode)&&current.failureCode!=="UNKNOWN")return current.failureCode;
    if(typeof current.code==="string"){
      if(Object.hasOwn(byCode,current.code))return byCode[current.code];
      if(sqlState.test(current.code)||["ENOSPC","EDQUOT"].includes(current.code))return "STORAGE_FAILED";
    }
    if(current.name==="TimeoutError")return "TIMEOUT";
    // Every fetch of a run addresses an Ollama server.
    if(current.name==="TypeError"&&current.message==="fetch failed")return "OLLAMA_UNREACHABLE";
  }
  return "UNKNOWN";
}
// A clean-up that failed after a known reason must not hide that reason; an
// unknown reason or an abort is explained by the failed clean-up instead.
export function runFailureCode(error,{aborted=false,cleanupError}={}){
  const primary=aborted?"ABORTED":failureCode(error);
  if(cleanupError===undefined||cleanupError===error||!["ABORTED","UNKNOWN"].includes(primary))return primary;
  return failureCode(cleanupError);
}
export const failureView=code=>isFailureCode(code)?{errorCode:code,error:FAILURES[code].text,errorHint:FAILURES[code].hint}:
  {errorCode:null,error:null,errorHint:null};
// Transport between Core and worker process. The error class of a JSON error
// must survive, see failureMessage.
export const errorData=error=>({message:String(error?.message??"Benchmark-Worker fehlgeschlagen").slice(0,2000),name:String(error?.name??"Error").slice(0,80),
  failureCode:failureCode(error),...(typeof error?.code==="string"?{code:error.code}:{}),...(Number.isSafeInteger(error?.status)?{status:error.status}:{})});
export function errorFrom(value){
  const error=Error(typeof value?.message==="string"?value.message:"Benchmark-Worker fehlgeschlagen");
  if(typeof value?.name==="string")error.name=value.name;
  if(isFailureCode(value?.failureCode))error.failureCode=value.failureCode;
  if(typeof value?.code==="string")error.code=value.code;
  if(Number.isSafeInteger(value?.status))error.status=value.status;
  return error;
}
// Message for the server log only: one line, at most 500 characters. Parser
// errors quote their input (model answer, template), so only the class remains;
// longer quotations in other messages are removed as well.
export function failureMessage(error){
  const name=String(error?.name??"Error");
  if(name==="SyntaxError")return "SyntaxError (Inhalt nicht protokolliert)";
  return String(error?.message??name).split(/[\r\n]/,1)[0]
    .replace(/(["'`„“«])[^"'`“”»]{40,}(["'`“”»]|$)/g,"$1…$2").replace(/\/\/[^/@\s]+@/g,"//").slice(0,500);
}
