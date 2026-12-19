import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {encodePng} from "../../../server/services/scan/imageOps.mjs";
import {createProductionScanBenchmark} from "../scanAdapter.mjs";
import {createConfiguredModelAdapter} from "../modelAdapter.mjs";
import {scanPromptVersion} from "../../../server/services/scan/scanAi.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
// Synthetic image and approval exist only inside this automated test; they
// are deliberately not included in the standard or custom reference catalog.
function setup({otherModel=false,digest="test-digest",failFirst=false,fullSheet=false,wrongImage=false}={}){
  const png={w:96,h:32,data:new Uint8Array(96*32).fill(255)};
  for(let y=10;y<18;y++)for(let x=15;x<70;x++)png.data[y*96+x]=20;
  const bytes=encodePng(png),image=bytes.toString("base64"),ref="08.12.2026";
  const fixture={id:"test-only",version:"v1",task:"scan",fixtureType:"image",reference:ref,context:{scanFormat:fullSheet?"full-sheet":"field-crop",fieldKey:"datum"},
    review:{approved:true,privacyConfirmed:true,sourceKind:"real-scan",reviewerId:"ci-fixture",reviewedAt:"2026-12-12T00:00:00Z",imageSha256:hash(bytes),referenceSha256:hash(ref)}};
  const item={fixture,model:{name:"vision:test",serverId:"local",digest:"test-digest"}};
  const calls=[],generation=[];
  const answer=(data)=>new Response(JSON.stringify(data),{status:200,headers:{"Content-Type":"application/json"}});
  const executeScan=createProductionScanBenchmark({
    loadScan:async()=>wrongImage?Buffer.from("not image").toString("base64"):image,
    loadTaskConfig:async()=>({temperature:0,numCtx:4096,maxTokens:100,timeout:5000}),
    resolveServerUrl:async()=> "http://ollama.test:11434",
    fetchImpl:async(url,options)=>{
      const path=new URL(url).pathname;calls.push(path);assert.equal(options.redirect,"error");
      if(path==="/api/tags")return answer({models:[{name:"vision:test",digest}]});
      if(path==="/api/show")return answer({capabilities:["vision","thinking"]});
      if(path==="/api/ps")return answer({models:otherModel?[{name:"different",digest:"different"}]:[]});
      if(path==="/api/chat"){
        const body=JSON.parse(options.body);generation.push(body);
        const first=failFirst&&generation.length===1;
        return answer({message:{content:first?"[?]":"8.12.26"},done:true,done_reason:first?"length":"stop",eval_count:3,prompt_eval_count:8,total_duration:8000000,eval_duration:2000000,load_duration:1000000});
      }
      assert.fail("non-production path");
    }
  });
  const lease={assertExclusive:async()=>{}};
  return {executeScan,item,lease,calls,generation};
}
test("real OCR engine uses production field prompt, preprocessing and response normalization",async()=>{
  const f=setup({failFirst:true});
  const result=await f.executeScan(f.item,{lease:f.lease});
  assert.equal(result.raw,"08.12.2026");assert.equal(result.done,true);
  assert.equal(result.scanAttempts,2);assert.equal(result.outputTokens,6);assert.equal(result.generationMs,4);
  assert.equal(result.promptVersion,scanPromptVersion("datum"));
  assert.match(result.profileId,/^[a-f0-9]{64}$/);
  assert.equal(f.generation.length,2);
  assert.match(f.generation[0].messages[0].content,/Meldezetteln eines Feuerwehr-Stabes/);
  assert.match(f.generation[0].messages[1].content,/TT.MM.JJJJ/);
  assert.equal(f.generation[0].think,false);
  assert.equal(f.generation[0].options.num_ctx,4096);
  assert.ok(f.generation[0].messages[1].images[0]);
});
test("rejects full sheets, mismatching scans, changed digests and resident foreign models",async()=>{
  for(const [options,pattern] of [[{fullSheet:true},/Feld-Ausschnitt/],[{wrongImage:true},/Scan-Bild/],[{digest:"other"},/Modellaufruf nicht erreicht/],[{otherModel:true},/Andere Modelle/]]){
    const f=setup(options);
    await assert.rejects(f.executeScan(f.item,{lease:f.lease}),pattern);
    assert.equal(f.generation.length,0);
    assert.equal(f.calls.includes("/api/generate"),false);
  }
});
test("configured model adapter delegates scan to real engine and owns selected model cleanup",async()=>{
  const f=setup();const unloaded=[];
  const adapter=createConfiguredModelAdapter({
    prepareCase:async()=>assert.fail("generic scan prompt not allowed"),
    resolveServer:async()=>({
      baseUrl:"http://ollama.test:11434",
      assertExclusiveModel:async()=>true,
      inventory:async()=>({version:"ci",models:[{name:"vision:test",digest:"test-digest"}]}),
      generate:async()=>assert.fail("generic scan generation not allowed"),
      unload:async name=>unloaded.push(name)
    }),
    executeScan:f.executeScan
  });
  const result=await adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.raw,"08.12.2026");assert.equal(result.evaluation.ocr.cer,0);
  assert.equal(result.modelDigest,"test-digest");
  await adapter.cleanup({lease:f.lease});
  assert.deepEqual(unloaded,["vision:test"]);
});
test("configured OCR server must equal the adapter server used for cleanup",async()=>{
  const f=setup();
  await assert.rejects(f.executeScan(f.item,{lease:f.lease,serverUrl:"http://other.test:11434"}),/Server stimmt nicht/);
  assert.deepEqual(f.calls,[]);
});

test("OCR plan rejects changed source task configuration before network inference",async()=>{
  const f=setup();
  f.item.model.taskConfigId=hash("different-config");
  await assert.rejects(f.executeScan(f.item,{lease:f.lease}),/OCR-Konfiguration wurde seit der Planung geändert/);
  assert.deepEqual(f.calls,[]);
});
