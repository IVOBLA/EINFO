import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createOperationalFetcher} from "../services/operationalFetcher.mjs";
import {createOperationalFetcherLink} from "../utils/operationalFetcherLink.mjs";
const scope={id:"normal",generation:null},at="2026-01-01T12:00:00Z";
test("GPS feed maps units, excludes clones, and preserves captured scope",async()=>{
  const service=createOperationalFetcher({domain:{atomic:async(options,fn)=>{
    assert.deepEqual(options,{scope,board:true});
    return fn({units:{list:async()=>[
      {unit_id:"A",unit_label:"TLF",organization_label:"FF"},
      {unit_id:"B",unit_label:"TLF",organization_label:"FF",origin:"clone"}]},
      resources:{recordGpsBatch:async c=>{
        assert.deepEqual(c.positions,[{unitId:"A",lat:46,lon:14}]);
        assert.equal(c.recordedAt.toISOString(), "2026-01-01T12:00:00.000Z");
        return {updated:1};
      }}});
  }}});
  assert.deepEqual(await service.gps({scope,items:[{realname:" tlf FF ",lat:46,lng:14}],recordedAt:at}),{ok:true,updated:1});
  await assert.rejects(service.gps({scope,items:[],recordedAt:null}),{status:400});
});
test("stale incident snapshots never enter board processing",async()=>{
  const service=createOperationalFetcher({domain:{atomic:async(options,fn)=>{
    assert.deepEqual(options,{scope,board:true});
    return fn({resources:{acceptFeedSnapshot:async()=>false}});
  }}});
  assert.equal((await service.incidents({scope,items:[],recordedAt:at})).stale,true);
});
test("worker transport reuses the originally captured scope and fails closed",async()=>{
  const calls=[];
  let success=true;
  const link=createOperationalFetcherLink({token:"secret",port:4321,fetchImpl:async(url,options)=>{
    calls.push({url,options});
    return {ok:success,status:409,json:async()=>({scope,recordedAt:at})};
  }});
  const ctx=await link.capture();
  await link.submit("gps",ctx,[]);
  assert.equal(calls[1].url,"http://127.0.0.1:4321/api/internal/fetcher-gps");
  assert.equal(calls[1].options.headers["x-einfo-service-token"],"secret");
  assert.deepEqual(JSON.parse(calls[1].options.headers["X-EINFO-Operational-Scope"]),scope);
  assert.deepEqual(JSON.parse(calls[1].options.body),{items:[],recordedAt:at});
  success=false;
  await assert.rejects(link.submit("incidents",ctx,[]),/HTTP 409/);
  assert.equal(calls.length,3);
});
test("incident import updates a coordinate match without changing its sort order or importing an area",async()=>{
  const base={id:"old",human_id:1,card_kind:"incident",column_id:"neu",sort_order:0,revision:3,title:"Existing",origin:"manual",
    latitude:46,longitude:14,details:{},assigned_unit_ids:[],ever_unit_ids:[],description:"",notes:"notes"};
  const area={...base,id:"area",human_id:2,card_kind:"area",details:{externalId:"x"}};
  const writes=[];
  const service=createOperationalFetcher({domain:{atomic:async(_options,fn)=>fn({
    incidents:{list:async()=>[area,base],get:async()=>({...base,sort_order:4}),
      revise:async c=>{writes.push(c);return {...base,revision:4,details:c.input.details,title:c.input.title};}},
    resources:{acceptFeedSnapshot:async()=>true,groups:async()=>[]}
  })}});
  const input={externalId:"x",type:"T1 Einsatz",latitude:46,longitude:14,updated:at};
  const result=await service.incidents({scope,items:[input,input],recordedAt:at});
  assert.equal(result.updated,1);
  assert.equal(writes[0].id,"old");
  assert.deepEqual(writes[0].actor,{id:"system:fetcher",label:"EinsatzInfo"});
  assert.equal(writes[0].expectedRevision,3);
  assert.equal(writes[0].input.sortOrder,4);
  assert.equal(writes[0].input.details.externalId,"x");
  assert.equal(writes[0].input.notes,"notes");
});

test("standalone fetcher rejects legacy flags outside the private test fixture",()=>{
  const entry=fileURLToPath(new URL("../index.mjs",import.meta.url));
  const result=spawnSync(process.execPath,[entry],{encoding:"utf8",timeout:5000,env:{...process.env,NODE_ENV:"production",EINFO_CORE_FETCHER:"0",EINFO_INTERNAL_SERVICE_TOKEN:"",FF_USERNAME:"",FF_PASSWORD:""}});
  assert.equal(result.status,1);
  assert.match(result.stderr,/Worker-Autorisierung oder Port fehlt/);
});

test("incident feed clears only changed group alerts in a single repository call",async()=>{
  const calls=[];
  const service=createOperationalFetcher({domain:{atomic:async(_options,fn)=>fn({
    incidents:{list:async()=>[]},
    resources:{acceptFeedSnapshot:async()=>true,groups:async()=>[
      {organization_label:"FF A",alerted:true},{organization_label:"FF B",alerted:true},{organization_label:"FF C",alerted:false}
    ],setGroupAlerts:async c=>{calls.push(c);}}
  })}});
  await service.incidents({scope,items:[],recordedAt:at});
  assert.deepEqual(calls,[{actor:{id:"system:fetcher",label:"EinsatzInfo"},changes:[
    {organization:"FF A",alerted:false},{organization:"FF B",alerted:false}
  ]}]);
});
