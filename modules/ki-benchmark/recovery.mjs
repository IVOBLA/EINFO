// Offline administrative recovery only. No HTTP entry point, no model changes,
// no global reset. Caller holds the installation locks and verifies service stop.
import {FAILURES} from "./failureCatalog.mjs";
import {createExclusiveMaintenanceRepository} from "../../server/services/exclusiveMaintenanceRepository.mjs";
import {createOllamaAdapter} from "./ollama.mjs";
import {verifyNoDatabaseSessions,verifyReleasedDatabases} from "./installerGate.mjs";

const refuse=message=>{throw Error(message);};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fingerprint=/^[a-f0-9]{64}$/;
async function exclusive(db,fn){
  await db.query("BEGIN");
  try{
    await db.query("SET LOCAL lock_timeout='2s'");
    const result=await fn(db);
    await db.query("COMMIT");
    return result;
  }catch(error){await db.query("ROLLBACK");throw error;}
}
async function inspect(core,lock=false){
  const {rows}=await core.query(`SELECT m.operation_id::text AS id,m.lease_id::text AS lease,m.purpose,
    r.status,r.next_index AS checkpoint,jsonb_array_length(r.plan) AS total,
    ARRAY(SELECT DISTINCT step->'model'->>'serverFingerprint' FROM jsonb_array_elements(r.plan) step) AS servers
    FROM public.exclusive_maintenance m LEFT JOIN public.ki_benchmark_runs r ON r.id=m.operation_id
    WHERE m.singleton`+(lock?" FOR UPDATE OF m NOWAIT":""));
  if(!rows.length)return null;
  const marker=rows[0];
  if(rows.length!==1||marker.purpose!=="ki-benchmark"||!marker.status)refuse("Unbekannter Wartungsvorgang");
  return marker;
}
export async function inspectRecovery(clients){
  const {core}=clients;
  const marker=await inspect(core);
  if(!marker){
    await verifyReleasedDatabases(clients);
    return {marker:null};
  }
  // Do not emit case data, actor IDs, model addresses or untrusted strings.
  return {runId:marker.id,leaseId:marker.lease,status:marker.status,nextIndex:marker.checkpoint,
    total:marker.total,serverFingerprints:marker.servers.filter(v=>typeof v==="string"&&fingerprint.test(v))};
}
export async function confirmIdleModels(servers,approved){
  if(!Array.isArray(servers)||!servers.length||servers.length>21||servers.some(v=>typeof v!=="string"||!fingerprint.test(v)))
    refuse("Serveridentität nicht vollständig bestätigt");
  if(!Array.isArray(approved)||approved.length>21)refuse("Serverliste ungültig");
  // Only an explicit operator endpoint and the stored plan fingerprint
  // together may authorize a read-only request by the offline command.
  const allowed=new Map();
  for(const url of approved){
    const client=createOllamaAdapter({baseUrl:url,timeoutMs:5000});
    allowed.set(client.serverFingerprint,client);
  }
  if(servers.some(key=>!allowed.has(key)))refuse("Ollama-Server nicht bestätigt");
  for(const key of new Set(servers)){
    const client=allowed.get(key);
    // A nonempty registry never proves the crashed worker unloaded its model.
    await client.assertExclusiveModel("","",undefined,{unloaded:true});
  }
}
async function verifyEvidence(db,marker,role){
  const {rows}=await db.query(`SELECT lease_id::text AS held,verified_lease::text AS verified,
    CASE WHEN lease_id IS NULL THEN baseline IS NULL
      ELSE baseline IS NOT NULL AND baseline=einfo_meta.protected_fingerprint() END AS intact,
    EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='einfo_meta.maintenance_gate'::regclass
      AND tgfoid='einfo_meta.verify_maintenance_change()'::regprocedure AND tgenabled IN ('A','O') AND tgtype=19) AS guarded
    FROM einfo_meta.maintenance_gate WHERE singleton FOR UPDATE NOWAIT`);
  if(rows.length!==1||rows[0].intact!==true||rows[0].guarded!==true)refuse("Integrität nicht bestätigt");
  const {held,verified}=rows[0];
  if(held===marker.lease)return;
  // Only a never-started invocation can have an unreserved companion.
  if(role==="core"||held!==null||(!["queued","paused"].includes(marker.status)&&verified!==marker.lease))
    refuse("Unpassende Wartungsgeneration");
}
export async function recoverBenchmark({core,config,geo,runId,leaseId,approved=[]}){
  if(!uuid.test(runId)||!uuid.test(leaseId))refuse("Lauf- und Erwerbskennung erforderlich");
  const idle=async()=>{
    if(!await verifyNoDatabaseSessions({core,config,geo}))refuse("Fremde SQL-Sitzung oder vorbereitete Transaktion");
  };
  await idle();
  return exclusive(core,async()=>{
    await core.query("LOCK TABLE public.ki_benchmark_runs,public.ki_benchmark_results IN SHARE ROW EXCLUSIVE MODE NOWAIT");
    const marker=await inspect(core,true);
    if(!marker||marker.id!==runId||marker.lease!==leaseId)refuse("Wartungsgeneration geändert");
    if(marker.total<=0||marker.checkpoint>marker.total)refuse("Ungültiger Laufplan");
    const check=await core.query(`SELECT
      NOT EXISTS(SELECT 1 FROM public.ki_benchmark_runs WHERE id<>$1 AND status IN ('running','recovery'))
      AND (SELECT count(*) FROM public.ki_benchmark_results WHERE run_id=$1)=$2
      AND NOT EXISTS(SELECT 1 FROM public.ki_benchmark_results WHERE run_id=$1 AND case_index>=$2)
      AND EXISTS(SELECT 1 FROM public.scenario_state WHERE singleton AND NOT active)
      AND EXISTS(SELECT 1 FROM einfo_meta.maintenance_gate WHERE singleton AND probe_xid IS NULL)
      AS ok`,[runId,marker.checkpoint]);
    if(check.rows[0]?.ok!==true)refuse("Laufstatus, Stabsstatus oder Rollback unklar");
    await verifyEvidence(core,marker,"core");
    for(const [role,db] of [["config",config],["geo",geo]])
      await exclusive(db,()=>verifyEvidence(db,marker,role));
    const interrupted=["running","recovery"].includes(marker.status);
    if(interrupted)await confirmIdleModels(marker.servers,approved);
    await idle();
    if(interrupted){
      // A reason stored before the interruption stays; a run without one was
      // ended by a crash or restart. Older module revisions have no column.
      const {rows}=await core.query("SELECT version FROM public.ki_benchmark_core_version WHERE singleton");
      const reason=rows[0]?.version>=5;
      const changed=await core.query("UPDATE public.ki_benchmark_runs SET status='aborted',updated_at=clock_timestamp()"+
        (reason?",failure_code=COALESCE(failure_code,'INTERRUPTED'),failure_hint=COALESCE(failure_hint,$3)":"")+
        " WHERE id=$1 AND status=$2",[runId,marker.status,...(reason?[FAILURES.INTERRUPTED.hint]:[])]);
      if(changed.rowCount!==1)refuse("Laufstatus geändert");
    }
    // The marker DELETE, status transition and evidence checks share the
    // same Core transaction. Any failed peer release keeps the Core marker.
    const repository=createExclusiveMaintenanceRepository({transaction:fn=>fn(core),
      configTransaction:fn=>exclusive(config,fn),geoTransaction:fn=>exclusive(geo,fn)});
    await repository.release(runId,leaseId,{recovery:true});
    await verifyReleasedDatabases({core,config,geo});
    await idle();
    return {runId,status:interrupted?"aborted":marker.status,recovered:true,nextIndex:marker.checkpoint};
  });
}
