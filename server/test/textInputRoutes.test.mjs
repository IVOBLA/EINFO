import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import {
  createTextInputService, createTextInputRoutes, sanitizeTextInputConfig, WORDLIST_FILE,
} from "../routes/textInputRoutes.js";
import { addCounts, filterCounts, filterWords } from "../../script/build_wordlist.mjs";
import { buildIndex, suggestWords } from "../../client/src/utils/wordlist.js";

async function serve(confDir) {
  let config=sanitizeTextInputConfig({});
  const service = createTextInputService({ confDir,configStore:{
    async get(){return structuredClone(config);},
    async update(fn){config=fn(structuredClone(config));return structuredClone(config);},
  } });
  await service.loadConfig();
  const app = express();
  app.use("/api/textinput", createTextInputRoutes({ service }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  return { service, server, url: `http://127.0.0.1:${server.address().port}/api/textinput` };
}

test("Konfiguration: Standard an, ungültige Sprache -> de-AT", () => {
  const c = sanitizeTextInputConfig({ spellcheck: { lang: "x; rm -rf" } });
  assert.equal(c.wordlist.enabled, true);
  assert.equal(c.spellcheck.enabled, true);
  assert.equal(c.spellcheck.lang, "de-AT");
  assert.equal(sanitizeTextInputConfig({ wordlist: { enabled: false } }).wordlist.enabled, false);
});

test("Ohne Wortliste: Vorschläge inaktiv, Rechtschreibung aktiv", async () => {
  const confDir = fs.mkdtempSync(path.join(os.tmpdir(), "ti-"));
  const { server, url } = await serve(confDir);
  try {
    const j = await (await fetch(`${url}/config`)).json();
    assert.equal(j.wordlist, false);
    assert.equal(j.spellcheck, true);
    assert.equal(j.lang, "de-AT");
    assert.equal((await fetch(`${url}/wordlist`)).status, 404);
  } finally { server.close(); }
});

test("Mit Wortliste: Version, Auslieferung mit Cache-Header, 304 und Abschalten", async () => {
  const confDir = fs.mkdtempSync(path.join(os.tmpdir(), "ti-"));
  fs.writeFileSync(path.join(confDir, WORDLIST_FILE), "# Quelle: Test\nHalle\nhalten\nHaltestelle\n");
  const { service, server, url } = await serve(confDir);
  try {
    const c = await (await fetch(`${url}/config`)).json();
    assert.equal(c.wordlist, true);
    assert.ok(c.wordlistVersion);
    const r = await fetch(`${url}/wordlist?v=${c.wordlistVersion}`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("cache-control"), /immutable/);
    assert.match(await r.text(), /Haltestelle/);
    const r304 = await fetch(`${url}/wordlist`, { headers: { "If-None-Match": r.headers.get("etag") } });
    assert.equal(r304.status, 304);

    await service.saveConfig({ wordlist: { enabled: false }, spellcheck: { enabled: false } });
    const off = await (await fetch(`${url}/config`)).json();
    assert.equal(off.wordlist, false);
    assert.equal(off.spellcheck, false);
    assert.equal((await fetch(`${url}/wordlist`)).status, 404);
  } finally { server.close(); }
});

test("Config-Ausfall: keine Wortliste oder Ersatzfreigabe",async()=>{
  const confDir=fs.mkdtempSync(path.join(os.tmpdir(),"ti-unavailable-"));
  fs.writeFileSync(path.join(confDir,WORDLIST_FILE),"Geheimwort");
  const service=createTextInputService({confDir,configStore:{
    async get(){throw Object.assign(Error("Config nicht verfügbar"),{status:503});},
    async update(){throw Error("not expected");},
  }});
  const app=express();
  app.use("/api/textinput",createTextInputRoutes({service}));
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const http=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  try{
    for(const name of ["config","wordlist"]){
      const r=await fetch("http://127.0.0.1:"+http.address().port+"/api/textinput/"+name);
      assert.equal(r.status,503);assert.doesNotMatch(await r.text(),/Geheimwort/);
    }
  }finally{await new Promise(resolve=>http.close(resolve));fs.rmSync(confDir,{recursive:true,force:true});}
});

test("build_wordlist: Leipzig-Format filtern und nach Häufigkeit sortieren", () => {
  const src = [
    "1\t.\t900000", "101\tder\t500000", "102\tFeuerwehr\t4000", "103\tJänner\t3000",
    "104\tBezirkshauptmannschaft\t800", "105\tCOVID-19\t700", "106\tBEKANNTGABE\t600",
    "107\twww.orf.at\t500", "108\tLandesstraße\t900", "109\tSelten\t2", "110\tFeuerwehr\t10",
  ].join("\n");
  assert.deepEqual(filterWords(src, { minFreq: 3 }),
    ["Feuerwehr", "Jänner", "Landesstraße", "Bezirkshauptmannschaft"]);
});

test("build_wordlist: mehrere Korpora addieren, zusammengeklebte Wörter verwerfen", () => {
  const counts = addCounts("1\tJänner\t10\n2\tJanuar\t12\n3\tKärntenDamit\t50");
  addCounts("1\tJänner\t10\n2\tHochwasser\t5", counts);
  assert.deepEqual(filterCounts(counts), ["Jänner", "Januar", "Hochwasser"]);
});

test("Wortvorschläge: ab 3 Zeichen, Hauptwörter zuerst bei Großschreibung, ohne Duplikate", () => {
  const idx = buildIndex(["halten", "Halle", "Haltung", "Hall", "hochwertige", "Hochwasser"]);
  assert.deepEqual(suggestWords(idx, "Ha"), []);
  assert.deepEqual(suggestWords(idx, "Hal"), ["Halle", "Haltung", "Halten"]);
  assert.deepEqual(suggestWords(idx, "hal"), ["halten", "Halle", "Haltung"]);
  assert.deepEqual(suggestWords(idx, "Hochw"), ["Hochwasser", "Hochwertige"]);
  assert.deepEqual(suggestWords(idx, "hal", 6, new Set(["Halle"])), ["halten", "Haltung"]);
});
