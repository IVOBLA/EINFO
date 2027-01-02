import {runRegionalRefresh} from "./regionalRefreshCancellation.mjs";
import {runRequestDataCache,invalidateRequestData} from "./requestDataCache.mjs";
// Only these exact GET routes need offline Admin diagnostic access.
export function isRestoreDiagnostic(method,path){
  return method==="GET" && ["/api/user/admin/logs/download","/api/admin/backup/database/restore-target","/api/admin/backup/database/packages"].includes(path);
}
/** Hinweis für Anmeldeschirm und abgewiesene Aufrufe. Enthält bewusst keine Angaben zum Lauf oder zur Datenbank. */
export function maintenanceStatus({active,benchmark}){
  if(!active)return {active:false};
  return {active:true,message:benchmark
    ?"KI-Benchmark läuft. Anmeldung und Eingaben sind bis zum Ende des Laufs gesperrt."
    :"Wartung: Eine Rücksicherung läuft oder ist noch nicht abgeschlossen. Anmeldung und Eingaben sind bis dahin gesperrt."};
}
// Gemeinsame Eintrittssperre für HTTP-Schreiber und explizit eingebundene Hintergrundjobs.
// These endpoints only observe in-memory status/events, never initiate a write.
// Match exact GET endpoints rather than arbitrary streams or all GET requests.
export function isRestoreReadOnlyStream(method,path) {
  return method==="GET" && (path==="/api/events" || path==="/api/situation/analysis/status/stream");
}
// A closed socket does not finish a handler. Express may still call end()
// after completing its database work, even though no response can be sent.
// A file or stream piped into the response is different: Node detaches it from
// the closed socket and end() never follows. Without the "pipe" case every
// cancelled download (video preview, PDF, attachment) counted as an open
// request until the next restart and blocked maintenance.
export function trackRestoreResponse(res,release){
  let ended=false,piped=false,closed=false;
  res.on("pipe",()=>{piped=true;if(closed)release();});
  const end=res.end;
  res.end=function(...args){
    ended=true;
    try{return end.apply(this,args);}
    finally{if(res.destroyed)release();}
  };
  res.once("finish",release);
  res.once("close",()=>{
    closed=true;
    if(ended||piped||res.writableFinished)release();
    else release.markDisconnected();
  });
}

const labels=new Set(["http","background","mail-poll","mailbox","mail-schedule","api-schedule","etb automation","regional ETB","auto-stop","auto-print","line-print","auto-import","weather","pegel","scan","session-cleanup"]);
export function createRestoreGate({onDrainTimeout=()=>{}}={}) {
  let active = false;
  const pending = new Map();
  let interrupted = false;
  const waiters = new Set();
  function begin(label="http",controller=null) {
    if (active) return null;
    const token=Symbol();
    const op={label:labels.has(label)?label:"background",since:Date.now(),controller,disconnected:false};
    pending.set(token,op);
    let released = false;
    const release=() => {
      if (released) return;
      released = true;
      pending.delete(token);
      if (pending.size === 0) for (const done of [...waiters]) done();
    };
    release.markDisconnected=()=>{op.disconnected=true;};
    return release;
  }
  async function run(fn,label="background") {
    // Only the two regional refresh jobs have cancellation-aware network I/O.
    const controller = ["weather","pegel"].includes(label) ? new AbortController() : null;
    const release = begin(label,controller);
    if (!release) return;
    try { return await runRequestDataCache(() => controller ? runRegionalRefresh(controller.signal,fn) : fn()); }
    finally { release(); }
  }
  async function enter(timeoutMs = 15000) {
    if (active) throw Object.assign(new Error("Rücksicherung läuft bereits"), {status:409});
    if(interrupted)throw Object.assign(new Error("Abgebrochene API-Anfrage: vor Rücksicherung Dienst kontrolliert neu starten"),{status:409});
    active = true;
    // Request cooperative cancellation, never remove a pending writer early.
    // The original drain deadline and fail-closed semantics remain intact.
    for (const op of pending.values()) op.controller?.abort();
    if (!pending.size) return;
    try {
      await new Promise((resolve,reject) => {
        const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
        const timer = setTimeout(() => {
          waiters.delete(done);
          const groups=new Map();
          for(const {label,since} of pending.values()) {
            const item=groups.get(label)||{label,count:0,durationMs:0};
            item.count++;
            item.durationMs=Math.max(item.durationMs,Date.now()-since);
            groups.set(label,item);
          }
          const blockers=[...groups.values()];
          try { onDrainTimeout(blockers); } catch {}
          const summary=blockers.map(x=>x.label+": "+x.count).join(", ");
          reject(Object.assign(new Error("Rücksicherung abgebrochen: Schreibvorgänge noch aktiv ("+summary+")"), {status:409}));
        },timeoutMs);
        waiters.add(done);
      });
      if(interrupted)throw Object.assign(new Error("Abgebrochene API-Anfrage: vor Rücksicherung Dienst kontrolliert neu starten"),{status:409});
    } catch (e) { active=false; throw e; }
  }
  function leave() { invalidateRequestData(); active=false; }
  return {begin,run,enter,leave,markInterrupted(){interrupted=true;},get active(){return active;},get inflight(){return pending.size;},
    get disconnected(){return [...pending.values()].filter(op=>op.disconnected).length;}};
}
