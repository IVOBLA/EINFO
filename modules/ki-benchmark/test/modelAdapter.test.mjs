import test from 'node:test';
import assert from 'node:assert/strict';
import {createConfiguredModelAdapter} from '../modelAdapter.mjs';
function fixture({digest='sha1',prepare}={}){
  const events=[];
  const makeClient=(server,name,hash)=>({
    inventory:async()=>({version:'test',models:[{name,digest:hash,quantization:'Q4'}]}),
    generate:async args=>{events.push('generate:'+server+':'+args.model);return {raw:JSON.stringify({operations:{board:{createIncidentSites:[],updateIncidentSites:[]},protokoll:{create:[]}}}),done:true};},
    unload:async name=>events.push('unload:'+server+':'+name)
  });
  const a=makeClient('a','model',digest),b=makeClient('b','second','sha2');
  const adapter=createConfiguredModelAdapter({resolveServer:async id=>({a,b})[id],
    prepareCase:prepare??(async()=>({messages:[{role:'system',content:'ESAS-Test'}],options:{temperature:.02},profileId:'baseline',promptVersion:'p1'}))});
  const lease={assertExclusive:async()=>{}};
  const item={fixture:{id:'operations-1',task:'operations',version:'v1'},model:{name:'model',digest:'sha1',serverId:'a'},repetition:0};
  return {events,adapter,lease,item,a,b};
}
test('checks selected digest and produces comparable evaluation identity',async()=>{
  const f=fixture();
  const result=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(result.modelDigest,'sha1');assert.equal(result.catalogVersion,'v1');
  assert.match(result.profileId,/^[0-9a-f]{64}$/);assert.equal(result.profileLabel,'baseline');assert.equal(result.promptVersion,'p1');
  assert.equal(result.ollamaVersion,'test');assert.equal(result.quantization,'Q4');
  assert.equal(result.evaluation.finalSchemaValid,true);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generate:a:model','unload:a:model']);
});
test('wrong model digest never invokes generation or unload',async()=>{
  const f=fixture({digest:'changed'});
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/Modell-Digest/);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,[]);
});
test('model switches unload previous model before next generation',async()=>{
  const f=fixture();
  await f.adapter.execute(f.item,{lease:f.lease});
  await f.adapter.execute({...f.item,model:{name:'second',digest:'sha2',serverId:'b'}},{lease:f.lease});
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generate:a:model','unload:a:model','generate:b:second','unload:b:second']);
});
test('a failed generation is also cleaned up under the lease',async()=>{
  const f=fixture();
  f.a.generate=async()=>{f.events.push('generation failed');throw Error('timeout');};
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/timeout/);
  await f.adapter.cleanup({lease:f.lease});
  assert.deepEqual(f.events,['generation failed','unload:a:model']);
});
test('no fabricated OCR, RAG, or prompt fallback',async()=>{
  const f=fixture({prepare:async()=>({messages:[],options:{},profileId:'baseline',promptVersion:'p1'})});
  await assert.rejects(f.adapter.execute({...f.item,fixture:{...f.item.fixture,task:'scan'}},{lease:f.lease}),/Bildreferenz/);
  await assert.rejects(f.adapter.execute({...f.item,fixture:{...f.item.fixture,task:'rag'}},{lease:f.lease}),/Retrieval-Adapter/);
  await assert.rejects(f.adapter.execute(f.item,{lease:f.lease}),/Testinput/);
  assert.deepEqual(f.events,[]);
});
test('simulation uses the production structured contract and rejects any lost lease',async()=>{
  const f=fixture();
  let body;
  f.a.generate=async args=>{body=args;return {raw:'{}',done:true};};
  const r=await f.adapter.execute(f.item,{lease:f.lease});
  assert.equal(body.format.additionalProperties,false);
  assert.equal(r.evaluation.finalSchemaValid,false);
  await assert.rejects(f.adapter.cleanup({lease:{assertExclusive:async()=>{throw Error('lease lost');}}}),/lease lost/);
  assert.deepEqual(f.events,[]);
});
