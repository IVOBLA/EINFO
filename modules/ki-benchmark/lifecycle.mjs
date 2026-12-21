import {readFile} from "node:fs/promises";
const owned=Object.freeze({
  core:["ki_benchmark_core_version","ki_benchmark_runs","ki_benchmark_results","ki_benchmark_reviews"],
  config:["ki_benchmark_config_version","ki_benchmark_settings","ki_benchmark_custom_cases","ki_benchmark_execution_log"]
});
// Only fixed, separately provisioned application roles receive explicit
// least-privilege rights. No public grants, DDL, DELETE, or chatbot privileges.
const runtimeGrants=Object.freeze({
  core:[
    "GRANT SELECT ON TABLE public.ki_benchmark_core_version TO einfo_core_runtime",
    "GRANT SELECT, INSERT, UPDATE ON TABLE public.ki_benchmark_runs TO einfo_core_runtime",
    "GRANT SELECT, INSERT ON TABLE public.ki_benchmark_results TO einfo_core_runtime",
    "GRANT SELECT, INSERT ON TABLE public.ki_benchmark_reviews TO einfo_core_runtime"
  ],
  config:[
    "GRANT SELECT ON TABLE public.ki_benchmark_config_version, public.ki_benchmark_settings TO einfo_config_runtime",
    "GRANT UPDATE (settings) ON TABLE public.ki_benchmark_settings TO einfo_config_runtime",
    "GRANT SELECT, INSERT, UPDATE ON TABLE public.ki_benchmark_custom_cases TO einfo_config_runtime",
    // No direct write right on the grant or its log. The admin panel may only
    // call the logging SECURITY DEFINER function of revision 3.
    "GRANT SELECT ON TABLE public.ki_benchmark_execution_log TO einfo_config_runtime",
    "GRANT EXECUTE ON FUNCTION public.ki_benchmark_set_execution(boolean,text,text,text) TO einfo_config_runtime"
  ]
});
const conflict=message=>Object.assign(Error(message),{status:409});
async function existing(client,role){
  const {rows}=await client.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname=ANY($1::text[]) AND c.relkind='r'",[owned[role]]);
  return new Set(rows.map(r=>r.relname));
}
async function inspect(client,role){
  const tables=await existing(client,role);
  if(!tables.size)return false;
  if(!tables.has(owned[role][0]))throw conflict("Unvollständige modul-eigene SQL-Installation");
  const table=role==="core"?"public.ki_benchmark_core_version":"public.ki_benchmark_config_version";
  const {rows}=await client.query("SELECT version FROM "+table+" WHERE singleton");
  const revision=rows[0]?.version;
  if(rows.length!==1||![1,2,3].includes(revision))throw conflict("Unbekannte Modul-Schemaversion");
  const expected=revision===1?owned[role].slice(0,3):owned[role];
  if(tables.size!==expected.length||expected.some(name=>!tables.has(name)))throw conflict("Unvollständige modul-eigene SQL-Installation");
  return revision;
}
export async function inspectBenchmarkInstallation({core,config}){
  const [a,b]=await Promise.all([inspect(core,"core"),inspect(config,"config")]);
  return {installed:!!a&&!!b,partial:!!a!==!!b};
}
async function transact(client,work){
  await client.query("BEGIN");
  try{const result=await work();await client.query("COMMIT");return result;}
  catch(error){await client.query("ROLLBACK");throw error;}
}
// Privileged installer only: no web route, no production service credentials.
// Caller must hold the deployment lock and stop the optional worker.
export async function changeBenchmarkInstallation({core,config,action,verifyStopped}){
  if(!["install","remove"].includes(action))throw Error("Ungültige Modulaktion");
  // A missing/false/ambiguous verification is not authorization for DDL.
  if(typeof verifyStopped!=="function"||await verifyStopped()!==true)
    throw conflict("Stillstand und Deployment-Sperre nicht bestätigt");
  const lock=(await core.query("SELECT operation_id FROM public.exclusive_maintenance WHERE singleton")).rows;
  if(lock.length)throw conflict("Exklusive Wartung noch aktiv; zuerst Recovery abschließen");
  const initial=await inspectBenchmarkInstallation({core,config});
  if(action==="remove"&&await inspect(core,"core")){
    const {rows}=await core.query("SELECT EXISTS(SELECT 1 FROM public.ki_benchmark_runs WHERE status IN ('running','recovery')) AS active");
    if(rows[0]?.active!==false)throw conflict("Benchmarklauf oder Recovery aktiv");
  }
  for(const [role,client] of [["core",core],["config",config]]){
    if(await verifyStopped()!==true)throw conflict("Stillstand während Moduländerung nicht bestätigt");
    const installed=await inspect(client,role);
    if(action==="remove"&&!installed)continue;
    const filename=role+(action==="remove"?"-remove":"")+"-001.sql";
    await transact(client,async()=>{
      // Newer revisions are removed first, then revision 1 objects.
      if(action==="remove"&&installed===3)
        await client.query(await readFile(new URL("./migrations/"+role+"-remove-003.sql",import.meta.url),"utf8"));
      if(action==="remove"&&installed>=2)
        await client.query(await readFile(new URL("./migrations/"+role+"-remove-002.sql",import.meta.url),"utf8"));
      if(!installed||action==="remove")await client.query(await readFile(new URL("./migrations/"+filename,import.meta.url),"utf8"));
      if(action==="install"&&installed<2)
        await client.query(await readFile(new URL("./migrations/"+role+"-002.sql",import.meta.url),"utf8"));
      if(action==="install"&&installed<3)
        await client.query(await readFile(new URL("./migrations/"+role+"-003.sql",import.meta.url),"utf8"));
      // Reapply grants also for an existing installation (upgrade/repair).
      if(action==="install")for(const sql of runtimeGrants[role])await client.query(sql);
    });
  }
  return {previous:initial,current:await inspectBenchmarkInstallation({core,config})};
}

