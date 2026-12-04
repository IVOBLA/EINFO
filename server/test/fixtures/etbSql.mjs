import {randomUUID} from "node:crypto";
import {createEtbService} from "../../utils/einsatztagebuch.mjs";

export function sqlEtbFixture({id="scenario-test",mode="active",query,beforeTransaction,withConfigClient}={}){
  const generation=randomUUID(),scope={id,generation},at=new Date(Date.now()-10000).toISOString();
  const start={id:generation,lifecycle_key:"start",request_payload:{lifecycleStartedAt:at},scenario_id:id,nr:1};
  const active=!["inactive","ended"].includes(mode);
  const calls=[];
  const db={async query(q,args=[]){
    const sql=typeof q==="string"?q:q.text;
    if(typeof q!=="string")args=q.values;
    calls.push([sql,args]);
    const custom=await query?.(sql,args);
    if(custom!==undefined)return custom;
    if(sql.includes("FROM public.scenario_state"))return {rows:mode==="missing-state"?[]:[{scenario_id:id,active,generation:mode==="inactive"?null:generation}]};
    if(sql.includes("FROM public.scenarios"))return {rows:[{status:mode==="ended"?"ended":active&&mode!=="invalid-state"?"active":"planned",started_at:mode==="inactive"?null:at,ended_at:mode==="ended"?at:null,title:"Test",stab:"CI"}]};
    if(sql.includes("lifecycle_key IN"))return {rows:mode==="missing-start"?[]:mode==="ended-core"?[start,{id:randomUUID(),lifecycle_key:"end"}]:mode==="wrong-generation"?[{...start,id:randomUUID()}]:[start]};
    if(sql.includes("SELECT id,scenario_id,nr FROM"))return {rows:[start]};
    if(sql.includes("COALESCE(MAX(nr)"))return {rows:[{nr:2}]};
    return {rows:[],rowCount:0};
  }};
  const service=createEtbService({withTransaction:async fn=>{await beforeTransaction?.();return fn(db);},
    withConfigClient:withConfigClient??(()=>{throw Error("Unexpected Config query");})});
  return {service,scope,start,calls};
}
