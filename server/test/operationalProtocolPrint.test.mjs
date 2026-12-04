import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createOperationalProtocol} from "../services/operationalProtocol.mjs";
const scope={id:"workspace",generation:null};
const command={scope,id:randomUUID(),revision:0,attemptId:randomUUID(),actor:{id:"1",label:"Admin"},success:true,pageCount:3,recipients:["S3","Archiv"],fileName:"meldung.pdf"};
function fixture(){
  let saved;
  const client={async query(sql,args){
    if(sql.includes("SELECT 1 FROM public.protocol_entries")||sql.includes("SELECT 1 FROM public.protocol_history"))return {rowCount:1};
    if(sql.includes("INSERT INTO public.protocol_print_history")){
      if(saved)return {rows:[]};
      const [id,entry_id,printed_revision,actor_id,printer,success,page_count,print_mode,recipients,actor_label,file_name]=args;
      saved={id,entry_id,printed_revision,actor_id,printer,success,page_count,print_mode,recipients,actor_label,file_name};
      return {rows:[saved]};
    }
    if(sql.includes("FROM public.protocol_print_history WHERE id=$1"))return {rows:[saved]};
    throw Error("Unexpected query "+sql);
  }};
  return createOperationalProtocol({scenarios:{withOperational:async(actual,fn)=>{assert.deepEqual(actual,scope);return fn({client});}},transaction:fn=>fn(client)});
}
test("print receipt retains the rendered revision, pages, mode and recipients and rejects changed retries",async()=>{
  const service=fixture();
  const row=await service.recordPrint(command);
  assert.equal(row.page_count,3);
  assert.equal(row.print_mode,"bundle");
  assert.equal(row.file_name,"meldung.pdf");
  assert.deepEqual(row.recipients,["S3","Archiv"]);
  assert.deepEqual(await service.recordPrint(command),row);
  for(const patch of [{pageCount:4},{mode:"single"},{recipients:["S4"]},{fileName:"other.pdf"}])
    await assert.rejects(service.recordPrint({...command,...patch}),{status:409});
});
test("invalid or unknown print page totals cannot be stored",async()=>{
  const service=fixture();
  for(const patch of [{pageCount:undefined},{pageCount:0},{pageCount:1.5},{pageCount:2147483648},{success:false},{mode:"other"},{recipients:{}},{fileName:"../bad.pdf"},{fileName:"bad"+String.fromCharCode(92)+"file.pdf"}])
    await assert.rejects(service.recordPrint({...command,...patch}),{status:400});
});
