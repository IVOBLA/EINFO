import {reviewPackage,validateReviews} from "./reviewPackage.mjs";
// SQL repository for module-owned objects in existing Core and Config DBs.
import {createHash,randomUUID} from "node:crypto";
import {readExecutionGrant} from "./executionGrant.mjs";
import {describeRun} from "./runOverview.mjs";
import {MODULE_REVISIONS} from "./lifecycle.mjs";
import {FAILURES,isFailureCode,BenchmarkFailure} from "./failureCatalog.mjs";
const lockReviews=(client,id)=>client.query("SELECT pg_advisory_xact_lock(71364,hashtext($1))",[id]);
const fail=message=>Object.assign(Error(message),{status:409});
export function createBenchmarkRepository({coreTransaction,configTransaction}){
  const load=id=>coreTransaction(client=>readRun(client,id));
  const readRun=async(client,id)=>{
    const failure=await coreRevision(client)>=5?'failure_code AS "failureCode",':"";
    const {rows}=await client.query("SELECT id,status,plan,next_index AS \"nextIndex\",catalog_version,"+failure+"created_at,updated_at FROM public.ki_benchmark_runs WHERE id=$1::uuid",[id]);
    return rows[0]??null;
  };
  const create=({id,plan,catalogVersion,actor})=>coreTransaction(async client=>{
    // A retry needs its source until it has finished. The row lock makes a
    // concurrent deletion wait and then see this retry, or fails here.
    const source=plan[0]?.retryOf;
    if(source!==undefined&&(await client.query("SELECT 1 FROM public.ki_benchmark_runs WHERE id=$1::uuid FOR SHARE",[source])).rows.length!==1)
      throw fail("Ursprungslauf wurde inzwischen gelöscht");
    await client.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1::uuid,'queued',$2::jsonb,$3,$4)",[id,JSON.stringify(plan),catalogVersion,actor]);
  });
  // Execution state belongs to the exact durable lease generation, not just
  // a resumable run ID. Lock the marker inside each mutation's transaction.
  const fenced=(id,lease,work)=>{
    if(lease?.operationId!==id||typeof lease?.withTransactionFence!=="function")
      throw new BenchmarkFailure("MAINTENANCE_LOCK","Passende Wartungsverriegelung für Benchmarklauf erforderlich",{status:409});
    return lease.withTransactionFence(coreTransaction,work);
  };
  const start=async (id,lease)=>{
    const applied=await fenced(id,lease,async client=>{
      const reset=await coreRevision(client)>=5?",failure_code=NULL,failure_hint=NULL":"";
      const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET status='running',updated_at=clock_timestamp()"+reset+" WHERE id=$1::uuid AND status IN ('queued','paused')",[id]);
      return rowCount===1;
    });
    // Report a confirmed no-op only after the transaction has returned.
    if(!applied)throw Object.assign(fail("Benchmarklauf nicht startbar"),{code:"BENCHMARK_START_REJECTED"});
  };
  const checkpoint=(id,index,result,lease)=>fenced(id,lease,async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET next_index=next_index+1,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='running' AND next_index=$2 AND next_index<jsonb_array_length(plan)",[id,index]);
    if(rowCount!==1)throw new BenchmarkFailure("STORAGE_FAILED","Benchmark-Checkpoint stimmt nicht überein",{status:409});
    await client.query("INSERT INTO public.ki_benchmark_results(run_id,case_index,result) VALUES($1::uuid,$2,$3::jsonb)",[id,index,JSON.stringify(result)]);
  });
  // Core revision 5 also stores the catalog code and hint of an unfinished run.
  const finish=(id,status,lease,failureCode=null)=>fenced(id,lease,async client=>{
    if(!["completed","paused","aborted","failed","recovery"].includes(status))throw Error("Ungültiger Laufstatus");
    const code=["failed","aborted","recovery"].includes(status)?isFailureCode(failureCode)?failureCode:"UNKNOWN":null;
    const stored=code!==null&&await coreRevision(client)>=5;
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET status=$2,updated_at=clock_timestamp()"+(stored?",failure_code=$3,failure_hint=$4":"")+
      " WHERE id=$1::uuid AND status='running' AND ($2<>'completed' OR next_index=jsonb_array_length(plan))",[id,status,...(stored?[code,FAILURES[code].hint]:[])]);
    if(rowCount!==1)throw new BenchmarkFailure("STORAGE_FAILED","Benchmarklauf nicht abschließbar",{status:409});
  });
  // Reason why a planned or paused run was refused before its start. The run
  // state itself stays unchanged and needs no lease; the next start clears it.
  const recordRefusal=(id,failureCode)=>coreTransaction(async client=>{
    if(!isFailureCode(failureCode)||!(await coreRevision(client)>=5))return false;
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET failure_code=$2,failure_hint=$3,updated_at=clock_timestamp() WHERE id=$1::uuid AND status IN ('queued','paused')",
      [id,failureCode,FAILURES[failureCode].hint]);
    return rowCount===1;
  });
  const checkpointAt=(id,index)=>coreTransaction(async client=>{
    const {rows}=await client.query("SELECT result FROM public.ki_benchmark_results WHERE run_id=$1::uuid AND case_index=$2",[id,index]);
    return rows[0]?.result??null;
  });
  const results=id=>coreTransaction(async client=>(await client.query("SELECT case_index,result,recorded_at FROM public.ki_benchmark_results WHERE run_id=$1::uuid ORDER BY case_index",[id])).rows);
  // Omit raw answers and large context checkpoints before transfer.
  const coreRevision=async client=>(await client.query("SELECT version FROM public.ki_benchmark_core_version WHERE singleton")).rows?.[0]?.version;
  const reviewAvailable=async client=>await coreRevision(client)>=3;
  const comparisonRows=id=>coreTransaction(client=>readRows(client,id));
  const readRows=async(client,id)=>{
    const reviews=await reviewAvailable(client);
    const join=reviews?`LEFT JOIN (
      SELECT DISTINCT ON (case_index) case_index,revision,facts_valid,context_valid,score,reviewer_kind
      FROM public.ki_benchmark_reviews WHERE run_id=$1::uuid ORDER BY case_index,revision DESC
    ) latest USING(case_index)`:"";
    const {rows}=await client.query(`SELECT case_index,
      ${reviews?"latest.revision,latest.facts_valid,latest.context_valid,latest.score,latest.reviewer_kind,":""}
      (result - ARRAY['raw','knowledge','sequenceCheckpoint','prompt','messages','reference','image','rankedIds','evaluation']::text[]) ||
      jsonb_build_object('evaluation', CASE WHEN jsonb_typeof(result->'evaluation')='object' THEN (result->'evaluation') - ARRAY['factMatches','validationError','applicationError']::text[] END) AS result
      FROM public.ki_benchmark_results ${join} WHERE run_id=$1::uuid ORDER BY case_index LIMIT 10001`,[id]);
    return rows.map(({case_index,result,revision,facts_valid,context_valid,score,reviewer_kind})=>{
      const e=result?.evaluation;
      if(e&&typeof facts_valid==="boolean"&&typeof context_valid==="boolean"){
        e.factsValid=e.factsValid!==false&&facts_valid;
        e.contextValid=e.contextValid!==false&&context_valid;
        e.qualityPassed=e.qualityPassed!==false&&e.factsValid&&e.contextValid;
        e.manualReviewRequired=false;
        e.score=score;e.reviewerKind=reviewer_kind;
      }
      return {case_index,result,reviewRevision:revision??null};
    });
  };
  const reviewDetail=(id,index)=>coreTransaction(async client=>{
    if(!await reviewAvailable(client))throw fail("Fachprüfung erfordert Modulaktualisierung mit --mit-benchmark");
    const {rows}=await client.query(`SELECT r.status,r.next_index AS total,
      (r.plan -> $2::int -> 'fixture') - ARRAY['image','context']::text[] AS fixture,
      b.result ->> 'raw' AS answer,b.result ->> 'modelName' AS model,
      b.result ->> 'caseId' AS "caseId",b.result ->> 'catalogVersion' AS version,
      b.result ->> 'task' AS task,b.result ->> 'serverId' AS server,
      (b.result -> 'evaluation') - 'factMatches' AS evaluation,
      v.revision,v.actor_id AS actor,v.recorded_at AS "reviewedAt",v.facts_valid AS "factsValid",v.context_valid AS "contextValid",v.note,v.score,v.reviewer_kind AS "reviewerKind",v.reviewer_label AS "reviewerLabel"
      FROM public.ki_benchmark_runs r JOIN public.ki_benchmark_results b ON b.run_id=r.id
      LEFT JOIN LATERAL (SELECT revision,actor_id,recorded_at,facts_valid,context_valid,note,score,reviewer_kind,reviewer_label FROM public.ki_benchmark_reviews
        WHERE run_id=b.run_id AND case_index=b.case_index ORDER BY revision DESC LIMIT 1) v ON true
      WHERE r.id=$1::uuid AND b.case_index=$2::int AND r.status='completed' AND r.next_index=jsonb_array_length(r.plan)`,[id,index]);
    const row=rows[0];
    if(!row||!row.fixture||row.fixture.id!==row.caseId||row.fixture.version!==row.version||row.fixture.task!==row.task||
      typeof row.answer!=="string"||!row.evaluation)throw fail("Kein eindeutig zuordenbares Ergebnis");
    return row;
  });
  const recordReview=({id,index,actor,revision,factsValid,contextValid,note,score})=>coreTransaction(async client=>{
    if(!await reviewAvailable(client))throw fail("Modulaktualisierung erforderlich");
    await lockReviews(client,id);
    const {rows}=await client.query(`INSERT INTO public.ki_benchmark_reviews
      (run_id,case_index,revision,actor_id,facts_valid,context_valid,note,score)
      SELECT r.id,b.case_index,$3::int+1,$4,$5,$6,$7,$8
      FROM public.ki_benchmark_runs r JOIN public.ki_benchmark_results b ON b.run_id=r.id
      WHERE r.id=$1::uuid AND b.case_index=$2::int AND r.status='completed' AND r.next_index=jsonb_array_length(r.plan)
        AND b.result->>'caseId'=r.plan->$2::int->'fixture'->>'id'
        AND b.result->>'catalogVersion'=r.plan->$2::int->'fixture'->>'version'
        AND b.result->>'task'=r.plan->$2::int->'fixture'->>'task'
        AND jsonb_typeof(b.result->'raw')='string' AND jsonb_typeof(b.result->'evaluation')='object'
        AND $3::int=COALESCE((SELECT max(v.revision) FROM public.ki_benchmark_reviews v
          WHERE v.run_id=r.id AND v.case_index=b.case_index),0)
      ON CONFLICT DO NOTHING RETURNING revision`,[id,index,revision,actor,factsValid,contextValid,note,score]);
    if(rows.length!==1)throw fail("Ergebnis fehlt oder Fachprüfung wurde inzwischen geändert");
    return rows[0];
  });
  const packageFor=async(client,id)=>{
    if(!await reviewAvailable(client))throw fail("Modulaktualisierung erforderlich");
    const run=await readRun(client,id);
    const {rows}=await client.query("SELECT case_index,result FROM public.ki_benchmark_results WHERE run_id=$1::uuid ORDER BY case_index",[id]);
    return reviewPackage(run,rows);
  };
  const exportReviews=id=>coreTransaction(client=>packageFor(client,id));
  const importReviews=({id,actor,body})=>coreTransaction(async client=>{
    await lockReviews(client,id);
    const reviews=validateReviews(await packageFor(client,id),body);
    const {rowCount}=await client.query(`INSERT INTO public.ki_benchmark_reviews
      (run_id,case_index,revision,actor_id,facts_valid,context_valid,note,score,reviewer_kind,reviewer_label)
      SELECT $1::uuid,x.idx,1+COALESCE((SELECT max(v.revision) FROM public.ki_benchmark_reviews v
        WHERE v.run_id=$1::uuid AND v.case_index=x.idx),0),$2,x.facts,x.context,x.note,x.score,'ki','Claude (KI-Fachprüfung)'
      FROM jsonb_to_recordset($3::jsonb) AS x(idx int,facts boolean,context boolean,note text,score smallint)`,
      [id,actor,JSON.stringify(reviews)]);
    if(rowCount!==reviews.length)throw fail("Unvollständige Fachprüfung");
    return {imported:rowCount};
  });
  const runFields='id,status,next_index AS "nextIndex",jsonb_array_length(plan) AS total,catalog_version,created_at,updated_at';
  // First and last plan entry are enough to name the models of a run.
  const listRuns=()=>coreTransaction(async client=>(await client.query(
    `SELECT ${runFields},${await coreRevision(client)>=5?'failure_code AS "failureCode",failure_hint AS "failureHint",':""}plan #>> '{0,fixture,task}' AS task,plan #>> '{0,textMode}' AS "textMode",
      plan #> '{0,sequence}' IS NOT NULL AS sequence,plan #>> '{0,fixture,version}' AS "fixtureVersion",
      plan #>> '{0,model,name}' AS model,plan #>> '{-1,model,name}' IS DISTINCT FROM plan #>> '{0,model,name}' AS "moreModels",plan #>> '{0,retryOf}' AS "retryOf",plan #>> '{0,knowledge,digest}' IS NOT NULL AS knowledge,
      COALESCE(plan #>> '{0,fixture,task}'='scan',false) AS scan,
      CASE WHEN status IN ('queued','paused') THEN COALESCE(plan #>> '{0,fixture,id}'='hochwasser-001' AND plan #>> '{0,sequence,total}'='100',false) ELSE false END AS exercise,
      CASE WHEN status IN ('queued','paused') AND plan #>> '{0,textMode}'='experimental'
        AND plan #>> '{0,fixture,context,phase}'='experimental' THEN 'operations/experimental'
        WHEN status IN ('queued','paused') AND plan #>> '{0,textMode}'='pack-course'
        AND plan #>> '{0,fixture,id}'='pack-verlauf-001' THEN 'operations/pack-course'
        WHEN status IN ('queued','paused') AND plan #>> '{0,textMode}' IN ('quick','full','custom')
        AND plan #>> '{0,fixture,task}' IN ('chat','summarization','situation-question','analysis','start','operations','rag')
        OR status IN ('queued','paused') AND plan #>> '{0,fixture,task}'='scan' AND plan #>> '{0,textMode}'='scan'
        OR status IN ('queued','paused') AND plan #>> '{0,fixture,task}'='chat'
        AND plan #>> '{0,textMode}' IN ('knowledge-quick','knowledge-full')
        THEN (plan #>> '{0,fixture,task}') || '/' || (plan #>> '{0,textMode}') END AS "textRun"
      FROM public.ki_benchmark_runs ORDER BY created_at DESC,id LIMIT 100`)).rows.map(describeRun));
  const canDeleteRuns=()=>coreTransaction(async client=>await coreRevision(client)>=4);
  // Core revision 4: only the SECURITY DEFINER function deletes. The audit
  // entry is committed before Core, so no deletion remains unlogged.
  const deleteRun=({id,actor})=>coreTransaction(async core=>{
    if(typeof actor!=="string"||!actor.trim())throw fail("Benutzeridentität fehlt");
    if(!(await coreRevision(core)>=4))throw fail("Modul zuerst mit deploy.sh --mit-benchmark aktualisieren");
    await lockReviews(core,id);
    const run=(await core.query("SELECT "+runFields+" FROM public.ki_benchmark_runs WHERE id=$1::uuid",[id])).rows[0];
    const outcome=(await core.query("SELECT public.ki_benchmark_delete_run($1::uuid) AS outcome",[id])).rows[0]?.outcome;
    if(outcome==="missing")throw Object.assign(Error("Benchmarklauf nicht vorhanden"),{status:404});
    if(outcome==="active")throw fail("Laufender oder wiederherzustellender Lauf kann nicht gelöscht werden");
    if(outcome==="referenced")throw fail("Eine geplante oder pausierte Fehlerwiederholung benötigt diesen Lauf. Zuerst diese löschen.");
    if(outcome!=="deleted")throw fail("Löschen nicht bestätigt");
    await configTransaction(client=>client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
      VALUES($1,'kiBenchmark.deleteRun','core','completed',$2,$3::jsonb)`,[actor,randomUUID(),
        JSON.stringify({runId:id,status:run?.status,catalogVersion:run?.catalog_version,nextIndex:run?.nextIndex,total:run?.total,createdAt:run?.created_at})]));
    return {deleted:true,id};
  }).catch(error=>{throw error?.code==="55P03"?fail("Lauf wird gerade verwendet. Bitte erneut versuchen."):error;});
  const runSummary=id=>coreTransaction(async client=>(await client.query(
    "SELECT "+runFields+" FROM public.ki_benchmark_runs WHERE id=$1::uuid",[id])).rows[0]??null);
  const isInstalled=async()=>{
    const [core,config]=await Promise.all([
      coreTransaction(async client=>(await client.query("SELECT version FROM public.ki_benchmark_core_version WHERE singleton")).rows),
      configTransaction(async client=>(await client.query("SELECT version FROM public.ki_benchmark_config_version WHERE singleton")).rows)
    ]);
    return [[core,"core"],[config,"config"]].every(([rows,role])=>rows.length===1&&
      Number.isInteger(rows[0].version)&&rows[0].version>=1&&rows[0].version<=MODULE_REVISIONS[role]);
  };
  // The execution grant is a separate, read-only column. Disabling the
  // addon masks that grant for the planner and for admission under the lease.
  const readSettings=async client=>{
    const row=(await client.query(`SELECT enabled,settings,
      has_column_privilege(current_user,'public.ki_benchmark_settings','settings','UPDATE') AS configurable
      FROM public.ki_benchmark_settings WHERE singleton`)).rows[0];
    if(!row)return null;
    const value=row.settings?.moduleDisabled;
    if(value!==undefined&&typeof value!=="boolean")throw fail("Ungültiger Benchmark-Modulstatus");
    return {...row,disabled:value===true,enabled:row.enabled===true&&value!==true};
  };
  const settings=()=>configTransaction(readSettings);
  // Execution grant and its last logged change (install.sh or admin panel).
  const executionStatus=()=>configTransaction(readExecutionGrant);
  // Admin panel (Config revision 3): only through the logging SECURITY DEFINER
  // function; the runtime role has no direct write right on grant or log.
  const setExecutionGrant=({enabled,esasUser,systemUser,host})=>configTransaction(async client=>{
    if(typeof enabled!=="boolean"||typeof esasUser!=="string"||!esasUser.trim()||esasUser.length>200||/[\u0000-\u001f\u007f]/.test(esasUser))
      throw fail("Ungültige Freigabeaktion");
    const version=(await client.query("SELECT version FROM public.ki_benchmark_config_version WHERE singleton")).rows[0]?.version;
    if(version!==3)throw fail("Modul zuerst mit deploy.sh --mit-benchmark aktualisieren");
    const row=(await client.query("SELECT previous,enabled FROM public.ki_benchmark_set_execution($1,$2,$3,$4)",
      [enabled,esasUser.trim(),systemUser,host])).rows[0];
    if(!row||row.enabled!==enabled)throw fail("Freigabe nicht bestätigt");
    return {enabled,previous:row.previous===true,changed:row.previous!==enabled};
  });
  // Serialize the switch with case revisions in this Config database, even
  // on older installations that have SELECT-only settings permissions.
  const catalogWrite=work=>configTransaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock_shared('public.ki_benchmark_settings'::regclass::oid::bigint)");
    if((await readSettings(client))?.disabled!==false)throw fail("Benchmark-Modul deaktiviert");
    return work(client);
  });
  const setModuleDisabled=({disabled,actor})=>configTransaction(async client=>{
    if(typeof disabled!=="boolean"||typeof actor!=="string"||!actor.trim())throw fail("Ungültiger Modulwechsel");
    await client.query("SELECT pg_advisory_xact_lock('public.ki_benchmark_settings'::regclass::oid::bigint)");
    const current=await readSettings(client);
    if(!current?.configurable)throw fail("Modulrechte im Prüfstand mit --mit-benchmark aktualisieren");
    if(current.disabled===disabled)throw fail("Modulstatus wurde bereits geändert. Adminpanel neu laden.");
    const {rowCount}=await client.query(`UPDATE public.ki_benchmark_settings
      SET settings=settings || jsonb_build_object('moduleDisabled',$1::boolean,
          'moduleChangedBy',$2::text,'moduleChangedAt',clock_timestamp())
      WHERE singleton AND COALESCE(settings->'moduleDisabled','false'::jsonb)=to_jsonb(NOT $1::boolean)`,[disabled,actor]);
    if(rowCount!==1)throw fail("Modulstatus wurde geändert. Adminpanel neu laden.");
    return {disabled};
  });
  const listCustomCases=()=>configTransaction(async client=>(await client.query(
    "SELECT id,enabled,definition-'image' AS definition,updated_at FROM public.ki_benchmark_custom_cases ORDER BY updated_at DESC,id")).rows);
  const loadCustomCase=id=>configTransaction(async client=>(await client.query(
    "SELECT id,enabled,definition FROM public.ki_benchmark_custom_cases WHERE id=$1::uuid",[id])).rows[0]??null);
  const insertCustomCase=({id,definition})=>catalogWrite(async client=>{
    await client.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1::uuid,$2::jsonb)",[id,JSON.stringify(definition)]);
  });
  // Meldezettel import: all revisions or none. A parallel import of the same
  // crop is detected under the lock and rejects the whole transaction.
  const importCustomCases=({insert,replace})=>catalogWrite(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(71364,hashtext('ki_benchmark_scan_import'))");
    for(const {id,expectedVersion} of replace){
      const {rowCount}=await client.query("UPDATE public.ki_benchmark_custom_cases SET enabled=false,updated_at=clock_timestamp() WHERE id=$1::uuid AND definition->>'version'=$2 AND enabled",[id,expectedVersion]);
      if(rowCount!==1)throw fail("Testfall wurde geändert oder deaktiviert");
    }
    const {rows}=await client.query(`SELECT count(*)::int AS n FROM public.ki_benchmark_custom_cases
      WHERE enabled AND definition->>'task'='scan' AND definition#>>'{review,imageSha256}'=ANY($1::text[])`,[insert.map(row=>row.definition.review.imageSha256)]);
    if(rows[0].n)throw fail("Referenzen wurden gleichzeitig geändert. Import erneut starten.");
    for(const {id,definition} of insert)
      await client.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1::uuid,$2::jsonb)",[id,JSON.stringify(definition)]);
  });
  const replaceCustomCase=({id,expectedVersion,nextId,definition})=>catalogWrite(async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_custom_cases SET enabled=false,updated_at=clock_timestamp() WHERE id=$1::uuid AND definition->>'version'=$2 AND enabled",[id,expectedVersion]);
    if(rowCount!==1)throw fail("Testfall wurde geändert oder deaktiviert");
    await client.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1::uuid,$2::jsonb)",[nextId,JSON.stringify(definition)]);
  });
  const setCustomCaseEnabled=({id,expectedVersion,enabled})=>catalogWrite(async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_custom_cases SET enabled=$3,updated_at=clock_timestamp() WHERE id=$1::uuid AND definition->>'version'=$2",[id,expectedVersion,enabled]);
    if(rowCount!==1)throw fail("Testfall-Version nicht vorhanden");
  });
  // Keep the Core scenario and review revision stable through Config commit.
  // Never perform Ollama I/O while either database lock is held.
  const profileTransaction=({id,actor,task,confirmation,assertAllowed,decide})=>coreTransaction(async core=>{
    const state=await core.query(`SELECT s.scenario_id FROM public.scenario_state s
      JOIN public.scenarios p ON p.id=s.scenario_id WHERE s.singleton AND NOT s.active
      AND s.demo_started_at IS NULL AND p.status IN ('planned','ended') FOR SHARE OF s`);
    if(state.rowCount!==1)throw fail("Inaktiver Arbeitsbereich erforderlich");
    let run,rows;
    if(id){
      await lockReviews(core,id);
      run=await readRun(core,id);
      rows=await readRows(core,id);
    }
    return configTransaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock('public.ki_benchmark_settings'::regclass::oid::bigint)");
      const settings=await readSettings(client);
      if(!settings?.configurable||settings.disabled||id&&!settings.enabled)throw fail("Profilwechsel nicht verfügbar");
      const backups=settings.settings.profileBackups??{};
      const modules=["llmTasks",...(task==="summarization"?["aiAnalysis"]:[]),...(id?["promptTemplates"]:[])].sort();
      for(const module of modules)await client.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[module]);
      const data=Object.fromEntries((await client.query(`SELECT d.module,COALESCE(s.settings,d.settings) AS settings
        FROM public.module_defaults d LEFT JOIN public.module_settings s ON s.module=d.module
        WHERE d.module=ANY($1::text[])`,[modules])).rows.map(r=>[r.module,r.settings]));
      const {next,backup,preview}=decide({run,rows,data,backup:backups[task]});
      assertAllowed();
      preview.confirmation=createHash("sha256").update(JSON.stringify([actor,settings.settings.profileGeneration??null,preview.confirmation])).digest("hex");
      if(confirmation===undefined)return preview;
      if(confirmation!==preview.confirmation)throw fail("Vorschau veraltet. Erneut prüfen.");
      const {createConfigModuleStore}=await import("../../server/services/configModuleStore.mjs");
      for(const [module,value] of Object.entries(next))
        await createConfigModuleStore(module,{transaction:work=>work(client)}).update(()=>value,actor);
      if(backup)backups[task]=backup;else delete backups[task];
      const saved=await client.query(`UPDATE public.ki_benchmark_settings SET settings=settings || jsonb_build_object('profileBackups',$1::jsonb,'profileGeneration',$2::text) WHERE singleton`,[JSON.stringify(backups),randomUUID()]);
      if(saved.rowCount!==1)throw fail("Profilsicherung fehlgeschlagen");
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,$2,'config','completed',$3,$4::jsonb)`,[actor,id?"kiBenchmark.adopt":"kiBenchmark.rollback",randomUUID(),
          JSON.stringify({task,runId:preview.runId,confirmation})]);
      assertAllowed();
      return {saved:true,task};
    });
  });
  return Object.freeze({importReviews,exportReviews,profileTransaction,isInstalled,reviewDetail,recordReview,comparisonRows,listRuns,canDeleteRuns,deleteRun,runSummary,listCustomCases,loadCustomCase,insertCustomCase,importCustomCases,replaceCustomCase,setCustomCaseEnabled,load,create,start,checkpoint,finish,recordRefusal,markRecovery:(id,failureCode,lease)=>finish(id,"recovery",lease,failureCode),results,checkpointAt,settings,executionStatus,setExecutionGrant,setModuleDisabled});
}

