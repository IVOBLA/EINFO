import test from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {chooseTestTempBase} from "../scripts/runServerTests.mjs";

test("Sicherungstests verwenden einen festplattenbasierten Tempordner statt tmpfs",async()=>{
  for(const type of [0x01021994,0x858458f6]){
    assert.equal(await chooseTestTempBase({platform:"linux",temp:"ram",checkout:"disk",statfs:async p=>({type:p==="ram"?type:0xef53})}),"disk");
  }
  assert.equal(await chooseTestTempBase({platform:"linux",temp:"disk",checkout:"other",statfs:async()=>({type:0xef53})}),"disk");
  await assert.rejects(chooseTestTempBase({platform:"linux",temp:"ram",checkout:"ram2",statfs:async()=>({type:0x01021994})}),/festplattenbasiertes/);
  assert.equal(await chooseTestTempBase({platform:"win32",temp:"win",statfs:async()=>{throw Error("nicht aufgerufen");}}),"win");
});

test("Fallback liegt innerhalb des Repository-Checkouts",async()=>{
  const checkout=fileURLToPath(new URL("../../",import.meta.url));
  assert.equal(await chooseTestTempBase({platform:"linux",temp:"ram",statfs:async p=>({type:p==="ram"?0x01021994:0xef53})}),checkout);
});
