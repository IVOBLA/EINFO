import test from "node:test";
import assert from "node:assert/strict";
import {defaultLayout,reconcileLayout,layoutCells} from "../utils/workplaceLayout.mjs";
import {MODULE_CATALOG} from "../utils/workplaceCatalog.mjs";
test("Standardanordnung S1 und S3 bleibt erhalten",()=>{
 assert.deepEqual(defaultLayout(["forces","sections","tasks","messages"],"forces",MODULE_CATALOG).items.map(x=>x.position),["left","right","left","right"]);
 assert.deepEqual(defaultLayout(["board","map","tasks","messages","etb"],"board",MODULE_CATALOG).items.map(x=>x.position),["full","left","right","left","right"]);
});
test("Volle Breite unterbricht Zeilen; rechte und linke Position bleiben eindeutig",()=>{
 const items=[{id:"a",position:"right"},{id:"b",position:"full"},{id:"c",position:"right"},{id:"d",position:"left"},{id:"e",position:"left"},{id:"f",position:"left"}];
 assert.deepEqual(layoutCells(items).map(x=>x.row),[1,2,3,3,4,5]);
});
test("Modulrechte und neue Module werden bei gespeichertem Layout berücksichtigt",()=>{
 const defaults=defaultLayout(["forces","tasks"],"forces",MODULE_CATALOG);
 assert.deepEqual(reconcileLayout({split:42,items:[{id:"sections",position:"left"},{id:"forces",position:"right"}]},defaults),{split:42,items:[{id:"forces",position:"right"},{id:"tasks",position:"left"}]});
});
