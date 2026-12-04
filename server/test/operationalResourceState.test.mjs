import {test} from "node:test";
import assert from "node:assert/strict";
import {createOperationalResourceState} from "../services/operationalResourceState.mjs";

const scope={id:"workspace",generation:null};
const actor={id:"admin",label:"Admin"};

function fixture(){
  const calls=[];
  const group={available:true,unavailable_until:null,alerted:false};
  const client={async query(sql,args){
    calls.push({sql,args});
    if(sql.includes("pg_advisory_xact_lock"))return {rows:[]};
    if(sql.startsWith("SELECT 1 FROM public.unit_status"))return {rowCount:1};
    if(sql.startsWith("SELECT * FROM public.group_status"))return {rows:[group]};
    if(sql.startsWith("UPDATE public.unit_status"))return {rows:[{unit_id:"unit",available:args[2],unavailable_until:args[3]}]};
    if(sql.startsWith("INSERT INTO public.operational_audit"))return {rows:[]};
    if(sql.startsWith("INSERT INTO public.group_status"))return {rows:[{available:args[2],unavailable_until:args[3],alerted:args[4]}]};
    throw Error("Unexpected query: "+sql);
  }};
  const service=createOperationalResourceState({
    scenarios:{withOperational:async(actual,fn)=>{assert.deepEqual(actual,scope);return fn({client});}},
    transaction:fn=>fn(client)
  });
  return {service,calls};
}

test("group availability resets individual availability even on repeated group commands",async()=>{
  const {service,calls}=fixture();
  await service.setGroupStatus({scope,actor,organization:"FF",available:true});
  const update=calls.find(c=>c.sql.startsWith("UPDATE public.unit_status"));
  assert.deepEqual(update.args,["workspace","FF",true,null]);
  const audit=calls.find(c=>c.sql.startsWith("INSERT INTO public.operational_audit"));
  assert.equal(audit.args[3],"group-availability");
  assert.equal(audit.args[2],"unit");
  assert.ok(!calls.some(c=>c.sql.startsWith("INSERT INTO public.group_status")));
});

test("alert-only group commands do not overwrite unit availability",async()=>{
  const {service,calls}=fixture();
  const result=await service.setGroupStatus({scope,actor,organization:"FF",alerted:true});
  assert.equal(result.alerted,true);
  assert.ok(!calls.some(c=>c.sql.startsWith("UPDATE public.unit_status")));
});
