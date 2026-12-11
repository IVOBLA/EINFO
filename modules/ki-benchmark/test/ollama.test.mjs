import test from 'node:test';
import assert from 'node:assert/strict';
import {createOllamaAdapter} from '../ollama.mjs';
import {candidateProfiles} from '../profiles.mjs';
test('Ollama measures returned counters and reports unsupported resources as null',async()=>{
  let body;
  const adapter=createOllamaAdapter({baseUrl:'http://localhost:11434',fetchImpl:async(_,opts)=>{
    body=JSON.parse(opts.body);
    return {ok:true,json:async()=>({message:{content:'{}'},done:true,eval_duration:2e9,eval_count:10,load_duration:1e9})};
  }});
  const result=await adapter.generate({model:'test',messages:[],format:{type:'object'},think:false});
  assert.equal(result.tokensPerSecond,5);assert.equal(result.loadMs,1000);assert.equal(result.vram,null);assert.equal(body.think,false);
  assert.deepEqual(body.format,{type:'object'});
});
test('parameter sweep varies only one dimension without changing baseline',()=>{
  const base={temperature:.02,num_ctx:12288,top_p:.92};
  const profiles=candidateProfiles('operations',base);
  assert.equal(profiles[0].options.temperature,.02);
  assert.ok(profiles.slice(1).every(p=>Object.keys(base).filter(k=>base[k]!==p.options[k]).length===1));
  assert.deepEqual(base,{temperature:.02,num_ctx:12288,top_p:.92});
});
