import test from "node:test";
import assert from "node:assert/strict";
import {createBenchmarkAdminRoutes} from "../adminRoutes.mjs";

function setup({unlocked=true,installed=true,repositoryOverrides={}}={}){
  const handlers=new Map(),calls=[];
  const router=Object.fromEntries(["get","post","put","patch","delete"].map(method=>[method,(path,fn)=>handlers.set(method+":"+path,fn)]));
  const repository={
    isInstalled:async()=>installed,
    settings:async()=>{calls.push("settings");return installed?{enabled:false}:null;},
    listCustomCases:async()=>[],
    insertCustomCase:async record=>calls.push(record),
    replaceCustomCase:async record=>calls.push(record),
    setCustomCaseEnabled:async record=>calls.push(record),
    listRuns:async()=>[{id:"fixture",status:"paused"}],
    runSummary:async()=>({status:"completed",nextIndex:1,total:1,catalog_version:"fixture"}),
    results:async()=>assert.fail("Rohdaten für Export geladen"),
    comparisonRows:async()=>[{case_index:0,result:{caseId:"test",raw:"SENSITIVE RAW",modelName:"=formula",evaluation:{qualityPassed:false}}}],
    ...repositoryOverrides
  };
  createBenchmarkAdminRoutes({router,repository,hasAdmin:user=>user.role==="Admin",isUnlocked:()=>unlocked});
  async function invoke(method,path,{user={id:17,role:"Admin"},body,params={}}={}){
    const headers={},out={status:200,headers};
    const res={set(k,v){headers[k]=v;return this;},status(n){out.status=n;return this;},json(v){out.data=v;return this;},type(v){out.type=v;return this;},send(v){out.data=v;return this;}};
    await handlers.get(method+":"+path)({user,body,params},res,error=>{out.error=error;out.status=error.status;});
    return out;
  }
  return {invoke,calls,handlers};
}
const fixture={task:"chat",prompt:"Test",criterion:"Antwort",expectedFacts:[]};
const id="00000000-0000-4000-8000-000000000001";
test("anonymous/non-admin requests cannot query or mutate benchmark data",async()=>{
  const {invoke,calls}=setup();
  assert.equal((await invoke("get","/",{user:null})).status,401);
  assert.equal((await invoke("post","/cases",{user:{id:5,role:"S1"},body:fixture})).status,403);
  assert.deepEqual(calls,[]);
});
test("master lock prevents writes; optional absence is reported without exposing secrets",async()=>{
  const locked=setup({unlocked:false});
  assert.equal((await locked.invoke("post","/cases",{body:fixture})).status,423);
  assert.deepEqual(locked.calls,[]);
  const missing=setup({installed:false});
  assert.equal((await missing.invoke("get","/")).status,503);
  const undefinedTable=setup({repositoryOverrides:{settings:async()=>{throw Object.assign(Error("sensitive"),{code:"42P01"});}}});
  const out=await undefinedTable.invoke("get","/");
  assert.equal(out.status,503);assert.doesNotMatch(out.error.message,/sensitive/);
});
test("catalog and status are available without enabling runtime execution",async()=>{
  const {invoke,handlers}=setup();
  const status=await invoke("get","/");
  assert.equal(status.data.executionAvailable,false);assert.equal(status.data.enabled,false);
  assert.equal(status.headers["Cache-Control"],"no-store");
  const catalog=await invoke("get","/catalog");
  assert.equal(catalog.data.standard.length,420);
  assert.equal(catalog.data.coverage.find(item=>item.task==="scan").provided,0);
  assert.equal(handlers.has("post:/runs/:id/start"),false);
});
test("custom case revision and author come from the server session",async()=>{
  const {invoke,calls}=setup();
  const created=await invoke("post","/cases",{body:{...fixture,createdBy:"spoof",actor:"spoof"}});
  assert.equal(created.status,201);
  assert.equal(calls[1].definition.createdBy,"17");
  const edited=await invoke("put","/cases/:id",{params:{id},body:{expectedVersion:"old",definition:fixture}});
  assert.equal(edited.status,201);
  assert.equal(calls[3].id,id);
  assert.equal(calls[3].definition.previousId,id);
  const toggled=await invoke("patch","/cases/:id/enabled",{params:{id},body:{expectedVersion:"old",enabled:false}});
  assert.equal(toggled.status,200);assert.equal(calls[5].enabled,false);
});
test("run exports omit raw output and neutralize spreadsheet formulas",async()=>{
  const plan=[{index:0,repetition:0,textMode:"quick",fixture:{id:"c",task:"analysis",version:"v",prompt:"SENSITIVE RAW"},model:{name:"m",serverId:"local",digest:"d",profile:{id:"p",baselineId:"p"}}}];
  const {invoke}=setup({repositoryOverrides:{load:async()=>({id,plan,status:"failed",failureCode:"TIMEOUT",nextIndex:0})}});
  const json=await invoke("get","/runs/:id/export/:format",{params:{id,format:"json"}});
  assert.equal(json.status,200);assert.doesNotMatch(json.data,/SENSITIVE RAW/);
  assert.equal(JSON.parse(json.data).results[0].qualityPassed,false);
  const {run}=JSON.parse(json.data);
  assert.deepEqual([run.runId,run.test.title,run.failure.code,run.settingsComplete],[id,"Lageanalyse · Kurztest","TIMEOUT",false]);
  const csv=await invoke("get","/runs/:id/export/:format",{params:{id,format:"csv"}});
  assert.match(csv.data,/'=formula/);assert.doesNotMatch(csv.data,/SENSITIVE RAW/);
  assert.equal((await invoke("get","/runs/:id/export/:format",{params:{id,format:"html"}})).status,400);
  const running=setup({repositoryOverrides:{runSummary:async()=>({status:"running",nextIndex:1})}});
  assert.equal((await running.invoke("get","/runs/:id/export/:format",{params:{id,format:"csv"}})).status,409);
});

test("PDF export is admin-only, bounded, and unavailable while running",async()=>{
  const {invoke}=setup({unlocked:false});
  const params={id,format:"pdf"};
  assert.equal((await invoke("get","/runs/:id/export/:format",{params,user:null})).status,401);
  assert.equal((await invoke("get","/runs/:id/export/:format",{params,user:{id:5,role:"S1"}})).status,403);
  const pdf=await invoke("get","/runs/:id/export/:format",{params});
  assert.equal(pdf.status,200);assert.equal(pdf.type,"application/pdf");
  assert.equal(pdf.headers["Cache-Control"],"no-store");
  assert.match(pdf.headers["Content-Disposition"],/\.pdf$/);assert.equal(pdf.data.subarray(0,5).toString(),"%PDF-");
  const running=setup({repositoryOverrides:{runSummary:async()=>({status:"running",nextIndex:1})}});
  assert.equal((await running.invoke("get","/runs/:id/export/:format",{params})).status,409);
  const oversize=setup({repositoryOverrides:{runSummary:async()=>({status:"completed",nextIndex:251,total:251}),
    comparisonRows:async()=>Array.from({length:251},(_,i)=>({case_index:i,result:{modelDigest:String(i)}}))}});
  const rejected=await oversize.invoke("get","/runs/:id/export/:format",{params});
  assert.equal(rejected.status,413);assert.equal(rejected.headers["Content-Disposition"],undefined);
});

function sampleComparison(){
  const plan=[0,1].map(index=>({index,repetition:0,fixture:{id:"c",task:"chat",version:"v1",mandatory:true,prompt:"SECRET"},
    model:{serverId:"local",name:"model"+index,digest:"hash"+index,baseline:index===0,ollamaVersion:"v2",profile:{id:"p",baselineId:"p",label:"baseline"}}}));
  const rows=plan.map(({model,index})=>({case_index:index,result:{caseId:"c",task:"chat",modelDigest:model.digest,modelName:model.name,
    profileId:"p",promptVersion:"prompt",catalogVersion:"v1",ollamaVersion:"v2",repetition:0,serverId:"local",durationMs:index?80:100,
    raw:"SECRET",sequenceCheckpoint:{context:"SECRET"},evaluation:{completed:true,qualityPassed:true,factMatches:[{fact:"SECRET"}]}}}));
  const run={plan,nextIndex:2,status:"completed"};
  const request=setup({unlocked:false,repositoryOverrides:{load:async()=>run,comparisonRows:async()=>rows}});
  return {run,rows,read:(options={})=>request.invoke("get","/runs/:id/comparison",{params:{id},...options})};
}
test("historical comparison is admin-only and exports aggregates without case text",async()=>{
  const {read}=sampleComparison();
  assert.equal((await read({user:null})).status,401);
  assert.equal((await read({user:{id:"s1",role:"S1"}})).status,403);
  assert.equal((await read({params:{id:"wrong"}})).status,400);
  const out=await read();
  assert.equal(out.status,200);assert.equal(out.headers["Cache-Control"],"no-store");
  assert.doesNotMatch(JSON.stringify(out.data),/SECRET/);
  const [basis,candidate]=out.data.groups;
  assert.equal(basis.reference,true);assert.equal(candidate.reference,false);
  assert.equal(candidate.deltaMs,-20);assert.equal(candidate.reviewEligible,true);
  assert.equal(candidate.automaticAdoption,false);assert.equal(candidate.quality.valid,1);
});
test("no release for missing review, incomplete plans, mandatory failure or inconsistent prompt",async()=>{
  const {read,rows,run}=sampleComparison();
  const candidate=async()=>(await read()).data.groups[1];
  rows[1].result.evaluation.qualityPassed=null;
  assert.equal((await candidate()).mandatoryOpen,1);assert.equal((await candidate()).reviewEligible,false);
  rows[1].result.evaluation.qualityPassed=false;
  assert.equal((await candidate()).mandatoryFailed,1);assert.equal((await candidate()).failures,1);
  rows[1].result.evaluation.qualityPassed=true;
  rows[1].result.promptVersion="different";
  assert.equal((await candidate()).comparable,false);assert.equal((await candidate()).deltaMs,null);
  rows[1].result.promptVersion="prompt";
  run.status="running";assert.equal((await read()).status,409);
  run.status="recovery";assert.equal((await read()).status,409);
  run.status="paused";rows.pop();run.nextIndex=1;
  assert.equal((await candidate()).mandatoryOpen,1);assert.equal((await candidate()).recorded,0);
  assert.equal((await candidate()).reviewEligible,false);
  run.status="completed";assert.equal((await read()).status,409);
});
test("wrong result identity and oversize histories cannot be compared",async()=>{
  const {read,rows,run}=sampleComparison();
  rows[1].result.modelDigest="wrong";assert.equal((await read()).status,409);
  run.plan=Array(10001).fill({});assert.equal((await read()).status,413);
});

test("Modulwechsel ist nur mit Admin-Sitzung und offenem Master-Key möglich",async()=>{
  const changes=[];
  let disabled=false;
  const repositoryOverrides={
    settings:async()=>({disabled,enabled:false}),
    setModuleDisabled:async args=>{changes.push(args);disabled=args.disabled;return {disabled};}
  };
  const {invoke}=setup({repositoryOverrides});
  const body={disabled:true};
  assert.equal((await invoke("put","/disabled",{body,user:null})).status,401);
  assert.equal((await invoke("put","/disabled",{body,user:{role:"S1",id:"u"}})).status,403);
  assert.equal((await setup({unlocked:false,repositoryOverrides}).invoke("put","/disabled",{body})).status,423);
  for(const invalid of [null,{}, {disabled:"false"},{disabled:true,actor:"foreign"},{disabled:true,enabled:true}])
    assert.equal((await invoke("put","/disabled",{body:invalid})).status,400);
  assert.deepEqual(changes,[]);
  assert.deepEqual((await invoke("put","/disabled",{body})).data,{disabled:true,executionAvailable:false});
  assert.deepEqual(changes,[{disabled:true,actor:"17"}]);
  assert.equal((await invoke("get","/")).data.disabled,true);
  for(const [method,path] of [["get","/catalog"],["get","/runs"],["post","/cases"],["put","/cases/:id"],
    ["patch","/cases/:id/enabled"],["get","/runs/:id/comparison"],["get","/runs/:id/export/:format"]]){
    assert.equal((await invoke(method,path)).status,409);
  }
  assert.deepEqual((await invoke("put","/disabled",{body:{disabled:false}})).data,{disabled:false,executionAvailable:false});
  assert.equal((await invoke("get","/catalog")).data.standard.length,420);
});

test("Modulerkennung lässt die reguläre Admin-Antwort bei Ausfällen weiterlaufen",async()=>{
  const {benchmarkDiscovery}=await import("../adminRoutes.mjs");
  for(const [settings,expected] of [[{configurable:true},"available"],[{disabled:true,configurable:true},"disabled"],
      [{configurable:false},"legacy"],[null,"unavailable"],[new Error("private"),"unavailable"]]){
    let count=0;
    const headers={};
    const discovery=benchmarkDiscovery({isInstalled:async()=>true,settings:async()=>{
      if(settings instanceof Error)throw settings;return settings;
    }});
    await discovery({},{set(key,value){headers[key]=value;}},()=>count++);
    assert.equal(count,1);
    assert.deepEqual(headers,{"Cache-Control":"no-store","X-ESAS-KI-Benchmark":expected});
  }
});

test("exports reject missing or reordered checkpoints before sending a file",async()=>{
  for(const rows of [[],[{case_index:1,result:{}}],[{case_index:0,result:{}},{case_index:1,result:{}}]]){
    const {invoke}=setup({repositoryOverrides:{comparisonRows:async()=>rows}});
    for(const format of ["json","csv","pdf"]){
      const response=await invoke("get","/runs/:id/export/:format",{params:{id,format}});
      assert.equal(response.status,409);
      assert.equal(response.headers["Content-Disposition"],undefined);
    }
  }
});

test("Fachprüfung schützt Rohantworten, prüft Eingaben und übernimmt den Prüfer nur aus der Sitzung",async()=>{
  const path="/runs/:id/reviews/:index",params={id,index:"0"},saved=[];
  const repositoryOverrides={
    reviewDetail:async()=>({fixture:{prompt:"Frage",criterion:"Beleg",context:{secret:true},image:"PRIVATE"},
      evaluation:{completed:true},answer:"Rohantwort",sequenceCheckpoint:"PRIVATE",revision:null}),
    recordReview:async input=>{saved.push(input);return {revision:1};}
  };
  const {invoke}=setup({repositoryOverrides});
  const body={revision:0,score:1,factsValid:true,contextValid:false,note:"  Beleg fehlt  "};
  for(const method of ["get","post"]){
    assert.equal((await invoke(method,path,{user:null,params,body})).status,401);
    assert.equal((await invoke(method,path,{user:{id:5,role:"S1"},params,body})).status,403);
    assert.equal((await setup({unlocked:false,repositoryOverrides}).invoke(method,path,{params,body})).status,423);
    for(const index of ["00","-1","1.5","10000"])assert.equal((await invoke(method,path,{params:{id,index},body})).status,400);
  }
  const detail=await invoke("get",path,{params});
  assert.equal(detail.headers["Cache-Control"],"no-store");
  assert.equal(detail.data.revision,0);assert.equal(detail.data.answer,"Rohantwort");
  assert.doesNotMatch(JSON.stringify(detail.data),/PRIVATE|secret/);
  for(const patch of [{score:-1},{score:4},{score:"2"},{actor:"fake"},{revision:"0"},{note:" "},{factsValid:"true"},{contextValid:null},{note:"x".repeat(1001)}])
    assert.equal((await invoke("post",path,{params,body:{...body,...patch}})).status,400);
  assert.equal((await invoke("post",path,{params,body})).status,201);
  assert.deepEqual(saved,[{...body,actor:"17",id,index:0,note:"Beleg fehlt"}]);
});
test("Prüfpaket und Import sind nur für entsperrte Administratoren verfügbar",async()=>{
  const path="/runs/:id/review-package",params={id},repositoryOverrides={
    exportReviews:async()=>({runId:id}),importReviews:async input=>({actor:input.actor})};
  const {invoke}=setup({repositoryOverrides});
  for(const method of ["get","post"]){
    assert.equal((await invoke(method,path,{user:null,params})).status,401);
    assert.equal((await invoke(method,path,{user:{id:5,role:"S1"},params})).status,403);
    assert.equal((await setup({unlocked:false,repositoryOverrides}).invoke(method,path,{params})).status,423);
  }
  assert.equal((await invoke("get",path,{params})).data.runId,id);
  assert.equal((await invoke("post",path,{params,body:{actor:"fake"}})).data.actor,"17");
});
