// Only called by the disposable PostgreSQL integration test. No connection
// discovery, no installation and no execution grant in this fixture.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {createExerciseRuntime} from "../../exerciseRuntime.mjs";
import {createRestoreGate} from "../../../../server/utils/restoreGate.mjs";
import {createOperationalScenarios} from "../../../../server/services/operationalScenarios.mjs";
import {defaultChatbotBehavior} from "../../../../server/utils/chatbotBehaviorConfig.mjs";
import {knowledgeIndex,ollamaDouble,model as doubleModel} from "./knowledgeFixture.mjs";

export async function checkExercise({core,registry,repository,markers}){
  const gate=createRestoreGate();
  const idle={running:false,starting:false,stopping:false,onceRunning:false};
  const name="ci:exercise",digest="b".repeat(64);
  const templates=JSON.parse(await readFile(new URL("../../../../server/db/seeds/prompt-templates.json",import.meta.url),"utf8"));
  const state=async()=> (await core.query(`SELECT next_gz,next_incident,
    (SELECT count(*) FROM public.incidents) AS incidents,
    (SELECT count(*) FROM public.protocol_entries) AS messages
    FROM public.scenario_sequences WHERE scenario_id='ci_exercise'`)).rows;
  let runtime,runId,textTask,loaded=false,count=0,unloads=0,failure;
  const control=async (action,body)=>{
    const req={sessionId:"ci",user:{id:5},body:body??(action==="prepare"?{mode:"quick",tasks:[textTask]}:{})};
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
      loaded=true;
      if(textTask==="analysis"&&++count===4){
        const marker=await markers.read();
        assert.equal(marker.id,runId);
        await markers.checkPeers(marker.leaseId);
        assert.equal((await control("status")).active.runId,runId);
        await assert.rejects(registry.configTransaction(c=>c.query("DELETE FROM public.user_sessions WHERE false")),{code:"55P03"});
        await assert.rejects(registry.geoTransaction(c=>c.query("UPDATE einfo_local.web_places SET name=name WHERE false")),{code:"55P03"});
        assert.equal((await control("pause")).phase,"pausing");
      }
      res.setHeader("Content-Type","application/x-ndjson");
      res.write(JSON.stringify({message:{content:"Synthe"},done:false})+"\n");
      res.end(JSON.stringify({message:{content:"tische Antwort"},done:true,eval_count:10})+"\n");
    }catch(error){failure??=error;res.statusCode=500;res.end();}
  });
  const create=({baseUrl="http://127.0.0.1:"+server.address().port,model=name}={})=>createExerciseRuntime({
    repository,gate,markers,readSession:async token=>token==="ci"?{user:{id:5}}:null,
    readUser:async actor=>actor==="5"?{id:5}:null,hasAdmin:user=>user.id===5,isUnlocked:()=>true,
    readWorkspace:createOperationalScenarios({transaction:registry.coreTransaction}).read,
    processes:()=>({children:idle,fetcher:idle,worker:idle,chatbot:idle}),scanStats:()=>({running:0,waiting:0}),
    backupIdle:()=>true,externalWritersStopped:()=>true,
    loadConfiguration:async()=>({tasks:Object.fromEntries(["chat","summarization","situation-question","analysis"].map(task=>[task,{model,server:"local",timeout:60000}]))}),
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
    // Pause while a case is running, then continue after a restart of the service.
    textTask="analysis";
    const vorher=unloads;
    runtime=create();
    ({runId}=await control("prepare"));
    const resumable=async()=>["queued","paused"].includes((await repository.listRuns()).find(row=>row.id===runId)?.status);
    assert.equal(await resumable(),true);
    for(const phase of ["paused","completed"]){
      runtime=create();
      const finish=gate.begin();
      try{await control("start");}finally{finish();}
      const result=await runtime.settle();
      if(failure)throw failure;
      assert.equal(result.phase,phase,result.error??"");
      assert.equal(await resumable(),phase==="paused");
      assert.equal(count,phase==="paused"?4:10);
      assert.equal(await markers.read(),null);
      await markers.checkPeers(null);
      assert.equal(gate.active,false);
      assert.deepEqual(await state(),before);
    }
    assert.equal(unloads-vorher,2);
    const rows=await repository.comparisonRows(runId);
    assert.equal(rows.length,10);
    assert.doesNotMatch(JSON.stringify(await repository.exportReviews(runId)),/ECHTDATEN/);
    assert.ok(rows.every(({result:r})=>r.evaluation.completed&&Number.isFinite(r.ttftMs)&&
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
