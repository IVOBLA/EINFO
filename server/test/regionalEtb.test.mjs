import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {evaluateRegionalChange,currentRegionalItems,regionalDescription} from "../services/regionalEtbEvaluation.mjs";
import {regionalIncidentLinks,createRegionalEtbService} from "../services/regionalEtbService.mjs";
import {validateRegionalEtbRules} from "../services/regionalEtbRules.mjs";
import {regionalForecastWindows,weatherEtbRuleOptions,weatherEtbThreshold} from "../services/weather/weatherEtbObservations.js";
import {sqlEtbFixture} from "./fixtures/etbSql.mjs";

const now=Date.parse("2026-12-07T10:00:00Z");
const iso=ms=>new Date(ms).toISOString();
const rule={id:"warnpegel",source:"pegel",metric:"level",risk:"higher",absolute:0,relative:0,hysteresis:5,
  threshold:null,useConfigured:true,trend:false,station:"a"};
const policy=validateRegionalEtbRules({warnings:true,maxAgeMinutes:60,rules:[rule],incidentTypes:[]});
const warn={id:"one",typeName:"Starkregen",level:1,levelName:"Gelb",start:iso(now-1000),end:iso(now+60000),text:"Regen"};
const warningInput=(warnings=[warn],at=now)=>({metrics:[],warnings:{provider:"geosphere",updatedAt:iso(at),
  groups:[{id:"g",name:"Gemeinde",warnings}]}});
const evalAt=(input,last,at=now,p=policy)=>evaluateRegionalChange(input,p,last,at);

test("official warnings are deduplicated and produce level, area, validity and cancellation changes",()=>{
  const first=evalAt(warningInput());
  assert.equal(first.changes[0].kind,"new");
  assert.deepEqual(evalAt(warningInput(),first.last).changes,[]);
  const raised=evalAt(warningInput([{...warn,level:2}]),first.last);
  assert.equal(raised.changes[0].kind,"worse");
  assert.equal(evalAt(warningInput(),raised.last).changes[0].kind,"better");
  const extended=evalAt(warningInput([{...warn,end:iso(now+120000)}]),first.last);
  assert.equal(extended.changes[0].kind,"changed");
  assert.match(regionalDescription(extended.changes[0]),/Bisher gültig:/);
  const moved=warningInput();moved.warnings.groups[0].id="other";moved.warnings.groups[0].name="Nachbargemeinde";
  const areaChanged=evalAt(moved,first.last).changes[0];
  assert.equal(areaChanged.kind,"changed");
  assert.match(regionalDescription(areaChanged),/Bisheriges Warngebiet: Gemeinde/);
  assert.match(evalAt(warningInput([]),first.last).changes[0].rule,/aufgehoben/);
  assert.match(evalAt(warningInput([warn],now+60001),first.last,now+60001).changes[0].rule,/abgelaufen/);
  assert.deepEqual(evalAt(warningInput([])).changes,[]);
});

test("source failure and stale data cannot cancel official warnings or clear gauge thresholds",()=>{
  const first=evalAt(warningInput());
  for(const input of [{warnings:null,metrics:[]},warningInput([],now-3600001)]){
    const result=evalAt(input,first.last);
    assert.deepEqual(result.changes,[]);
    assert.deepEqual(result.last.warnings,first.last.warnings);
  }
  assert.deepEqual(currentRegionalItems(warningInput([],now-3600001),policy,now),[]);
});

test("weather rule metadata uses exactly the effective configured parameter thresholds",()=>{
  const cfg={enabled:true,datasets:{measured:{enabled:true},nowcast:{enabled:true},forecast:{enabled:false}},
    providers:{measured:"geosphere",nowcast:"geosphere",forecast:"none"},
    thresholds:{precip24hMm:47,precip3hMm:0,precip48hMm:65,gustKmh:88}};
  assert.deepEqual(weatherEtbRuleOptions(cfg),{
    "measured.precip24h":{threshold:47,enabled:true},
    "nowcast.precip3h":{threshold:0,enabled:true},
    "forecast.precip48h":{threshold:65,enabled:false},
    "nowcast.gustMax":{threshold:88,enabled:true},
    "forecast.gustMax":{threshold:88,enabled:false},
  });
  assert.equal(weatherEtbThreshold(cfg,"measured","precip1h"),null);
  assert.equal(weatherEtbThreshold(cfg,"measured","wind"),null);
  assert.equal(weatherEtbThreshold({...cfg,thresholds:{}},"forecast","gustMax"),null);
});

test("configured and optional thresholds apply together; zero deltas are disabled",()=>{
  const gauge={key:"source:a",station:"a",source:"pegel",metric:"level",provider:"test",name:"Pegel",unit:"cm",
    thresholds:[100],observedAt:iso(now),value:99};
  const p={...policy,rules:[{...rule,station:"source:a",threshold:120,absolute:0,relative:0}]};
  const first=evalAt({metrics:[gauge]},null,now,p);
  const second=evalAt({metrics:[{...gauge,value:101,observedAt:iso(now+1)}]},first.last,now+1,p);
  assert.equal(second.changes[0].kind,"worse");
  const third=evalAt({metrics:[{...gauge,value:110,observedAt:iso(now+2)}]},second.last,now+2,p);
  assert.deepEqual(third.changes,[]);
  assert.equal(evalAt({metrics:[{...gauge,value:121,observedAt:iso(now+3)}]},third.last,now+3,p).changes[0].kind,"worse");
  assert.deepEqual(evalAt({metrics:[{...gauge,value:110}]},null,now,{...p,rules:[{...p.rules[0],useConfigured:false}]}).changes,[]);
});

test("gauge thresholds use hysteresis, while identical samples and other stations are ignored",()=>{
  const gauge={key:"a",station:"a",source:"pegel",metric:"level",provider:"ehyd",name:"Pegel",unit:"cm",thresholds:[100]};
  const run=(value,offset,last,fields={})=>evalAt({metrics:[{...gauge,value,observedAt:iso(now+offset),...fields}]},last,now+offset);
  const initial=run(99,0);
  assert.deepEqual(initial.changes,[]);
  const crossing=run(102,1,initial.last);
  assert.equal(crossing.changes[0].kind,"worse");
  assert.deepEqual(run(99,2,crossing.last).changes,[]);
  assert.equal(run(94,3,crossing.last).changes[0].kind,"better");
  assert.deepEqual(run(110,4,crossing.last,{key:"b",station:"b"}).changes,[]);
  assert.deepEqual(run(0,5,crossing.last,{observedAt:iso(now-3600001)}).changes,[]);
  assert.deepEqual(currentRegionalItems({metrics:[{...gauge,value:1,observedAt:iso(now)}]},policy,now).map(row=>row.value),[1]);
});

test("forecast increases and decreases are compared only within an equal validity window",()=>{
  const p={...policy,rules:[{...rule,source:"forecast",metric:"gustMax",station:"",absolute:10,relative:20,useConfigured:false}]};
  const item={key:"gebiet",source:"forecast",metric:"gustMax",observedAt:iso(now),provider:"geosphere",thresholds:[],
    start:iso(now+1),end:iso(now+1000),value:30};
  const compare=(row,last)=>evalAt({metrics:[row]},last,now,p);
  const first=compare(item);
  assert.equal(compare({...item,value:38},first.last).changes[0].kind,"worse");
  assert.equal(compare({...item,value:20},first.last).changes[0].kind,"better");
  assert.deepEqual(compare({...item,value:60,start:iso(now+2)},first.last).changes,[]);
  const ts={timestamps:Array.from({length:10},(_,i)=>iso(now+i*3600000)),series:[{rr:Array(10).fill(1),fx:Array(10).fill(2)}]};
  const windows=regionalForecastWindows(ts,{hours:48,params:{precip:"rr",gust:"fx"}},"forecast",now);
  assert.deepEqual(windows.map(({from,to,precipMax})=>[from,to,precipMax]),
    [[iso(now+2*3600000),iso(now+8*3600000),6]]);
});

test("spatial and incident-type links include the section only for relevant active incidents",()=>{
  const geometry={type:"Polygon",coordinates:[[[0,0],[2,0],[2,2],[0,2],[0,0]]]};
  const card={cardKind:"incident",id:"a",humanId:"M-1",typ:"Hochwasser",content:"Brücke",areaCardId:"sec",longitude:1,latitude:1};
  const board={columns:{neu:{items:[card,{...card,id:"b",longitude:5},{...card,id:"c",typ:"Brand"},
    {id:"sec",content:"Abschnitt Nord",cardKind:"section"}]},erledigt:{items:[{...card,id:"d"}]}}};
  const change={kind:"new",after:{source:"warnings",area:[{id:"g"}]}};
  const p={incidentTypes:[{type:"Hochwasser",parameters:["warnings"]},{type:"Brand",parameters:[]}]};
  assert.deepEqual(regionalIncidentLinks(change,board,{places:[{id:"g",geometry}]},p).map(link=>[link.id,link.section]),[["a","Abschnitt Nord"]]);
});

test("background worker starts with current hazards, deduplicates restarts and allows manual selection independent of rules",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-regional-etb-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let state={active:false,scenario_id:"s",generation:randomUUID()};
  const published=[];
  const observed=Date.now();
  const data=warningInput([warn],now);
  const make=()=>createRegionalEtbService({dataDir:dir,readState:async()=>state,readBoard:async()=>({columns:{}}),
    readWeather:async()=>({...data,warnings:{...data.warnings,updatedAt:iso(Date.now()),groups:[
      {id:"g",name:"Gemeinde",warnings:[{...warn,start:iso(observed-10000),end:iso(observed+60000)}]}
    ]},region:"r",places:[]}),readPegel:async()=>[],readRules:async()=>policy,
    publish:async(scope,events)=>{published.push(...events);return events.length;}});
  const scope={id:"s",generation:state.generation};
  const worker=make();
  assert.equal(await worker.sync(),0);
  await assert.rejects(worker.list(scope),{status:409});
  state={...state,active:true};
  assert.equal(await worker.sync(),1);
  assert.equal(published[0].regional.kind,"new");
  assert.match(published[0].information,/Gemeinde/);
  assert.equal(await make().sync(),0);
  state={...state,active:false};
  assert.equal(await make().sync(),0);
});

test("manual and approved proposals archive the selected immutable observations in the ETB row",async()=>{
  const user={id:5,role:"S3",displayName:"CI"};
  let saved;
  const after={source:"pegel",provider:"ehyd",name:"Pegel",value:123,unit:"cm"};
  const event={key:"regional:proposal",rule:"regional.pegel",direction:"intern",sender:"ehyd",
    information:"Pegel",eventTime:new Date().toISOString(),regional:{kind:"new",after}};
  const fixture=sqlEtbFixture({query(sql,args){
    if(sql.includes("SELECT status,payload"))return {rows:[{status:"pending",payload:{...event,generation:fixture.scope.generation}}]};
    if(sql.includes("INSERT INTO public.einfo_etb")) {
      saved=JSON.parse(args[16]);
      return {rows:[{id:randomUUID(),nr:2,actor_id:"5",notes:args[7],request_payload:saved}]};
    }
  }});
  await fixture.service.decide({scenarioId:fixture.scope.id,sourceKey:event.key,decision:"reject",notes:"Nicht relevant"},user,fixture.scope);
  assert.equal(saved,undefined);
  await fixture.service.decide({scenarioId:fixture.scope.id,sourceKey:event.key,decision:"accept",notes:"Kontrollieren"},user,fixture.scope);
  after.value=150;
  assert.equal(saved.regional.after.value,123);
  const result=await fixture.service.addRegional({requestId:randomUUID(),selection:"current",notes:"Beurteilt"},user,fixture.scope,async()=>event);
  assert.match(regionalDescription(result.entry.regional),/150 cm/);
  const inactive=sqlEtbFixture({mode:"inactive"});
  await assert.rejects(inactive.service.addRegional({requestId:randomUUID()},user,inactive.scope,async()=>event),{status:409});
});
