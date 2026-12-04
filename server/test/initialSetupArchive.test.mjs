import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runInitialSetup } from "../utils/initialsetup.mjs";
import { onInitialSetup } from "../utils/initialSetupHooks.mjs";

test("Initialsetup: Archivierungsfehler lässt bestehende Dateien und Bilder unangetastet", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"einfo-initial-"));
  const off = onInitialSetup(() => { throw new Error("Archiv nicht verfügbar"); }, {critical:true,phase:"before"});
  try {
    await fs.mkdir(path.join(root,"initial"));
    await fs.mkdir(path.join(root,"Einsatz"));
    await fs.writeFile(path.join(root,"Lage_log.csv"),"altes Log");
    await fs.writeFile(path.join(root,"protocol.json"),"[]");
    await fs.writeFile(path.join(root,"Einsatz","bild.jpg"),"bild");
    await assert.rejects(runInitialSetup({dataDir:root}),/Archiv nicht verfügbar/);
    assert.equal(await fs.readFile(path.join(root,"Lage_log.csv"),"utf8"),"altes Log");
    assert.equal(await fs.readFile(path.join(root,"protocol.json"),"utf8"),"[]");
    assert.equal(await fs.readFile(path.join(root,"Einsatz","bild.jpg"),"utf8"),"bild");
  } finally { off(); await fs.rm(root,{recursive:true,force:true}); }
});

test("Initialsetup: Archivierung sieht altes Log, verwaltete Dateien bleiben danach erhalten", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),"einfo-initial-"));
  const base = path.join(root,"server","data");
  const off = onInitialSetup(async ({dataDir,managedFiles}) => {
    assert.equal(await fs.readFile(path.join(dataDir,"Lage_log.csv"),"utf8"),"altes Log");
    await fs.writeFile(path.join(dataDir,"Lage_log.csv"),"neuer Header");
    await fs.writeFile(path.join(dataDir,"board.json"),'{"columns":{}}');
    for (const name of ["Lage_log.csv","board.json"]) managedFiles.add(path.relative(dataDir,path.join(dataDir,name)).toLowerCase());
  }, {critical:true,phase:"before"});
  try {
    await fs.mkdir(path.join(base,"initial"),{recursive:true});
    await fs.mkdir(path.join(base,"archive"));
    await fs.mkdir(path.join(base,"backups"));
    await fs.writeFile(path.join(base,"Lage_log.csv"),"altes Log");
    await fs.writeFile(path.join(base,"initial","Lage_log.csv"),"falscher Header");
    await fs.writeFile(path.join(base,"initial","board.json"),"falsches Board");
    await fs.writeFile(path.join(base,"archive","alt.csv"),"Archiv");
    await fs.writeFile(path.join(base,"backups","alt.csv"),"Sicherung");
    t.mock.method(globalThis,"fetch",async()=>({ok:true}));
    await runInitialSetup({dataDir:base,preserveStabStatus:true});
    assert.equal(await fs.readFile(path.join(base,"Lage_log.csv"),"utf8"),"neuer Header");
    assert.equal(await fs.readFile(path.join(base,"board.json"),"utf8"),'{"columns":{}}');
    assert.equal(await fs.readFile(path.join(base,"archive","alt.csv"),"utf8"),"Archiv");
    assert.equal(await fs.readFile(path.join(base,"backups","alt.csv"),"utf8"),"Sicherung");
  } finally { t.mock.restoreAll(); off(); await fs.rm(root,{recursive:true,force:true}); }
});

test("Initialsetup kopiert keine Altvorlagen bereits umgestellter Config-Module",async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-initial-config-"));
  try{
    await fs.mkdir(path.join(root,"initial"),{recursive:true});
    await fs.writeFile(path.join(root,"initial","auto-import.json"),'{"enabled":true}');
    await fs.writeFile(path.join(root,"initial","types.json"),'["alt"]');
    await fs.writeFile(path.join(root,"initial","speech.json"),'{}');
    await fs.writeFile(path.join(root,"initial","pegel.json"),'{}');
    await fs.mkdir(path.join(root,"initial","uploads"));
    await fs.writeFile(path.join(root,"initial","uploads","pegel.json"),'{}');
    await fs.writeFile(path.join(root,"initial","protocol.json"),'[]');
    await runInitialSetup({dataDir:root});
    await assert.rejects(fs.access(path.join(root,"auto-import.json")),{code:"ENOENT"});
    await assert.rejects(fs.access(path.join(root,"types.json")),{code:"ENOENT"});
    await assert.rejects(fs.access(path.join(root,"speech.json")),{code:"ENOENT"});
    await assert.rejects(fs.access(path.join(root,"pegel.json")),{code:"ENOENT"});
    assert.equal(await fs.readFile(path.join(root,"uploads","pegel.json"),"utf8"),"{}");
    assert.equal(await fs.readFile(path.join(root,"protocol.json"),"utf8"),"[]");
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
