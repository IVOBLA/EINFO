import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalTasks} from "../services/operationalTasks.mjs";

const taskId="00000000-0000-4000-8000-000000000001";
const protocolId="00000000-0000-4000-8000-000000000002";
const scope={id:"scenario",generation:"generation"};
const actor={id:1,label:"S3"};
const input={roleLabel:"S3",title:"Aufgabe",status:"Erledigt",responsibleId:"S3",protocolIds:[protocolId]};
function fixture(status){
  const queries=[];
  const row={id:taskId,revision:1,sort_order:0,status:"Erledigt",protocol_id:protocolId,protocol_ids:[protocolId],responsible_id:"S3"};
  const result=rows=>({rows,rowCount:rows.length});
  const client={async query(sql,args){
    queries.push(sql);
    if(sql.includes("FOR UPDATE")&&sql.includes("FROM public.tasks"))return result([{revision:0,status:"Neu",sort_order:0,protocol_id:protocolId}]);
    if(sql.includes("AS position FROM public.tasks"))return result([{position:0}]);
    if(sql.includes("SELECT id FROM public.tasks"))return result([]);
    if(sql.includes("SELECT scenario_id,role_id FROM public.tasks"))return result([]);
    if(sql.includes("FROM public.tasks t WHERE scenario_id="))return result([row]);
    if(sql.includes("SELECT id,revision FROM public.protocol_entries"))return result([{id:protocolId,revision:0}]);
    // No action actually changed; reaching the UPDATE is sufficient to detect
    // forbidden protocol access and to prove the active path is still enabled.
    if(sql.includes("UPDATE public.protocol_actions"))return result([]);
    if(/^(?:SELECT pg_advisory|INSERT INTO public\.tasks|INSERT INTO public\.task_|DELETE FROM public\.task_|UPDATE public\.tasks)/.test(sql.trim()))return result([]);
    throw new Error("Unbekannte SQL-Abfrage: "+sql);
  }};
  const withBoard=(_scope,fn)=>fn({client,scenario:{status}});
  return {queries,tasks:createOperationalTasks({scenarios:{withBoard,withOperational:withBoard},transaction:fn=>fn(client)})};
}

for(const status of ["ended","active","planned"]){
  test("Aufgabenabschluss "+status+": Geschäftsbuch nur im offenen Arbeitsbereich ändern",async()=>{
    for(const mode of ["create","revise","reorder"]){
      const {queries,tasks}=fixture(status);
      const args={scope,taskId,roleId:"S3",actor,input,expectedRevision:0,toStatus:"Erledigt"};
      await tasks[mode](args);
      assert.ok(queries.some(sql=>/INSERT INTO public\.task_history/.test(sql)),mode+" schreibt Aufgabenhistorie");
      const protocolAccess=queries.some(sql=>/public\.protocol_(?:entries|actions|history)/.test(sql));
      assert.equal(protocolAccess,status!=="ended",mode+" Geschäftsbucheinwirkung");
    }
  });
}
