import test from "node:test";
import assert from "node:assert/strict";
import { buildPrintSheetList, createPrintCopiesStore, sanitizePrintCopiesConfig } from "../utils/printCopiesConfig.mjs";

const opts = { archiveLabel: "Archiv", extraCopies: 1 };

test("automatisch: je Empfänger ein Blatt + Archiv (wie bisher)", () => {
  assert.deepEqual(buildPrintSheetList(["S1", "S3"], { mode: "auto" }, opts), ["S1", "S3", "Archiv"]);
});

test("fix: auffüllen mit leeren Exemplaren, Archiv zuletzt", () => {
  assert.deepEqual(buildPrintSheetList(["S1"], { mode: "fixed", fixedCopies: 4 }, opts), ["S1", "", "", "Archiv"]);
});

test("fix: mehr Empfänger als Exemplare -> kürzen, Archiv bleibt", () => {
  assert.deepEqual(buildPrintSheetList(["S1", "S2", "S3"], { mode: "fixed", fixedCopies: 2 }, opts), ["S1", "Archiv"]);
  assert.deepEqual(buildPrintSheetList(["S1", "S2"], { mode: "fixed", fixedCopies: 1 }, opts), ["S1"]);
});

test("sanitize: Grenzen und Standard", () => {
  assert.deepEqual(sanitizePrintCopiesConfig({}), { mode: "auto", fixedCopies: 3 });
  assert.deepEqual(sanitizePrintCopiesConfig({ mode: "fixed", fixedCopies: 99 }), { mode: "fixed", fixedCopies: 20 });
  assert.deepEqual(sanitizePrintCopiesConfig({ mode: "fixed", fixedCopies: 0 }), { mode: "fixed", fixedCopies: 1 });
});

test("Store: speichern und laden, keine Dateifallbacks", async () => {
  let value={mode:"auto",fixedCopies:3};
  const store=createPrintCopiesStore({store:{
    get:async()=>value,
    update:async(transform,actor)=>{assert.equal(actor,42);return value=transform(value);},
  }});
  assert.deepEqual(await store.load(),{mode:"auto",fixedCopies:3});
  await store.save({mode:"fixed",fixedCopies:"5"},42);
  assert.deepEqual(await store.load(),{mode:"fixed",fixedCopies:5});
  const down=createPrintCopiesStore({store:{get:async()=>{throw Object.assign(Error("DB down"),{status:503});}}});
  await assert.rejects(down.load(),{status:503});
});

test("Druckanzahl-API: numerischer Admin, Autorisierung und 503 bei Ausfall",async t=>{
  const {default:express}=await import("express");
  const {createAdminPrintCopiesRoutes}=await import("../routes/printCopiesRoutes.js");
  let value={mode:"auto",fixedCopies:3},down=false;
  const store={
    load:async()=>{if(down)throw Object.assign(Error("timeout"),{code:"EINFO_DATABASE_UNAVAILABLE"});return value;},
    save:async(input,actor)=>{assert.equal(actor,42);if(down)throw Object.assign(Error("timeout"),{code:"EINFO_DATABASE_UNAVAILABLE"});return value=sanitizePrintCopiesConfig(input);},
  };
  const app=express();
  app.use((req,_res,next)=>{req.user={id:42,roles:[req.get("x-role")||"S3"]};next();});
  app.use("/copies",createAdminPrintCopiesRoutes({store}));
  const server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url="http://127.0.0.1:"+server.address().port+"/copies";
  const put=role=>fetch(url,{method:"PUT",headers:{"Content-Type":"application/json","x-role":role},body:JSON.stringify({mode:"fixed",fixedCopies:5})});
  assert.equal((await put("S3")).status,403);
  const saved=await put("Admin");
  assert.equal(saved.status,200);assert.deepEqual((await saved.json()).config,{mode:"fixed",fixedCopies:5});
  down=true;
  assert.equal((await fetch(url,{headers:{"x-role":"Admin"}})).status,503);
  assert.equal((await put("Admin")).status,503);
});
