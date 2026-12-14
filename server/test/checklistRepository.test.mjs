import test from "node:test";
import assert from "node:assert/strict";
import {normalizeChecklistItem,checklistRole,START_CHECKLIST} from "../services/checklistRepository.mjs";
const types=["Hochwasser","Sturm"];
test("checklist validates supported roles, catalog, bounds and default values",()=>{
  assert.equal(checklistRole("S4"),"S4");
  assert.throws(()=>checklistRole("MS"),{status:400});
  const item=normalizeChecklistItem({title:"Pegel prüfen",incident_type:"Hochwasser",repeat_minutes:60},types);
  assert.deepEqual(item,{incident_type:"Hochwasser",title:"Pegel prüfen",description:"",task_type:"Auftrag",due_minutes:null,repeat_minutes:60,sort_order:0,active:true});
  assert.equal(normalizeChecklistItem({title:"Beginn"},types).incident_type,START_CHECKLIST);
  for(const raw of [{title:""},{title:"x".repeat(201)},{title:"A",incident_type:"unbekannt"},{title:"A",repeat_minutes:14},{title:"A",repeat_minutes:1441},{title:"A",due_minutes:0},{title:"A",due_minutes:10081}])
    assert.throws(()=>normalizeChecklistItem(raw,types),{status:400});
  assert.equal(normalizeChecklistItem({title:"Alt",incident_type:"Alt"},types,{allowOrphan:true}).incident_type,"Alt");
});
