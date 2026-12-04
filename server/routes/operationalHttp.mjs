// HTTP boundary for the common Core cutover. Never derive a mutation scope
// by looking up the currently active scenario at the time of the write.
import {operationalActorId} from "../utils/operationalActorId.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export const scopeHeader="X-EINFO-Operational-Scope";
export function scopeOf(state){
  return Object.freeze({id:state.scenario_id,generation:state.generation});
}
export function expectedScope(req,{allowEmpty=false}={}){
  const raw=req.get(scopeHeader);
  if(typeof raw!=="string"||raw.length>1000)throw fail("Arbeitsbereich und Startgeneration erforderlich",428);
  let value;
  try{value=JSON.parse(raw);}catch{throw fail("Arbeitsbereich ungültig");}
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).length!==2||
    !(typeof value.id==="string"&&value.id.trim()&&value.id.length<=200&&!value.id.includes("\0")||allowEmpty&&value.id===null)||
    !(value.generation===null||typeof value.generation==="string"&&uuid.test(value.generation))||
    (value.id===null&&value.generation!==null))throw fail("Arbeitsbereich ungültig");
  return Object.freeze({id:value.id,generation:value.generation});
}
export function actorOf(req){
  const user=req.user, id=operationalActorId(user?.id);
  if(typeof id!=="string"||!id.trim())throw fail("UNAUTHORIZED",401);
  const label=user.displayName||user.username||id;
  const roles=[...new Set([user.role,...(Array.isArray(user.roles)?user.roles:[])].map(r=>
    typeof r==="string"?r:r?.id??r?.role).filter(r=>typeof r==="string"&&r.trim()).map(r=>r.trim().toUpperCase()))];
  return Object.freeze({id,label,username:user.username??null,roles:Object.freeze(roles)});
}
export function expectedRevision(req,required=false){
  const revision=req.body?.revision;
  if(revision===undefined){if(required)throw fail("Entitätsrevision erforderlich",428);return undefined;}
  if(!Number.isSafeInteger(revision)||revision<0)throw fail("Revision ungültig");
  return revision;
}
export function operationalRead(domain,project,{allowEmpty=false}={}){
  return async(req,res)=>{
    const result=await domain.snapshot(async(state,read)=>{
      const scope=scopeOf(state);
      if(!read&&!allowEmpty)throw fail("Arbeitsbereich noch nicht eingerichtet",503);
      return {scope,body:await project(read,state,req,res)};
    });
    res.set(scopeHeader,JSON.stringify(result.scope));
    res.set("Cache-Control","private, no-store");
    res.json(result.body);
  };
}
export function operationalWrite(command,{onCommitted=()=>{},allowEmpty=false,requireRevision=false,echoScope=false}={}){
  return async(req,res)=>{
    const scope=expectedScope(req,{allowEmpty}),actor=actorOf(req);
    const result=await command({scope,actor,payload:req.body??{},expectedRevision:expectedRevision(req,requireRevision)},req);
    // Notification is not part of the database write. A notification error
    // must not turn a committed transaction into an apparent failed write.
    try{await onCommitted({scope,actor,result,req});}catch(error){console.warn("[core notification]",error.message);}
    if(echoScope)res.set(scopeHeader,JSON.stringify(scope));
    res.json(result);
  };
}
