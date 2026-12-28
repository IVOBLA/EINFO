// One lock order for lease acquisition, edits and print history: lock the
// immutable message row before reading/writing its lease or print records.
import {operationalActorId} from "../utils/operationalActorId.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const fields="owner_id,username,owner_label,locked_at,expires_at";
function identity(actor){
  const id=operationalActorId(actor?.id);
  if(typeof id!=="string"||!id.trim()||id.length>200||typeof actor?.label!=="string"||!actor.label.trim()||actor.label.length>200)
    throw fail("Benutzeridentität ungültig",401);
  if(actor.username!=null&&(typeof actor.username!=="string"||actor.username.length>200))throw fail("Benutzername ungültig");
  return {id,username:actor.username??null,label:actor.label};
}
export async function lockProtocolEntry(client,scenarioId,nr){
  if(!Number.isSafeInteger(nr)||nr<=0)throw fail("INVALID_NUMBER");
  const row=(await client.query("SELECT id FROM public.protocol_entries WHERE scenario_id=$1 AND gz=$2 FOR NO KEY UPDATE",[scenarioId,nr])).rows[0];
  if(!row)throw fail("NOT_FOUND",404);
  return row.id;
}
function describe(row){
  return {userId:row.owner_id,username:row.username,lockedBy:row.owner_label,lockedAt:new Date(row.locked_at).getTime(),expiresAt:new Date(row.expires_at).getTime()};
}
function check(row,actor){
  if(row&&row.owner_id!==actor.id)throw Object.assign(fail("LOCKED",423),{lockedBy:row.owner_label,lock:describe(row)});
}
async function current(client,scope,id){
  return (await client.query(`SELECT ${fields} FROM public.protocol_edit_locks
    WHERE scenario_id=$1 AND entry_id=$2 AND expires_at>clock_timestamp()`,[scope,id])).rows[0];
}
export function createOperationalProtocolLocks({scenarios,transaction}){
  async function acquire({scope,nr,actor}){
    const by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      const id=await lockProtocolEntry(client,scope.id,nr);
      const old=await current(client,scope.id,id);check(old,by);
      const row=(await client.query(`INSERT INTO public.protocol_edit_locks AS l(scenario_id,entry_id,owner_id,username,owner_label,locked_at,expires_at)
        VALUES($1,$2,$3,$4,$5,clock_timestamp(),clock_timestamp()+interval '5 minutes')
        ON CONFLICT(scenario_id,entry_id) DO UPDATE SET owner_id=EXCLUDED.owner_id,username=EXCLUDED.username,owner_label=EXCLUDED.owner_label,
        locked_at=CASE WHEN l.owner_id=EXCLUDED.owner_id AND l.expires_at>clock_timestamp() THEN l.locked_at ELSE EXCLUDED.locked_at END,
        expires_at=EXCLUDED.expires_at RETURNING ${fields}`,[scope.id,id,by.id,by.username,by.label])).rows[0];
      return {ok:true,lock:describe(row)};
    });
  }
  // Meldungen, die gerade jemand geöffnet hat. Die Simulation lässt sie aus und versucht es im nächsten Schritt erneut.
  async function lockedNumbers({scope}){
    return scenarios.withOperational(scope,async({client})=>(await client.query(`SELECT p.gz FROM public.protocol_edit_locks l
      JOIN public.protocol_entries p ON p.scenario_id=l.scenario_id AND p.id=l.entry_id
      WHERE l.scenario_id=$1 AND l.expires_at>clock_timestamp()`,[scope.id])).rows.map(row=>Number(row.gz)));
  }
  async function release({scope,nr,actor}){
    const by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      const id=await lockProtocolEntry(client,scope.id,nr);
      const old=await current(client,scope.id,id);check(old,by);
      if(!old)return {ok:true,released:false};
      await client.query("DELETE FROM public.protocol_edit_locks WHERE scenario_id=$1 AND entry_id=$2 AND owner_id=$3",[scope.id,id,by.id]);
      return {ok:true,released:true};
    });
  }
  async function releaseForActor({scope,actor}){
    const by=identity(actor);
    return scenarios.withOperational(scope,async({client})=>{
      const result=await client.query("DELETE FROM public.protocol_edit_locks WHERE scenario_id=$1 AND owner_id=$2",[scope.id,by.id]);
      return {ok:true,released:result.rowCount};
    });
  }
  // Session revocation invalidates the user-owned leases, not protocol data.
  // No client-provided scope: a concurrent lifecycle change must not leave
  // a revoked actor's leases behind. One parameterized query per batch.
  async function releaseForActors(actorIds){
    const ids=[...new Set(actorIds.map(operationalActorId))];
    if(ids.some(id=>typeof id!=="string"||!id.trim()||id.length>200))throw fail("Benutzeridentität ungültig",401);
    if(!ids.length)return {ok:true,released:0};
    return transaction(async client=>{
      const result=await client.query("DELETE FROM public.protocol_edit_locks WHERE owner_id=ANY($1::text[])",[ids]);
      return {ok:true,released:result.rowCount};
    });
  }
  // A restored database can contain leases with no corresponding live
  // session in the restored Config. Never revive these ephemeral locks.
  async function clearForRestore(){
    return transaction(async client=>{
      const result=await client.query("DELETE FROM public.protocol_edit_locks");
      return {ok:true,released:result.rowCount};
    });
  }
  return Object.freeze({acquire,lockedNumbers,release,releaseForActor,releaseForActors,clearForRestore});
}
