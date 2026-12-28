import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import {once} from "node:events";
import {createOperationalCoreRoutes} from "../routes/operationalCoreRoutes.mjs";
import {scopeHeader} from "../routes/operationalHttp.mjs";
const scope={id:"normal_fixture",generation:null};
const active={id:"active_fixture",generation:"fa0a3db9-9226-4900-8fb0-2e45ddc3de5d"};
const cardId="fa0a3db9-9226-4900-8fb0-2e45ddc3de5e";
function fixture(){
  const calls=[],notifications=[];
  const replays=new Map();
  let current=scope;
  let version=["42","10:10:"],loadEntries=async()=>[];
  const state=()=>({scenario_id:current.id,generation:current.generation,active:current.generation!==null});
  const read={board:async()=>({columns:{neu:{items:[]}}}),resourceView:async()=>({vehicles:[],availability:{},alerted:{}}),
    resources:{list:async()=>[{unit_id:"a",unit_label:"TLF",organization_label:"FF",position_channel:"gps",latitude:46.6,longitude:14.2},
      {unit_id:"b",position_channel:"override",latitude:46.6,longitude:14.2}]},
    protocolVersion:async()=>version,
    protocolEntries:async()=>{calls.push("protocolEntries");return loadEntries();},
    tasks:{listByRoles:async({roleIds,taskId})=>roleIds.includes("S2")&&taskId===cardId?[{id:cardId}]:[]},
    payloads:{list:async()=>[{id:cardId,original_name:"plan.pdf",byte_count:5,version:1,created_at:new Date(0)}]},
    taskBoards:async({roleIds})=>Object.fromEntries(roleIds.map(id=>[id,{items:[]}]))};
  const domain={
    snapshot:fn=>fn(state(),read),
    initialSetup:{resetAndStart:async command=>{calls.push(command);return {active:true,new_generation:command.start.generation};}},
    atomic:async(options,fn)=>{
      calls.push(options);
      if(options.scope.id!==current.id||options.scope.generation!==current.generation)throw Object.assign(Error("stale"),{status:409});
      return fn({
        incidents:{revise:async c=>calls.push(c),archive:async c=>{calls.push(c);return {count:2};},purge:async c=>{calls.push({...c,purge:true});return {counts:{incidents:2}};},create:async c=>calls.push(c),item:async({id})=>({id}),get:async()=>({id:cardId,revision:2,
          title:"Einsatz",column_id:"neu",sort_order:0,details:{},card_kind:"incident"})},
        units:{registerTemplates:async c=>{calls.push({...c,registered:true});}},
        tasks:{create:async c=>calls.push(c),item:async({taskId})=>({id:taskId}),get:async()=>({responsible_id:"S2",revision:2,status:"Neu",details:{meta:{checklist:{repeatMinutes:15}}}}),revise:async c=>calls.push(c),linkFromProtocol:async()=>{}},
        payloads:{remove:async command=>{calls.push(command);return {removed:true};}},
        protocol:{findIntakeReplay:async c=>replays.get(c.requestKey)??null,createIntake:async c=>{
          calls.push(c);const result={entry:{id:cardId,gz:1},replayed:false};replays.set(c.requestKey,{...result,replayed:true});return result;
        }}
      },state());
    }
  };
  const requireAuth=(req,res,next)=>req.user?next():res.sendStatus(401);
  const requireBoardEdit=(req,res,next)=>req.user.roles.includes("S2")?next():res.sendStatus(403);
  const requireFreeUnitsEdit=requireBoardEdit;
  const targetRoleOrSend=async(req,res)=>{
    const selected=req.query.role??req.user.role;
    return selected===req.user.role?selected:(res.sendStatus(403),null);
  };
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{
    if(req.get("x-test-role"))req.user={id:12,displayName:"Tester",role:req.get("x-test-role"),roles:[req.get("x-test-role")]};
    next();
  });
  const onCommitted=event=>notifications.push(event);
  app.use("/api",createOperationalCoreRoutes({domain,permissions:{requireAuth,requireBoardEdit,requireFreeUnitsEdit,requireTileContactEdit:(req,res,next)=>["S6","S2"].includes(req.user.role)?next():res.sendStatus(403),targetRoleOrSend,
    requireAufgabenEdit:async(req,res)=>req.user.role==="S2"?true:(res.sendStatus(403),false),userRoleFromReq:req=>req.user.role,isPrimaryOnline:async()=>false,
    requireAdmin:requireBoardEdit,requireJournalPermission:requireAuth,canEditProtocol:async req=>req.user.role==="MS",
    canEditTaskBoard:async()=>true,canManageStab:async req=>req.user.role==="LTSTB"},getDefaultDueMinutes:async()=>30,
    loadTemplates:async()=>[],loadEtbPolicy:async()=>({}),defaultStab:"BFKDO",onCommitted,
    controlSimulationWorker:async aktiv=>{calls.push({worker:aktiv});return {note:aktiv?"gestartet":"gestoppt"};}}).router);
  app.use((error,req,res,next)=>res.status(error.status??500).json({error:error.message}));
  return {app,calls,notifications,changeScope:next=>{current=next;},changeVersion:next=>{version=next;},changeEntries:next=>{loadEntries=next;}};
}
async function withServer(fn){
  const f=fixture(),server=f.app.listen(0,"127.0.0.1");await once(server,"listening");
  const url="http://127.0.0.1:"+server.address().port;
  try{
    await fn({...f,request:async(path,{role="S2",scope:expected,body,method="GET",extraHeaders={}}={})=>{
      const headers={...extraHeaders,"Content-Type":"application/json",...(role?{"x-test-role":role}:{}),
        ...(expected!==undefined?{[scopeHeader]:typeof expected==="string"?expected:JSON.stringify(expected)}:{})};
      return fetch(url+"/api"+path,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
    }});
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
test("Core board HTTP preserves the body and publishes the exact snapshot scope",()=>withServer(async({request})=>{
  const res=await request("/board");
  assert.equal(res.status,200);
  assert.deepEqual(JSON.parse(res.headers.get(scopeHeader)),scope);
  assert.deepEqual(await res.json(),{columns:{neu:{items:[]}}});
  const gps=await request("/gps");assert.deepEqual(await gps.json(),[{realname:"TLF FF",lat:46.6,lng:14.2}]);
  assert.equal((await request("/board",{role:null})).status,401);
}));
test("Core HTTP rejects absent, malformed and stale scope and cannot forge session actor",()=>withServer(async({request,calls,notifications,changeScope})=>{
  const body={title:"Keller",actor:{id:"forged"},scope:active};
  assert.equal((await request("/cards",{method:"POST",body})).status,428);
  assert.equal((await request("/cards",{method:"POST",body,scope:{id:scope.id}})).status,400);
  assert.equal((await request("/cards",{method:"POST",body,scope,role:"S1"})).status,403);
  assert.equal(calls.length,0);
  changeScope(active);
  assert.equal((await request("/cards",{method:"POST",body,scope})).status,409);
  assert.equal(notifications.length,0);
  const res=await request("/cards",{method:"POST",body,scope:active});assert.equal(res.status,200);
  assert.deepEqual(JSON.parse(res.headers.get(scopeHeader)),active);
  assert.equal(calls.at(-1).actor.id,"12");assert.equal(calls.at(-1).actor.label,"Tester");
  assert.equal(notifications.length,1);
  assert.deepEqual(notifications[0].scope,active);
}));
test("Core task HTTP never writes to a different role board and checks entity revision",()=>withServer(async({request,calls,notifications})=>{
  const body={title:"Lage",role:"S4",actor:{id:"forged"}};
  const forbidden=await request("/aufgaben?role=S4",{method:"POST",body,scope});
  assert.equal(forbidden.status,403);assert.equal(calls.length,0);
  const res=await request("/aufgaben",{method:"POST",scope,body});
  assert.equal(res.status,200);assert.deepEqual(calls[0].roleIds,["S2"]);assert.equal(calls[1].roleId,"S2");
  assert.equal((await request("/cards/"+cardId,{method:"PATCH",scope,body:{title:"Test"}})).status,428);
  const stale=await request("/cards/"+cardId,{method:"PATCH",scope,body:{title:"Test",revision:1}});
  assert.equal(stale.status,409);assert.equal(notifications.length,1);
}));

test("Meldestelle intake ignores forged direct-communication and confirmation identities",()=>withServer(async({request,calls})=>{
  const payload={datum:"2026-12-04",zeit:"10:00",uebermittlungsart:{ein:true},anvon:"FF",infoTyp:"Information",information:"Test",
    massnahmen:[],ergehtAn:[],clientRequestId:"req-1",directCommunication:{role:"S4"},otherRecipientConfirmation:{confirmed:true,by:"fake"}};
  assert.equal((await request("/protocol",{method:"POST",body:payload,scope,role:"S1"})).status,403);
  assert.equal((await request("/protocol",{method:"POST",body:payload,scope,role:"MS"})).status,403);
  delete payload.otherRecipientConfirmation;
  const ok=await request("/protocol",{method:"POST",body:payload,scope,role:"MS"});
  assert.equal(ok.status,200);assert.equal(calls.at(-1).input.details.directCommunication,undefined);
  assert.equal(calls.at(-1).input.details.otherRecipientConfirmation.confirmed,false);
}));
test("Lifecycle endpoints read scope and reject unauthorized or unkeyed starts",()=>withServer(async({request,calls})=>{
  const status=await request("/operational/status");
  assert.deepEqual(JSON.parse(status.headers.get(scopeHeader)),scope);
  const body={einsatztitel:"Übung"};
  assert.equal((await request("/protocol/stab/hochfahren",{method:"POST",scope,body,role:"S2"})).status,403);
  assert.equal((await request("/protocol/stab/hochfahren",{method:"POST",scope,body,role:"LTSTB"})).status,400);
  const ok=await request("/protocol/stab/hochfahren",{method:"POST",scope,body,role:"LTSTB",extraHeaders:{"X-EINFO-Lifecycle-Request":active.generation}});
  assert.equal(ok.status,200);assert.deepEqual(calls.at(-1).expectedScope,scope);assert.equal(calls.at(-1).start.generation,active.generation);
}));

test("Task attachment routes enforce the role, captured workspace, and task revision",()=>withServer(async({request,calls,changeScope})=>{
  const base="/aufgaben/S2/"+cardId+"/files";
  assert.equal((await request(base)).status,428);
  const listed=await request(base,{scope});
  assert.equal(listed.status,200);assert.equal((await listed.json())[0].name,"plan.pdf");
  assert.equal((await request(base,{scope,role:"S4"})).status,403);
  assert.equal((await request(base+"/"+cardId,{scope,method:"DELETE"})).status,428);
  const cmd={scope,method:"DELETE",extraHeaders:{"X-EINFO-Task-Revision":"1"}};
  assert.equal((await request(base+"/"+cardId,cmd)).status,409);
  cmd.extraHeaders["X-EINFO-Task-Revision"]="2";
  assert.equal((await request(base+"/"+cardId,cmd)).status,200);
  assert.equal(calls.at(-1).parent.id,cardId);
  assert.equal(calls.at(-1).actor.id,"12");
  changeScope(active);
  assert.equal((await request(base,{scope})).status,409);
  assert.equal((await request(base+"/"+cardId,cmd)).status,409);
}));

test("board reset requires administrator and captured operational scope",()=>withServer(async({request,calls})=>{
  assert.equal((await request("/reset",{method:"POST",body:{}})).status,428);
  assert.equal((await request("/reset",{method:"POST",role:"S1",scope,body:{}})).status,403);
  assert.equal((await request("/reset",{method:"POST",scope:active,body:{}})).status,409);
  const result=await request("/reset",{method:"POST",scope,body:{}});
  assert.equal(result.status,200);
  // Board-Reset wie Neuinstallation: endgültiges Löschen, danach Einheiten aus Vorlagen.
  assert.deepEqual(await result.json(),{ok:true,count:2,deleted:{incidents:2}});
  assert.equal(calls.at(-2).purge,true);
  assert.equal(calls.at(-1).registered,true);assert.equal(calls.at(-1).prune,true);
}));


test("conditional protocol reads skip projection only for the same authorized snapshot",()=>withServer(async({request,calls,changeScope,changeVersion})=>{
  const first=await request("/protocol");
  const tag=first.headers.get("etag");
  assert.ok(tag);
  assert.deepEqual(await first.json(),{ok:true,items:[]});
  const conditional={extraHeaders:{"If-None-Match":tag}};
  const unchanged=await request("/protocol",conditional);
  assert.equal(unchanged.status,304);
  assert.deepEqual(JSON.parse(unchanged.headers.get(scopeHeader)),scope);
  assert.equal((await request("/protocol",{...conditional,role:null})).status,401);
  assert.deepEqual(calls,["protocolEntries"]);

  changeVersion(["42","11:11:"]);
  const changed=await request("/protocol",conditional);
  assert.equal(changed.status,200);
  assert.notEqual(changed.headers.get("etag"),tag);
  changeVersion(["43","10:10:"]);
  assert.equal((await request("/protocol",conditional)).status,200);

  changeVersion(["42","10:10:"]);
  changeScope(active);
  const started=await request("/protocol",conditional);
  assert.equal(started.status,200);
  assert.deepEqual(JSON.parse(started.headers.get(scopeHeader)),active);
  assert.equal(calls.length,4);
}));

test("S6 contact API permits contact only and denies tactical routes",()=>withServer(async({request,calls,notifications})=>{
 const options={scope,role:"S6",body:{revision:2,responsible:{name:"Funkstelle"}},method:"PATCH"};
 for(const [method,path] of [["PATCH","/cards/"+cardId],["PATCH","/cards/"+cardId+"/personnel"],["POST","/cards"],["POST","/cards/"+cardId+"/move"],["POST","/cards/"+cardId+"/assign"],["POST","/cards/"+cardId+"/assign-fire-brigade"],["POST","/cards/"+cardId+"/unassign"],["DELETE","/cards/erledigt"],["POST","/lagekarte/links"]]){
  assert.equal((await request(path,{...options,method})).status,403,path);
 }
 const path="/cards/"+cardId+"/responsible";
 assert.equal((await request(path,{...options,role:"S1"})).status,403);
 assert.equal((await request(path,{...options,body:{revision:2}})).status,400);
 assert.equal((await request(path,{...options,body:{...options.body,title:"forged"}})).status,403);
 assert.equal((await request(path,{...options,body:{responsible:null}})).status,428);
 assert.equal((await request(path,options)).status,200);
 assert.equal(calls.find(c=>c.historyAction==="responsible").input.details.responsible.name,"Funkstelle");
 assert.equal(notifications.length,1);
}));

test("Checklist repeat stop is limited to role-board editors and the Stabsleitung, with scope and revision",()=>withServer(async({request,calls,notifications})=>{
  const path="/aufgaben/"+cardId+"/stop-repeat", cmd={method:"POST",scope,body:{revision:2}};
  assert.equal((await request(path,{...cmd,role:null})).status,401);
  assert.equal((await request(path,{...cmd,role:"S6"})).status,403);
  assert.equal((await request(path+"?role=S4",{...cmd,role:"S2"})).status,403);
  assert.equal((await request(path,{...cmd,role:"S2",body:{}})).status,428);
  assert.equal(calls.length,0);
  assert.equal((await request(path,{...cmd,role:"S2",body:{revision:1}})).status,409);
  assert.equal(notifications.length,0);
  for(const [role,target] of [["S2","S2"],["LTSTB","S4"],["LTSTBSTV","S6"]]){
    const res=await request(path+"?role="+target,{...cmd,role});
    assert.equal(res.status,200,await res.text());
    assert.deepEqual(calls.at(-2).roleIds,[target]);
    assert.equal(calls.at(-1).roleId,target);
    assert.deepEqual(calls.at(-1).actor.roles,[role]);
    assert.equal(calls.at(-1).input.details.meta.checklist.stopped,true);
    assert.deepEqual(JSON.parse(res.headers.get(scopeHeader)),scope);
  }
  assert.equal(notifications.length,3);
}));

test("simultaneous readers share one projection per version and never an older one",()=>withServer(async({request,calls,changeVersion,changeEntries})=>{
  let release;
  changeEntries(()=>new Promise(resolve=>{release=()=>resolve([{nr:1}]);}));
  const readers=["S2","S3","MS"].map(role=>request("/protocol",{role}));
  while(!release)await new Promise(resolve=>setTimeout(resolve,5));
  await new Promise(resolve=>setTimeout(resolve,50));
  release();
  for(const res of await Promise.all(readers)){
    assert.match(res.headers.get("content-type"),/^application\/json/);
    assert.deepEqual(await res.json(),{ok:true,items:[{nr:1}]});
  }
  assert.deepEqual(calls,["protocolEntries"]);
  changeEntries(async()=>[{nr:1},{nr:2}]);
  changeVersion(["42","11:11:"]);
  assert.equal((await (await request("/protocol")).json()).items.length,2);
  assert.equal(calls.length,2);
}));
test("a failed projection is not shared or kept",()=>withServer(async({request,calls,changeEntries})=>{
  let n=0,fail;
  changeEntries(()=>++n===1?new Promise((_,reject)=>{fail=()=>reject(Error("Verbindung getrennt"));}):Promise.resolve([{nr:1}]));
  const first=request("/protocol");
  while(!fail)await new Promise(resolve=>setTimeout(resolve,5));
  const second=request("/protocol");
  await new Promise(resolve=>setTimeout(resolve,50));
  fail();
  assert.equal((await first).status,500);
  const res=await second;
  assert.equal(res.status,200);
  assert.deepEqual((await res.json()).items,[{nr:1}]);
  assert.equal((await request("/protocol")).status,200);
  assert.equal(calls.length,2);
}));
test("Der Chatbot fordert den Taktgeber der Übung nur mit dem internen Dienstzugang an",()=>withServer(async({request,calls})=>{
  const vorher=process.env.EINFO_INTERNAL_SERVICE_TOKEN;process.env.EINFO_INTERNAL_SERVICE_TOKEN="nur-intern";
  try{
    const send=(token,aktiv)=>request("/internal/simulation-worker",{method:"POST",body:{aktiv},extraHeaders:token?{"x-einfo-service-token":token}:{}});
    assert.equal((await send(null,true)).status,401);assert.equal((await send("falsch-xxx",true)).status,401);
    assert.deepEqual(calls,[]);
    assert.deepEqual(await (await send("nur-intern",true)).json(),{ok:true,note:"gestartet"});
    assert.deepEqual(await (await send("nur-intern",false)).json(),{ok:true,note:"gestoppt"});
    assert.deepEqual(calls,[{worker:true},{worker:false}]);
  }finally{if(vorher===undefined)delete process.env.EINFO_INTERNAL_SERVICE_TOKEN;else process.env.EINFO_INTERNAL_SERVICE_TOKEN=vorher;}
}));
