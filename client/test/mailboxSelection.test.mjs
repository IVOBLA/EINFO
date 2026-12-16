import test from "node:test";
import assert from "node:assert/strict";
import {mailDeletionPrompt,toggleMailSelection,visibleMailboxes} from "../src/utils/mailboxSelection.mjs";

test("Shift selects and deselects ranges in the displayed order without clearing hidden selections",()=>{
  const visibleIds=["newest","middle","oldest"];
  const first=new Set(["hidden"]);
  const selected=toggleMailSelection(first,visibleIds,{id:"oldest",anchor:null,checked:true,shift:false});
  assert.deepEqual(selected,new Set(["hidden","oldest"]));
  assert.deepEqual(toggleMailSelection(selected,visibleIds,{id:"newest",anchor:"oldest",checked:true,shift:true}),
    new Set(["hidden","oldest","middle","newest"]));
  assert.deepEqual(toggleMailSelection(new Set(["hidden",...visibleIds]),visibleIds,
    {id:"oldest",anchor:"newest",checked:false,shift:true}),first);
});

test("Shift falls back to one message if the prior anchor disappeared from the search",()=>{
  const result=toggleMailSelection(new Set(["hidden"]),["a","b"],{id:"b",anchor:"hidden",checked:true,shift:true});
  assert.deepEqual(result,new Set(["hidden","b"]));
});

test("destructive prompts contain the confirmed count and explicitly name the folder and role for delete all",()=>{
  assert.match(mailDeletionPrompt({all:true,role:"S2",folder:"sent",count:217}),/Alle 217 E-Mails.*„Gesendet“.*„S2“/);
  assert.match(mailDeletionPrompt({all:true,role:"MS",folder:"inbox",count:1}),/Alle 1 E-Mail.*„Eingang“.*„MS“[\s\S]*Mailserver/);
  assert.match(mailDeletionPrompt({all:false,folder:"inbox",count:3}),/3 E-Mails aus der Auswahl/);
});

test("S5 workplace exposes only its own authorized mailbox",()=>{
  const boxes=[{role:"S1"},{role:"s5"},{role:"S6"}];
  assert.deepEqual(visibleMailboxes(boxes,"S5"),[boxes[1]]);
  assert.deepEqual(visibleMailboxes([boxes[0]],"S5"),[]);
  assert.equal(visibleMailboxes(boxes,null),boxes);
});
