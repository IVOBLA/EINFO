import test from "node:test";
import assert from "node:assert/strict";
import {benchmarkCaseCanSave} from "../src/components/benchmarkCaseDraft.js";
const draft={task:"scan",prompt:"OCR",criterion:"Keine falsche Befüllung",image:"base64",reference:"",confirmRealScan:true,confirmPrivacy:true,confirmReference:true};
test("confirmed genuinely empty OCR field can be saved",()=>{
  assert.equal(benchmarkCaseCanSave(draft),true);
  assert.equal(benchmarkCaseCanSave({...draft,reference:"Text"}),true);
});
test("image and every confirmation remain mandatory, even for empty fields",()=>{
  for(const key of ["confirmRealScan","confirmPrivacy","confirmReference","image","prompt","criterion"])assert.equal(benchmarkCaseCanSave({...draft,[key]:false}),false);
  assert.equal(benchmarkCaseCanSave({...draft,reference:undefined}),false);
  assert.equal(benchmarkCaseCanSave(draft,{disabled:true}),false);
  assert.equal(benchmarkCaseCanSave({...draft,task:"chat",image:"",confirmReference:false}),true);
});
