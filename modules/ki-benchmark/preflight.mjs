// Read-only preflight for the measurement window at the target host (3.7).
// Called by `sudo bash modules/ki-benchmark/install.sh preflight` through the
// staged SQL lifecycle command as postgres. It changes nothing: no SQL write,
// no service, process or model action. Only a JSON report is produced.
import {execFile} from "node:child_process";
import {statfs} from "node:fs/promises";
import {readExecutionGrant} from "./executionGrant.mjs";
import {inspectBenchmarkInstallation} from "./lifecycle.mjs";

const GiB=1024**3;
const run=(file,args)=>new Promise(resolve=>execFile(file,args,{timeout:5000,maxBuffer:65536,env:{PATH:"/usr/bin:/bin"}},
  (error,stdout)=>resolve(error?null:String(stdout).trim())));
const check=(id,label,ok,detail,{required=true}={})=>({id,label,status:ok===true?"ok":ok===false?(required?"fehler":"hinweis"):"unbekannt",required,detail});

async function unit(name,exec){
  const out=await exec("systemctl",["show","-p","LoadState","-p","ActiveState","-p","MainPID",name+".service"]);
  if(out===null)return null;
  return Object.fromEntries(out.split("\n").map(line=>line.split("=")).map(([k,...v])=>[k,v.join("=")]));
}
export async function hostChecks({facts,exec=run,fetchImpl=fetch,statfsImpl=statfs,installDir}){
  const checks=[];
  const server=await unit("kanban-server",exec);
  checks.push(check("kanban-server","ESAS-Server läuft (der Benchmark läuft im Server)",server?.ActiveState==="active",server?.ActiveState??"unbekannt"));
  for(const name of ["chatbot"]){
    const u=await unit(name,exec);
    const stopped=u?.LoadState==="not-found"||["inactive","failed"].includes(u?.ActiveState);
    checks.push(check(name,"Dienst "+name+" gestoppt",u?stopped:null,u?.LoadState==="not-found"?"nicht installiert":u?.ActiveState??"unbekannt"));
  }
  const wms=await unit("kanban-wms",exec);
  checks.push(check("kanban-wms","Kartendienst kanban-wms (nur Hinweis)",true,wms?.ActiveState??"unbekannt",{required:false}));
  // Fetcher, Chatbot, Worker, Sicherung und Indexaufbau laufen als
  // Kindprozesse des Servers. Während der Messung darf keiner laufen.
  const pid=Number(facts.mainPid);
  const listed=Number.isSafeInteger(pid)&&pid>0?await exec("pgrep",["-l","-P",String(pid)]):null;
  // Whisper (Spracherkennung) is reported separately as a hint below; ESAS
  // itself does not block a run because of it.
  const children=listed===null?null:listed.split("\n").filter(line=>line.trim()&&!/whisper/i.test(line)).join("\n");
  // Fetcher, chatbot and worker are stopped by the run start itself and started
  // again afterwards; listed here only as information.
  checks.push(check("server-children","Fetcher-, Chatbot- oder Workerprozesse des Servers (werden beim Laufstart automatisch gestoppt)",
    children===null?(Number.isSafeInteger(pid)&&pid>0?true:null):children==="",children||"keine",{required:false}));
  const orphan=await exec("pgrep",["-f","--","ki-benchmark/workerProcess[.]mjs"]);
  checks.push(check("benchmark-worker","Kein verwaister Benchmark-Worker",orphan===null||orphan==="",orphan||"keiner"));
  const whisper=await exec("pgrep",["-f","-i","whisper"]);
  checks.push(check("whisper","Whisper-Worker gestoppt (belegt sonst GPU-Speicher)",!whisper,whisper?"läuft":"gestoppt",{required:false}));
  checks.push(check("module-flag","Modulschalter EINFO_KI_BENCHMARK=1 im laufenden Server",facts.benchmarkFlag==="1",facts.benchmarkFlag||"nicht gesetzt"));
  // Confirmed in the start dialog; only the declaration "1" blocks a run.
  checks.push(check("external-writers","Keine externen Schreiber erklärt (EINFO_EXTERNAL_WRITERS nicht 1; Bestätigung im Startdialog)",
    facts.externalWriters!=="1",facts.externalWriters||"nicht gesetzt"));
  // Ollama: loaded models make the exclusivity check fail ("Fremdes oder
  // abweichendes Modell"); since #1042 OLLAMA_KEEP_ALIVE=-1 keeps them loaded.
  const base=(facts.llmBaseUrl||"http://127.0.0.1:11434").replace(/\/+$/,"");
  const get=async path=>{try{const r=await fetchImpl(base+path,{signal:AbortSignal.timeout(5000)});return r.ok?await r.json():null;}catch{return null;}};
  const [version,ps,tags]=await Promise.all([get("/api/version"),get("/api/ps"),get("/api/tags")]);
  checks.push(check("ollama","Ollama erreichbar",!!version?.version,version?.version??"nicht erreichbar: "+base));
  const loaded=Array.isArray(ps?.models)?ps.models.map(m=>({name:String(m.name),vramBytes:Number(m.size_vram)||0,
    entladen:"curl -s "+base+"/api/generate -d '"+JSON.stringify({model:String(m.name),keep_alive:0})+"'"})):null;
  checks.push(check("models-unloaded","Keine Modelle geladen (werden beim Laufstart automatisch entladen)",loaded===null?null:loaded.length===0,loaded??"unbekannt",{required:false}));
  checks.push(check("models-installed","Installierte Modelle mit Digest (Kandidaten)",Array.isArray(tags?.models)?true:null,
    Array.isArray(tags?.models)?tags.models.map(m=>({name:String(m.name),digest:String(m.digest)})):"unbekannt",{required:false}));
  const gpu=await exec("nvidia-smi",["--query-gpu=name,memory.total,memory.used,driver_version","--format=csv,noheader"]);
  checks.push(check("gpu","GPU und Speicherbelegung (nvidia-smi)",gpu===null?null:true,gpu??"nicht verfügbar",{required:false}));
  for(const [id,path] of [["disk-install",installDir],["disk-postgres","/var/lib/postgresql"]]){
    let free=null;
    try{const s=await statfsImpl(path);free=s.bavail*s.bsize;}catch{}
    checks.push(check(id,"Freier Speicher "+path+" (mindestens 5 GiB)",free===null?null:free>=5*GiB,
      free===null?"unbekannt":(free/GiB).toFixed(1)+" GiB",{required:false}));
  }
  return checks;
}
export async function sqlChecks({core,config,geo}){
  const checks=[];
  const installation=await inspectBenchmarkInstallation({core,config});
  checks.push(check("module-installed","Benchmarkmodul vollständig installiert",installation.installed===true&&!installation.partial,installation));
  const grant=await readExecutionGrant(config);
  checks.push(check("execution-grant","Ausführung freigegeben (Adminpanel oder install.sh enable)",grant.enabled===true,grant));
  const state=(await core.query(`SELECT s.active,s.generation IS NULL AS no_generation,s.demo_started_at IS NULL AS no_demo,c.status
    FROM public.scenario_state s LEFT JOIN public.scenarios c ON c.id=s.scenario_id WHERE s.singleton`)).rows[0];
  checks.push(check("staff-inactive","Kein Stab aktiv (Normalbetrieb oder Stab beendet), kein Demomodus",
    state?.active===false&&state.no_demo===true&&["planned","ended"].includes(state.status),
    {active:state?.active??null,status:state?.status??null,demo:state?state.no_demo===false:null}));
  const marker=(await core.query("SELECT count(*)::int AS n FROM public.exclusive_maintenance")).rows[0].n;
  checks.push(check("no-maintenance","Keine offene exklusive Wartung oder Wiederherstellung",marker===0,marker?"offen – install.sh inspect":"keine"));
  const gates=[];
  for(const db of [core,config,geo])gates.push((await db.query(
    "SELECT lease_id IS NULL AND baseline IS NULL AS idle FROM einfo_meta.maintenance_gate WHERE singleton")).rows[0]?.idle===true);
  checks.push(check("released-databases","Datenbanksperren freigegeben",gates.every(Boolean),gates));
  // Sessions of other database users than the ESAS runtime roles.
  const own=[core.processID,config.processID,geo.processID];
  const {rows:sessions}=await core.query(`SELECT datname,usename,count(*)::int AS n FROM pg_catalog.pg_stat_activity
    WHERE datname IN ('einfo_core','einfo_config','einfo_geo') AND backend_type='client backend' AND NOT (pid=ANY($1::int[]))
    GROUP BY 1,2 ORDER BY 1,2`,[own]);
  const foreign=sessions.filter(r=>r.usename!==r.datname+"_runtime");
  checks.push(check("foreign-sessions","Keine fremden Datenbanksitzungen (nur ESAS-Laufzeitrollen)",foreign.length===0,sessions));
  const idle=(await config.query("SELECT idle_minutes FROM public.session_policy WHERE singleton")).rows[0]?.idle_minutes??null;
  checks.push(check("session-idle","Sitzungs-Leerlaufzeit (Status und Steuerung verlängern die Sitzung nicht)",
    idle===null?null:idle>=60,idle===null?"unbekannt":idle+" min – für lange Läufe erhöhen oder rechtzeitig pausieren",{required:false}));
  return checks;
}
export function report(checks){
  return {checkedAt:new Date().toISOString(),ready:checks.every(c=>!c.required||c.status==="ok"),checks};
}
