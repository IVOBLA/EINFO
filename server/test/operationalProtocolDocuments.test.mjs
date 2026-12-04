import test from "node:test";
import assert from "node:assert/strict";
import {createOperationalProtocolDocuments} from "../services/operationalProtocolDocuments.mjs";
const scope={id:"scope",generation:null},state={scenario_id:scope.id,generation:null};
const actor={id:1,label:"MS"},entry={id:"id",nr:7,revision:2,DuMeBest:true,uebermittlungsart:{ein:true},information:"Wasser",datum:"2026-12-04",zeit:"11:00",
  history:[{action:"create",ts:Date.parse("2026-12-04T10:00:00Z"),by:"MS"}]};
function fixture({item=entry,render}={}){
  const commands=[];
  const domain={snapshot:async fn=>fn(state,{protocolEntry:async()=>structuredClone(item),protocol:{printHistory:async()=>[{success:true,file_name:"test.pdf"},{success:false,file_name:"failed.pdf"}]},protocolEntries:async()=>[structuredClone(item)],lifecycleJournal:async()=>[{id:"start",scenario_id:scope.id,recorded_at:"2026-12-04T09:00:00Z",action:"start",actor_label:"CI",snapshot:{initial_situation:"Lage",actorRoles:["S3"]}}]}),
    atomic:async(options,fn)=>{assert.deepEqual(options,{scope});return fn({protocol:{recordPrint:async cmd=>commands.push(cmd)}});}};
  return {commands,service:createOperationalProtocolDocuments({domain,renderBundlePdf:render??(async()=>({fileName:"test.pdf",pageCount:1}))})};
}
test("print uses the stored revision and records the exact render, ignoring browser data",async()=>{
  const {service,commands}=fixture({render:async(item,recipients,nr,options)=>{
    assert.equal(item.information,"Wasser");assert.equal(item.revision,2);assert.deepEqual(recipients,[""]);assert.equal(nr,7);
    assert.equal(options.singleCopy,true);return {fileName:"test.pdf",pageCount:1};
  }});
  const result=await service.print({scope,nr:7,actor,mode:"single",data:{information:"Faked"}});
  assert.equal(result.file,"test.pdf");assert.equal(commands[0].revision,2);assert.equal(commands[0].fileName,"test.pdf");
});
test("PDF guard rejects unfinished message and records render failures separately",async()=>{
  const unfinalized=fixture({item:{...entry,DuMeBest:false}});
  await assert.rejects(unfinalized.service.print({scope,nr:7,actor,recipients:["S3"]}),{status:409,message:"NOT_FINALIZED"});
  assert.equal(unfinalized.commands.length,0);
  const failed=fixture({render:async()=>{throw Error("Renderer failed");}});
  await assert.rejects(failed.service.print({scope,nr:7,actor,recipients:["S3"]}),/Renderer failed/);
  assert.equal(failed.commands[0].success,false);assert.equal(failed.commands[0].pageCount,0);
});
test("journal export uses the same scoped SQL projection for both CSVs",async()=>{
  const {service}=fixture();
  const result=await service.journals({scope});
  assert.match(result.geschaeftsbuch,/GZ;DATUM;UHRZEIT/);
  assert.match(result.meldungsverlauf,/ZEITPUNKT;AKTION;PROTOKOLL-NR/);
  assert.match(result.meldungsverlauf,/;create;7;/);
  assert.match(result.meldungsverlauf,/;create;0;/);
  assert.doesNotMatch(result.geschaeftsbuch,/Stab hochgefahren|;Lage;/);
});

test("print and PDF downloads require the matching revision, scope and successful stored receipt",async()=>{
  const {service,commands}=fixture();
  await assert.rejects(service.print({scope,nr:7,expectedRevision:1,actor,mode:"single"}),{status:409});
  assert.equal(commands.length,0);
  const result=await service.print({scope,nr:7,expectedRevision:2,actor,mode:"single"});
  assert.deepEqual(JSON.parse(new URL(result.fileUrl,"http://localhost").searchParams.get("coreScope")),scope);
  assert.equal(await service.verifyFile({scope,nr:7,fileName:"test.pdf"}),"test.pdf");
  await assert.rejects(service.verifyFile({scope:{id:"other",generation:null},nr:7,fileName:"test.pdf"}),{status:409});
  await assert.rejects(service.verifyFile({scope,nr:7,fileName:"failed.pdf"}),{status:404});
  await assert.rejects(service.verifyFile({scope,nr:7,fileName:"../test.pdf"}),{status:400});
});
