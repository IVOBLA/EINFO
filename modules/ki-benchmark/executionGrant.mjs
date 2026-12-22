// Execution grant of the optional benchmark. Changed by the privileged offline
// installer (install.sh enable|disable) or, from Config revision 3, in the admin
// panel through a logging SECURITY DEFINER function (Administrator with unlocked
// master key). Every change is appended to the module-owned Config log with
// time, system user, host, tool and, for the admin panel, the ESAS user.
import {inspectBenchmarkInstallation} from "./lifecycle.mjs";

const conflict=message=>Object.assign(Error(message),{status:409});
const userPattern=/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$/;
const hostPattern=/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;
export function validateOperator(operator){
  if(!userPattern.test(operator?.user??"")||!hostPattern.test(operator?.host??""))
    throw Error("Systembenutzer oder Rechnername ungültig");
  return {user:operator.user,host:operator.host};
}
const exists=async(client,table)=>(await client.query("SELECT to_regclass($1) IS NOT NULL AS present",["public."+table])).rows[0]?.present===true;

// Read-only status for inspect, preflight and the admin panel.
export async function readExecutionGrant(config){
  if(!await exists(config,"ki_benchmark_settings"))return {installed:false,enabled:false,lastChange:null};
  const enabled=(await config.query("SELECT enabled FROM public.ki_benchmark_settings WHERE singleton")).rows[0]?.enabled===true;
  let lastChange=null;
  if(await exists(config,"ki_benchmark_execution_log")){
    // to_jsonb reads revision 2 (without tool user) and revision 3 alike.
    const row=(await config.query(`SELECT to_jsonb(l) AS entry FROM public.ki_benchmark_execution_log l ORDER BY id DESC LIMIT 1`)).rows[0]?.entry;
    if(row)lastChange={enabled:row.enabled===true,changedAt:new Date(row.changed_at).toISOString(),user:row.system_user_name,host:row.host_name,
      tool:row.tool==="adminpanel"?"adminpanel":"install.sh",esasUser:typeof row.esas_user==="string"?row.esas_user:null};
  }
  // Config revision 3: the grant can also be changed in the admin panel.
  const adminPanel=(await config.query("SELECT to_regprocedure('public.ki_benchmark_set_execution(boolean,text,text,text)') IS NOT NULL AS present")).rows[0]?.present===true;
  return {installed:true,enabled,lastChange,adminPanel};
}

// enable: same preconditions as install (stopped services, inactive staff,
// released databases, no open maintenance, complete current installation).
// disable: always possible, also with an open maintenance marker or a partial
// installation. It only withdraws the grant and never touches run data.
export async function changeExecutionGrant({core,config,enabled,operator,verifyStopped}){
  if(typeof enabled!=="boolean")throw Error("Ungültige Freigabeaktion");
  const {user,host}=validateOperator(operator);
  if(enabled){
    if(typeof verifyStopped!=="function"||await verifyStopped()!==true)
      throw conflict("Stillstand und Deployment-Sperre nicht bestätigt");
    if((await core.query("SELECT operation_id FROM public.exclusive_maintenance WHERE singleton")).rows.length)
      throw conflict("Exklusive Wartung noch aktiv; zuerst Recovery abschließen");
    const state=await inspectBenchmarkInstallation({core,config});
    if(!state.installed||state.partial)throw conflict("Benchmark-Modul nicht vollständig installiert");
    if(!await exists(config,"ki_benchmark_execution_log"))
      throw conflict("Modul zuerst mit install.sh install aktualisieren");
  }else if(!await exists(config,"ki_benchmark_settings")){
    return {installed:false,enabled:false,previous:false,changed:false,logged:false};
  }
  const logged=await exists(config,"ki_benchmark_execution_log");
  await config.query("BEGIN");
  try{
    await config.query("SET LOCAL lock_timeout='5s'");
    const row=(await config.query("SELECT enabled FROM public.ki_benchmark_settings WHERE singleton FOR UPDATE")).rows[0];
    if(!row)throw conflict("Moduleinstellungen fehlen");
    const previous=row.enabled===true;
    await config.query("UPDATE public.ki_benchmark_settings SET enabled=$1 WHERE singleton",[enabled]);
    if(logged)await config.query(`INSERT INTO public.ki_benchmark_execution_log(enabled,previous,system_user_name,host_name)
      VALUES($1,$2,$3,$4)`,[enabled,previous,user,host]);
    // Re-check immediately before commit; a service start voids the grant.
    if(enabled&&await verifyStopped()!==true)throw conflict("Stillstand während der Freigabe nicht bestätigt");
    await config.query("COMMIT");
    return {installed:true,enabled,previous,changed:previous!==enabled,logged};
  }catch(error){
    await config.query("ROLLBACK").catch(()=>{});
    throw error;
  }
}
