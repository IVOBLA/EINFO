// Only called by the disposable PostgreSQL integration test. No connection
// discovery, no installation and no execution grant in this fixture.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {exerciseEvidence} from "../../targetEvidence.mjs";
import {exportJson} from "../../export.mjs";
import {createExerciseRuntime} from "../../exerciseRuntime.mjs";
import {createRestoreGate} from "../../../../server/utils/restoreGate.mjs";
import {createOperationalScenarios} from "../../../../server/services/operationalScenarios.mjs";
import {defaultChatbotBehavior} from "../../../../server/utils/chatbotBehaviorConfig.mjs";
import {FICTIONAL_BASE} from "../../fictionalBase.mjs";
import {knowledgeIndex,ollamaDouble,model as doubleModel} from "./knowledgeFixture.mjs";

export async function checkExercise({core,registry,repository,markers,dataDir}){
  const gate=createRestoreGate();
  const idle={running:false,starting:false,stopping:false,onceRunning:false};
  const name="ci:exercise",digest="b".repeat(64);
  const templates=JSON.parse(await readFile(new URL("../../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const state=async()=> (await core.query(`SELECT next_gz,next_incident,
    (SELECT count(*) FROM public.incidents) AS incidents,
    (SELECT count(*) FROM public.protocol_entries) AS messages
    FROM public.scenario_sequences WHERE scenario_id='ci_exercise'`)).rows;
  let runtime,runId,textTask,loaded=false,count=0,unloads=0,courseStep=0,failure;
  const openCounts=[];
  const control=async (action,body)=>{
    const req={sessionId:"ci",user:{id:5},body:body??(action==="prepare"?(textTask?{mode:"quick",tasks:[textTask]}:{mode:"long",tasks:["operations"]}):{})};
    const res={set(){},status(code){this.code=code;return this;},json(data){
      assert.equal(this.code,action==="start"?202:200,data.error);return data;
    }};
    if(action==="status"||action==="pause"){
      req.method=action==="status"?"GET":"POST";
      req.path="/api/admin/ki-benchmark/"+(action==="status"?"execution":"runs/"+runId+"/pause");
      return runtime.dispatchControl(req,res);
    }
    return runtime.handle(req,res,action,runId);
  };
  const server=createServer(async(req,res)=>{
    try{
      const chunks=[];
      for await(const part of req)chunks.push(part);
      const body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null;
      const send=data=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(data));};
      if(req.url==="/api/version")return send({version:"ci-exercise"});
      if(req.url==="/api/tags")return send({models:[{name,digest}]});
      if(req.url==="/api/show")return send({capabilities:["completion"]});
      if(req.url==="/api/ps")return send({models:loaded?[{name,digest,size:200,size_vram:100,context_length:4096}]:[]});
      assert.equal(req.url,"/api/chat");
      assert.equal(gate.active,true);
      // 3.3: actual workspace data never reaches a model request.
      assert.doesNotMatch(JSON.stringify(body),/ECHTDATEN/);
      assert.equal(body.model,name);
      if(body.keep_alive===0){unloads++;loaded=false;return send({done:true});}
      if(textTask==="experimental"){
        loaded=true;
        const content=JSON.stringify({operations:{protokoll:{create:[{information:"Brücke Nord",infoTyp:"Info",anvon:"POL",richtung:"ein"}]}}});
        return send({message:{content},done:true,eval_count:10});
      }
      if(textTask==="pack-course"){
        loaded=true;courseStep++;
        const text=body.messages.at(-1).content;
        const open=[...text.matchAll(/bezugNr \(Pflicht für Rueckmeldung\): (\d+)[\s\S]*?Antwort VON: (\w+) AN: (\w+)/g)];
        openCounts.push(open.length);
        assert.ok(open.length>=1);assert.match(text,/WORLD_NOW/);
        const free=n=>Array.from({length:n},(_,i)=>({information:"Zusatzmeldung "+i,infoTyp:"Info",anvon:"POL",richtung:"ein"}));
        const answers=open.map(([,nr,from,to])=>({information:"Antwort zu "+nr,infoTyp:"Rueckmeldung",anvon:from,richtung:"ein",ergehtAn:[to],bezugNr:Number(nr)}));
        // Step 5 exceeds the frame of free messages and must be rejected whole.
        const content=JSON.stringify({operations:{protokoll:{create:[...answers,...free(courseStep===5?2:courseStep===7?1:0)]}}});
        return send({message:{content},done:true,eval_count:10});
      }
      if(textTask==="start"){
        loaded=true;
        const content=JSON.stringify({operations:{board:{createIncidentSites:[{content:"Fiktive Initialeinsatzstelle",status:"open",ort:"Fiktiv",typ:"T1"}]},protokoll:{create:[]}}});
        return send({message:{content},done:true,eval_count:10});
      }
      if(textTask==="operations"){
        loaded=true;
        // A reply to the seeded open query no. 17 only exists in the fictional base.
        const bezug=body.messages.some(m=>m.role==="user"&&m.content.includes("Rückfrage Nr. 17"));
        const content=JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[
          bezug?{information:"Lage bestätigt",infoTyp:"Rueckmeldung",anvon:"POL",richtung:"ein",bezugNr:17}:
            {information:"Keine Änderung",infoTyp:"Info",anvon:"POL",richtung:"ein"}]}}});
        return send({message:{content},done:true,eval_count:10});
      }
      if(textTask){
        loaded=true;
        return send({message:{content:"Synthetische Antwort"},done:true,eval_count:10});
      }
      count++;loaded=true;
      if(count===25){
        const marker=await markers.read();
        assert.equal(marker.id,runId);
        await markers.checkPeers(marker.leaseId);
        assert.equal((await control("status")).active.runId,runId);
        await assert.rejects(registry.configTransaction(c=>c.query("DELETE FROM public.user_sessions WHERE false")),{code:"55P03"});
        await assert.rejects(registry.geoTransaction(c=>c.query("UPDATE einfo_local.web_places SET name=name WHERE false")),{code:"55P03"});
        assert.equal((await control("pause")).phase,"pausing");
      }
      if(count>1)assert.ok(body.messages.some(m=>m.role==="user"&&m.content.includes("Probe Nord")));
      const raw=JSON.stringify({operations:{
        board:{createIncidentSites:count===1?[{content:"Probe Nord",status:"open",ort:"Test",typ:"T1"}]:[],updateIncidentSites:[]},
        protokoll:{create:count===1||count===100?[{information:"Probe Nord "+count,infoTyp:"Info",anvon:"POL",richtung:"ein"}]:[]}
      }});
      res.setHeader("Content-Type","application/x-ndjson");
      res.write(JSON.stringify({message:{content:raw.slice(0,4)},done:false})+"\n");
      res.end(JSON.stringify({message:{content:raw.slice(4)},done:true,eval_count:10})+"\n");
    }catch(error){failure??=error;res.statusCode=500;res.end();}
  });
  const create=({baseUrl="http://127.0.0.1:"+server.address().port,model=name}={})=>createExerciseRuntime({
    repository,gate,markers,dataDir,readSession:async token=>token==="ci"?{user:{id:5}}:null,
    readUser:async actor=>actor==="5"?{id:5}:null,hasAdmin:user=>user.id===5,isUnlocked:()=>true,
    readWorkspace:createOperationalScenarios({transaction:registry.coreTransaction}).read,
    processes:()=>({children:idle,fetcher:idle,worker:idle,chatbot:idle}),scanStats:()=>({running:0,waiting:0}),
    backupIdle:()=>true,externalWritersStopped:()=>true,rollbackTransaction:registry.coreRollbackTransaction,
    getOnlineRoles:async()=>["S4"],loadConfiguration:async()=>({tasks:Object.fromEntries(["start","operations","chat","summarization","situation-question"].map(task=>[task,{model,server:"local",timeout:60000}]))}),
    loadSummaryOverrides:async()=>({model:name,maxTokens:312,temperature:0,timeout:10000}),
    localBaseUrl:baseUrl,loadTemplates:async()=>templates,
    readBehavior:async()=>({rows:[{settings:defaultChatbotBehavior}]})
  });
  assert.equal((await core.query("SELECT scenario_id FROM public.scenario_state WHERE singleton")).rows[0].scenario_id,null);
  await core.query(`BEGIN;
    INSERT INTO public.scenarios(id,title,stab,exercise,status) VALUES('ci_exercise','Test','Test',false,'planned');
    INSERT INTO public.scenario_sequences(scenario_id) VALUES('ci_exercise');
    UPDATE public.scenario_state SET scenario_id='ci_exercise' WHERE singleton;
    INSERT INTO public.incidents(id,scenario_id,human_id,title,column_id,sort_order)
      VALUES('11111111-2222-4333-8444-555555555555','ci_exercise',1,'ECHTDATEN Einsatz','neu',0);
    INSERT INTO public.tasks(id,scenario_id,role_id,role_label,title,status,responsible_id)
      VALUES('11111111-2222-4333-8444-666666666666','ci_exercise','S4','S4','ECHTDATEN Aufgabe','Neu','S4');
    COMMIT`);
  let experimentalBase;
  try{
    await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
    const before=await state();
    for(textTask of ["chat","summarization","rag"]){
      runtime=create();
      const inventory=await control("models",{task:textTask,serverId:"local"});
      assert.equal(inventory.models.length,1);
      assert.equal(inventory.models[0].digest,digest);
      assert.equal(inventory.baseline.name,name);
      assert.equal(inventory.baseline.timeoutMs,textTask==="summarization"?10000:60000);
      assert.equal(loaded,false);
      ({runId}=await control("prepare"));
      const queued=(await repository.listRuns()).find(r=>r.id===runId);
      assert.equal(queued.textRun,textTask+"/quick");
      assert.equal(queued.exercise,false);
      await control("start");
      const result=await runtime.settle();
      if(failure)throw failure;
      assert.equal(result.phase,"completed",result.error??"");
      const saved=await repository.comparisonRows(runId);
      assert.equal(saved.length,10);
      assert.ok(saved.every(row=>row.result.task===textTask&&row.result.evaluation.manualReviewRequired===true));
      const detail=await repository.reviewDetail(runId,0);
      assert.equal(detail.answer,"Synthetische Antwort");
      assert.equal(detail.revision,null);
      const review={id:runId,index:0,actor:"ci-review",score:1,revision:0,factsValid:true,contextValid:false,note:"CI-intern"};
      assert.deepEqual(await repository.recordReview(review),{revision:1});
      await assert.rejects(repository.recordReview(review),{status:409});
      assert.equal((await repository.comparisonRows(runId))[0].result.evaluation.qualityPassed,false);
      const retry=await control("prepare",{retryOf:runId});
      assert.equal(retry.total,1);
      const original=runId;
      runId=retry.runId;
      await control("start");
      const repeated=await runtime.settle();
      assert.equal(repeated.phase,"completed",repeated.error??"");
      const repeatedRows=await repository.comparisonRows(runId);
      assert.equal(repeatedRows.length,1);
      assert.equal(repeatedRows[0].result.retryOf,original);
      assert.equal(repeatedRows[0].result.originalIndex,0);
      assert.equal((await repository.listRuns()).find(r=>r.id===runId).retryOf,original);
      runId=original;
      await repository.recordReview({...review,revision:1,contextValid:true});
      const latest=await repository.reviewDetail(runId,0);
      assert.equal(latest.revision,2);
      assert.equal(latest.actor,review.actor);
      const reviewed=await repository.comparisonRows(runId);
      assert.equal(reviewed[0].result.evaluation.qualityPassed,true);
      assert.equal(reviewed[1].result.evaluation.qualityPassed,null);
      assert.doesNotMatch(JSON.stringify(reviewed),/CI-intern|ci-review|Synthetische Antwort/);
      assert.equal((await repository.checkpointAt(runId,0)).evaluation.qualityPassed,null);
      const packet=await repository.exportReviews(runId);
      const body={runId,packageSha256:packet.packageSha256,cases:packet.cases.map(({index,answerSha256})=>({
        index,answerSha256,factsValid:true,contextValid:true,score:3,note:"CI-Bewertung"}))};
      const submit=()=>repository.importReviews({actor:"ci-admin",id:runId,body});
      body.cases.at(-1).answerSha256="abweichend";
      await assert.rejects(submit(),{status:409});
      assert.equal((await repository.reviewDetail(runId,0)).revision,2);
      body.cases.at(-1).answerSha256=packet.cases.at(-1).answerSha256;
      for(const revision of [3,4]){
        assert.equal((await submit()).imported,packet.cases.length);
        const imported=await repository.reviewDetail(runId,0);
        assert.equal(imported.revision,revision);
        assert.equal(imported.actor,"ci-admin");
        assert.equal(imported.reviewerKind,"ki");
        assert.equal(imported.score,3);
      }
      await assert.rejects(registry.coreTransaction(c=>c.query("DELETE FROM public.ki_benchmark_reviews WHERE false")),{code:"42501"});
      assert.equal(await markers.read(),null);
      await markers.checkPeers(null);
      assert.deepEqual(await state(),before);
    }
    textTask="experimental";
    runtime=create();
    ({runId}=await control("prepare",{mode:"experimental",tasks:["operations"]}));
    assert.equal((await repository.listRuns()).find(r=>r.id===runId).textRun,"operations/experimental");
    await control("start");
    const pack=await runtime.settle();
    if(failure)throw failure;
    assert.equal(pack.phase,"completed",pack.error??"");
    const results=await repository.comparisonRows(runId);
    assert.equal(results.length,21);
    assert.ok(results.every(({result:r})=>r.simulationPhase==="experimental"&&r.evaluation.applicationVerified&&r.evaluation.rollbackVerified));
    // Review package only with the Core proof of the fictional base.
    const packPacket=await repository.exportReviews(runId);
    assert.equal(packPacket.base.version,FICTIONAL_BASE.version);
    assert.equal(packPacket.cases.length,21);
    assert.ok(results.every(({result:r})=>r.baseVersion===FICTIONAL_BASE.version&&r.baseDigest===packPacket.base.digest));
    experimentalBase=packPacket.base;
    // Folge-PR 3.5: one continuous course with world updates between the steps.
    textTask="pack-course";
    runtime=create();
    ({runId}=await control("prepare",{mode:"pack-course",tasks:["operations"]}));
    assert.equal((await repository.listRuns()).find(r=>r.id===runId).textRun,"operations/pack-course");
    await control("start");
    const verlauf=await runtime.settle();
    if(failure)throw failure;
    assert.equal(verlauf.phase,"completed",verlauf.error??"");
    const takte=await repository.comparisonRows(runId);
    assert.equal(takte.length,36);
    assert.equal(takte.filter(({result:r})=>r.evaluation.applicationVerified&&r.evaluation.rollbackVerified).length,35);
    assert.equal(takte[4].result.evaluation.applicationRejected,true);
    // The question of the rejected step stays open for exactly one more step.
    assert.deepEqual(openCounts,Array.from({length:36},(_,i)=>i===5?2:1));
    const verlaufPacket=await repository.exportReviews(runId);
    assert.deepEqual(verlaufPacket.base,experimentalBase);
    assert.equal(verlaufPacket.cases[4].appliedOperations,null);
    assert.equal(verlaufPacket.cases[5].appliedOperations.protokoll.create.length,2);
    assert.equal(verlaufPacket.cases[6].appliedOperations.protokoll.create.length,2);
    assert.ok(verlaufPacket.cases.every(c=>c.modelContextSha256));
    const final=(await repository.checkpointAt(runId,35)).sequenceCheckpoint.context;
    assert.equal(final.history.length,71);
    assert.equal(await markers.read(),null);
    assert.deepEqual(await state(),before);
    // 3.5: single standard start/step cases in the seeded fictional base.
    for(textTask of ["start","operations"]){
      runtime=create();
      ({runId}=await control("prepare"));
      assert.equal((await repository.listRuns()).find(r=>r.id===runId).textRun,textTask+"/quick");
      await control("start");
      const standard=await runtime.settle();
      if(failure)throw failure;
      assert.equal(standard.phase,"completed",standard.error??"");
      const saved=await repository.comparisonRows(runId);
      assert.equal(saved.length,10);
      assert.ok(saved.every(({result:r})=>r.baseVersion===FICTIONAL_BASE.version&&/^[a-f0-9]{64}$/.test(r.baseDigest)&&
        r.evaluation.rollbackVerified===true));
      const answered=saved.filter(({result:r})=>r.evaluation.applicationVerified===true);
      assert.equal(answered.length,10,JSON.stringify(saved.map(({result:r})=>[r.caseId,r.evaluation.applicationError])));
      const standardPacket=await repository.exportReviews(runId);
      assert.equal(standardPacket.cases.length,10);
      assert.ok(standardPacket.cases.every(c=>c.base.version===FICTIONAL_BASE.version));
      assert.deepEqual(await state(),before);
      assert.equal(await markers.read(),null);
    }
    // Stabschat with a fictional knowledge index and embedding endpoint:
    // fingerprint in the plan, evidence only in result row and Prüfpaket.
    {
      const index=await knowledgeIndex(),double=await ollamaDouble();
      try{
        runtime=create({baseUrl:double.baseUrl,model:doubleModel.name});
        ({runId}=await control("prepare",{mode:"knowledge-quick",tasks:["chat"]}));
        const queued=(await repository.listRuns()).find(r=>r.id===runId);
        assert.equal(queued.textRun,"chat/knowledge-quick");assert.equal(queued.knowledge,true);
        await control("start");
        const done=await runtime.settle();
        assert.equal(done.phase,"completed",done.error??"");
        const saved=await repository.comparisonRows(runId);
        assert.equal(saved.length,10);
        assert.doesNotMatch(JSON.stringify(saved),/FIKTIV-/);
        assert.ok(saved.every(({result:r})=>/^[a-f0-9]{64}$/.test(r.knowledgeDigest)));
        const packet=await repository.exportReviews(runId);
        assert.equal(packet.confidential,true);
        assert.match(JSON.stringify(packet),/FIKTIV-A/);
        assert.doesNotMatch(JSON.stringify(packet)+JSON.stringify(double.requests),/ECHTDATEN/);
        assert.equal(double.resident.size,0);
      }finally{await index.restore();await double.close();}
    }
    // Lagefragen with the exercise data: planned, startable in the run list, completed.
    {
      textTask="situation-question";runtime=create();
      ({runId}=await control("prepare",{mode:"operational-quick",tasks:["situation-question"]}));
      assert.equal((await repository.listRuns()).find(r=>r.id===runId).textRun,"situation-question/operational-quick");
      await control("start");
      const done=await runtime.settle();
      if(failure)throw failure;
      assert.equal(done.phase,"completed",done.error??"");
    }
    assert.deepEqual(await state(),before);
    assert.equal(await markers.read(),null);
    textTask=null;
    assert.equal(unloads,11);
    runtime=create();
    ({runId}=await control("prepare"));
    const resumable=async()=> (await repository.listRuns()).find(row=>row.id===runId)?.exercise;
    assert.equal(await resumable(),true);
    for(const phase of ["paused","completed"]){
      runtime=create();
      const finish=gate.begin();
      try{await control("start");}finally{finish();}
      const result=await runtime.settle();
      if(failure)throw failure;
      assert.equal(result.phase,phase,result.error??"");
      assert.equal(await resumable(),phase==="paused");
      assert.equal(count,phase==="paused"?25:100);
      assert.equal(await markers.read(),null);
      await markers.checkPeers(null);
      assert.equal(gate.active,false);
      assert.deepEqual(await state(),before);
    }
    assert.equal(unloads,13);
    const rows=await repository.comparisonRows(runId);
    assert.equal(rows.length,100);
    const exercisePacket=await repository.exportReviews(runId);
    assert.deepEqual(exercisePacket.base,experimentalBase);
    assert.equal(exercisePacket.cases.length,100);
    assert.ok(exercisePacket.cases.every(c=>c.appliedOperations?.board&&c.appliedOperations.protokoll&&
      /^[a-f0-9]{64}$/.test(c.modelContextSha256)));
    assert.doesNotMatch(JSON.stringify(exercisePacket),/ECHTDATEN/);
    const summary=await repository.runSummary(runId);
    const report=exerciseEvidence(JSON.parse(exportJson(rows.map(row=>row.result),
      {runId,catalogVersion:summary.catalog_version,status:summary.status,total:summary.total,nextIndex:summary.nextIndex})));
    assert.deepEqual(report.groups[0].failed,[]);
    assert.equal(report.modelApproval,false);
    assert.ok(rows.every(({result:r})=>r.evaluation.rollbackVerified&&Number.isFinite(r.ttftMs)&&
      !Object.hasOwn(r,"raw")&&!Object.hasOwn(r,"sequenceCheckpoint")));
    await core.query(`BEGIN;
      DELETE FROM public.tasks WHERE scenario_id='ci_exercise';
      DELETE FROM public.incidents WHERE scenario_id='ci_exercise';
      UPDATE public.scenario_state SET scenario_id=NULL WHERE singleton AND scenario_id='ci_exercise';
      DELETE FROM public.scenario_sequences WHERE scenario_id='ci_exercise';
      DELETE FROM public.scenarios WHERE id='ci_exercise';
      COMMIT`);
  }finally{
    server.closeAllConnections();
    if(server.listening)await new Promise(resolve=>server.close(resolve));
  }
}
