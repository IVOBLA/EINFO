// SQL repository for module-owned objects in existing Core and Config DBs.
const fail=message=>Object.assign(Error(message),{status:409});
export function createBenchmarkRepository({coreTransaction,configTransaction}){
  const load=id=>coreTransaction(async client=>{
    const {rows}=await client.query("SELECT id,status,plan,next_index AS \"nextIndex\",catalog_version FROM public.ki_benchmark_runs WHERE id=$1::uuid",[id]);
    return rows[0]??null;
  });
  const create=({id,plan,catalogVersion,actor})=>coreTransaction(async client=>{
    await client.query("INSERT INTO public.ki_benchmark_runs(id,status,plan,catalog_version,created_by) VALUES($1::uuid,'queued',$2::jsonb,$3,$4)",[id,JSON.stringify(plan),catalogVersion,actor]);
  });
  // Execution state belongs to the exact durable lease generation, not just
  // a resumable run ID. Lock the marker inside each mutation's transaction.
  const fenced=(id,lease,work)=>{
    if(lease?.operationId!==id||typeof lease?.withTransactionFence!=="function")
      throw fail("Passende Wartungsverriegelung für Benchmarklauf erforderlich");
    return lease.withTransactionFence(coreTransaction,work);
  };
  const start=async (id,lease)=>{
    const applied=await fenced(id,lease,async client=>{
      const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET status='running',updated_at=clock_timestamp() WHERE id=$1::uuid AND status IN ('queued','paused')",[id]);
      return rowCount===1;
    });
    // Report a confirmed no-op only after the transaction has returned.
    if(!applied)throw Object.assign(fail("Benchmarklauf nicht startbar"),{code:"BENCHMARK_START_REJECTED"});
  };
  const checkpoint=(id,index,result,lease)=>fenced(id,lease,async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET next_index=next_index+1,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='running' AND next_index=$2 AND next_index<jsonb_array_length(plan)",[id,index]);
    if(rowCount!==1)throw fail("Benchmark-Checkpoint stimmt nicht überein");
    await client.query("INSERT INTO public.ki_benchmark_results(run_id,case_index,result) VALUES($1::uuid,$2,$3::jsonb)",[id,index,JSON.stringify(result)]);
  });
  const finish=(id,status,lease)=>fenced(id,lease,async client=>{
    if(!["completed","paused","aborted","failed","recovery"].includes(status))throw Error("Ungültiger Laufstatus");
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_runs SET status=$2,updated_at=clock_timestamp() WHERE id=$1::uuid AND status='running' AND ($2<>'completed' OR next_index=jsonb_array_length(plan))",[id,status]);
    if(rowCount!==1)throw fail("Benchmarklauf nicht abschließbar");
  });
  const checkpointAt=(id,index)=>coreTransaction(async client=>{
    const {rows}=await client.query("SELECT result FROM public.ki_benchmark_results WHERE run_id=$1::uuid AND case_index=$2",[id,index]);
    return rows[0]?.result??null;
  });
  const results=id=>coreTransaction(async client=>(await client.query("SELECT case_index,result,recorded_at FROM public.ki_benchmark_results WHERE run_id=$1::uuid ORDER BY case_index",[id])).rows);
  // Omit raw answers and large context checkpoints before transfer.
  const comparisonRows=id=>coreTransaction(async client=>(await client.query(
    `SELECT case_index,
      (result - ARRAY['raw','sequenceCheckpoint','prompt','messages','reference','image','rankedIds','evaluation']::text[]) ||
      jsonb_build_object('evaluation', CASE WHEN jsonb_typeof(result->'evaluation')='object' THEN (result->'evaluation') - ARRAY['factMatches','validationError','applicationError']::text[] END) AS result
      FROM public.ki_benchmark_results WHERE run_id=$1::uuid ORDER BY case_index LIMIT 10001`,[id])).rows);
  const runFields='id,status,next_index AS "nextIndex",jsonb_array_length(plan) AS total,catalog_version,created_at,updated_at';
  const listRuns=()=>coreTransaction(async client=>(await client.query(
    "SELECT "+runFields+" FROM public.ki_benchmark_runs ORDER BY created_at DESC,id LIMIT 100")).rows);
  const runSummary=id=>coreTransaction(async client=>(await client.query(
    "SELECT "+runFields+" FROM public.ki_benchmark_runs WHERE id=$1::uuid",[id])).rows[0]??null);
  const isInstalled=async()=>{
    const [core,config]=await Promise.all([
      coreTransaction(async client=>(await client.query("SELECT version FROM public.ki_benchmark_core_version WHERE singleton")).rows),
      configTransaction(async client=>(await client.query("SELECT version FROM public.ki_benchmark_config_version WHERE singleton")).rows)
    ]);
    return [core,config].every(rows=>rows.length===1&&rows[0].version===1);
  };
  const settings=()=>configTransaction(async client=>(await client.query("SELECT enabled,settings FROM public.ki_benchmark_settings WHERE singleton")).rows[0]??null);
  const listCustomCases=()=>configTransaction(async client=>(await client.query(
    "SELECT id,enabled,definition-'image' AS definition,updated_at FROM public.ki_benchmark_custom_cases ORDER BY updated_at DESC,id")).rows);
  const loadCustomCase=id=>configTransaction(async client=>(await client.query(
    "SELECT id,enabled,definition FROM public.ki_benchmark_custom_cases WHERE id=$1::uuid",[id])).rows[0]??null);
  const insertCustomCase=({id,definition})=>configTransaction(async client=>{
    await client.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1::uuid,$2::jsonb)",[id,JSON.stringify(definition)]);
  });
  const replaceCustomCase=({id,expectedVersion,nextId,definition})=>configTransaction(async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_custom_cases SET enabled=false,updated_at=clock_timestamp() WHERE id=$1::uuid AND definition->>'version'=$2 AND enabled",[id,expectedVersion]);
    if(rowCount!==1)throw fail("Testfall wurde geändert oder deaktiviert");
    await client.query("INSERT INTO public.ki_benchmark_custom_cases(id,definition) VALUES($1::uuid,$2::jsonb)",[nextId,JSON.stringify(definition)]);
  });
  const setCustomCaseEnabled=({id,expectedVersion,enabled})=>configTransaction(async client=>{
    const {rowCount}=await client.query("UPDATE public.ki_benchmark_custom_cases SET enabled=$3,updated_at=clock_timestamp() WHERE id=$1::uuid AND definition->>'version'=$2",[id,expectedVersion,enabled]);
    if(rowCount!==1)throw fail("Testfall-Version nicht vorhanden");
  });
  return Object.freeze({isInstalled,comparisonRows,listRuns,runSummary,listCustomCases,loadCustomCase,insertCustomCase,replaceCustomCase,setCustomCaseEnabled,load,create,start,checkpoint,finish,markRecovery:(id,_reason,lease)=>finish(id,"recovery",lease),results,checkpointAt,settings});
}

