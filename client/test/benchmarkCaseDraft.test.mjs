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

test("Nur bekannte verfügbare Module öffnen den Katalog, deaktivierte bleiben umschaltbar",async()=>{
  const {benchmarkAdminState}=await import("../src/components/benchmarkCaseDraft.js");
  for(const value of [undefined,null,"","unknown","unavailable","disabled"])assert.equal(benchmarkAdminState(value).visible,false);
  assert.equal(benchmarkAdminState("disabled").configurable,true);
  assert.equal(benchmarkAdminState("unavailable").configurable,false);
  assert.equal(benchmarkAdminState("available").visible,true);
  assert.equal(benchmarkAdminState("legacy").visible,true);
  assert.equal(benchmarkAdminState("legacy").configurable,false);
});
test("Die Auswahl erzeugt nur die beabsichtigte Parameterreihe und lässt das produktive Modell unberührt",async()=>{
  const {benchmarkSweeps,benchmarkSweep}=await import("../src/components/benchmarkCaseDraft.js");
  assert.deepEqual(benchmarkSweep("baseline"),{});
  for(const key of Object.keys(benchmarkSweeps).filter(k=>k!=="baseline")){
    const {profileChoices}=benchmarkSweep(key);
    assert.deepEqual(Object.keys(profileChoices).filter(k=>profileChoices[k].length),[key]);
    assert.ok(Array.isArray(profileChoices.temperature)&&Array.isArray(profileChoices.contexts));
  }
  assert.deepEqual(benchmarkSweep("gpuLayers").profileChoices.gpuLayers,[null,10,20,30]);
  assert.throws(()=>benchmarkSweep("__proto__"));
});
