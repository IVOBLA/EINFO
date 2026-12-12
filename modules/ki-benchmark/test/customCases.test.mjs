import test from "node:test";
import assert from "node:assert/strict";
import {createCustomCaseService} from "../customCases.mjs";
const input={task:"chat",prompt:"Test",criterion:"Fachlich prüfen",expectedFacts:["S3"]};
const image="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jsk0AAAAASUVORK5CYII=";
function fixture(){
  const calls=[];
  const repository={insertCustomCase:async args=>calls.push(args),replaceCustomCase:async args=>calls.push(args),setCustomCaseEnabled:async args=>calls.push(args),listCustomCases:async()=>[]};
  return {calls,service:createCustomCaseService({repository,authorize:async actor=>actor==="admin"})};
}
test("custom cases require administrator and editing creates a separate immutable version",async()=>{
  const {calls,service}=fixture();
  await assert.rejects(service.add({actor:"other",input}),{status:403});
  assert.equal(calls.length,0);
  const first=await service.add({actor:"admin",input});
  const edited=await service.edit({actor:"admin",id:first.id,expectedVersion:first.version,input:{...input,prompt:"Changed"}});
  assert.notEqual(first.id,edited.id);assert.notEqual(first.version,edited.version);
  assert.equal(calls[1].definition.previousId,first.id);assert.equal(calls[0].definition.prompt,"Test");
});
test("manual OCR reference approval is bound to the authenticated actor and actual image",async()=>{
  const {service,calls}=fixture();
  const scan={...input,task:"scan",reference:"Meldung",image,confirmRealScan:true,confirmPrivacy:true,confirmReference:true,review:{reviewerId:"forged"}};
  await assert.rejects(service.add({actor:"admin",input:{...scan,confirmReference:false}}),/Bestätigung/);
  await service.add({actor:"admin",input:scan});
  assert.equal(calls[0].definition.review.reviewerId,"admin");
  assert.match(calls[0].definition.review.imageSha256,/^[a-f0-9]{64}$/);
});
