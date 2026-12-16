import test from "node:test";
import assert from "node:assert/strict";
import {normalizeChecklistItem,checklistRole,START_CHECKLIST,createChecklistRepository,planChecklistImport} from "../services/checklistRepository.mjs";
const types=["Hochwasser","Sturm"];
test("checklist validates supported roles, catalog, bounds and default values",()=>{
  assert.equal(checklistRole("S4"),"S4");
  assert.throws(()=>normalizeChecklistItem({title:"Alt",incident_type:"Türöffnung"},types),{status:400});
  assert.throws(()=>checklistRole("MS"),{status:400});
  const item=normalizeChecklistItem({title:"Pegel prüfen",incident_type:"Hochwasser",repeat_minutes:60},types);
  assert.deepEqual(item,{incident_type:"Hochwasser",title:"Pegel prüfen",description:"",task_type:"Auftrag",due_minutes:null,repeat_minutes:60,sort_order:0,active:true});
  assert.equal(normalizeChecklistItem({title:"Beginn"},types).incident_type,START_CHECKLIST);
  for(const raw of [{title:""},{title:"x".repeat(201)},{title:"A",incident_type:"unbekannt"},{title:"A",repeat_minutes:14},{title:"A",repeat_minutes:1441},{title:"A",due_minutes:0},{title:"A",due_minutes:10081}])
    assert.throws(()=>normalizeChecklistItem(raw,types),{status:400});
  assert.equal(normalizeChecklistItem({title:"Alt",incident_type:"Alt"},types,{allowOrphan:true}).incident_type,"Alt");
});

test("transactional checklist update records role and count in system audit",async()=>{
  let audit=null,items=[];
  const client={query:async(sql,params)=>{
    if(sql.startsWith("SELECT id::text"))return {rows:items};
    if(sql.startsWith("SELECT name"))return {rows:[{name:"Hochwasser"}]};
    if(sql.startsWith("INSERT INTO public.checklist_items")){items=[{id:"1",role_id:params[0],incident_type:params[1],title:params[2],description:params[3],task_type:params[4],due_minutes:params[5],repeat_minutes:params[6],sort_order:params[7],active:params[8]}];return {rows:[]};}
    if(sql.includes("INSERT INTO public.system_audit"))audit={actor:params[0],data:JSON.parse(params[2])};
    return {rows:[]};
  }};
  const repo=createChecklistRepository({read:fn=>fn(client),transaction:fn=>fn(client)});
  const before=await repo.get("S4");
  const saved=await repo.update("S4",{revision:before.revision,items:[{title:"Pegel",incident_type:"Hochwasser"}]},"admin");
  assert.equal(saved.items[0].title,"Pegel");
  assert.deepEqual(audit,{actor:"admin",data:{role:"S4",count:1}});
  await assert.rejects(repo.update("S4",{revision:before.revision,items:[]},"admin"),{status:409});
});

test("import preview plans merge/replace, validates file duplicates and keeps IDs",()=>{
  const existing=[{...normalizeChecklistItem({title:"Pegel",incident_type:"Hochwasser"},types),id:"1",role_id:"S4"},
    {...normalizeChecklistItem({title:"Alt"},types),id:"2",role_id:"S4"}];
  const parsed=[{number:1,item:{title:"Pegel",incident_type:"Hochwasser",repeat_minutes:60}}];
  let p=planChecklistImport(parsed,existing,types,"merge");
  assert.equal(p.rows[0].status,"ändert");assert.equal(p.result.length,2);assert.equal(p.result.find(i=>i.id==="1").repeat_minutes,60);
  p=planChecklistImport(parsed,existing,types,"replace");
  assert.equal(p.result.length,1);assert.equal(p.removed,1);
  p=planChecklistImport([...parsed,{...parsed[0],number:2}],existing,types,"merge");
  assert.equal(p.errors,1);assert.equal(p.rows[1].status,"Fehler");
});
