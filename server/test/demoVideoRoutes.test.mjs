import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import {fileURLToPath} from "node:url";
import {createDemoVideoRoutes,listDemoVideos,loadCatalog,titleFromName,DEFAULT_CATALOG} from "../routes/demoVideoRoutes.mjs";

const CATALOG=path.join(path.dirname(fileURLToPath(import.meta.url)),"..","..","docs","video-hilfe","katalog.json");

async function fixture(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"demo-videos-"));
  await fs.mkdir(path.join(dir,"meldewege"));
  await fs.writeFile(path.join(dir,"01-anmeldung.mp4"),Buffer.alloc(1000,1));
  await fs.writeFile(path.join(dir,"01-anmeldung.vtt"),"WEBVTT\n");
  await fs.writeFile(path.join(dir,"16-neues-thema.mp4"),Buffer.alloc(10));
  await fs.writeFile(path.join(dir,"README.md"),"x");
  for(const name of ["Meldestelle-Ausgang-LtStb-ohne-computer","Stabsstelle-Ausgang-LtStb-ohne-computer","Meldestelle-Eingang-LtStb-mit-computer","Stabsstelle-Ausgang-Direkt-Email-computer"])
    await fs.writeFile(path.join(dir,"meldewege",name+".mp4"),Buffer.alloc(10));
  await fs.writeFile(path.join(dir,"meldewege","Meldestelle-Eingang-LtStb-mit-computer.jpg"),Buffer.alloc(20,2));
  await fs.writeFile(path.join(dir,"geheim.txt"),"nicht ausliefern");
  return dir;
}
async function serve(dir,{authed=true}={}){
  const app=express();
  const requireAuth=(_q,res,next)=>authed?next():res.status(401).end();
  app.use("/api",createDemoVideoRoutes({requireAuth,videoDir:dir,catalogPath:CATALOG}));
  const server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});
  const base=`http://127.0.0.1:${server.address().port}`;
  return {base,close:()=>new Promise(r=>server.close(r))};
}

test("Auswahlfenster: drei Meldeweg-Reihen in Katalogreihenfolge, danach Einführung",async()=>{
  const dir=await fixture();
  const list=await listDemoVideos(dir,{catalog:await loadCatalog(CATALOG)});
  assert.deepEqual(list.map(v=>v.id),["meldewege/Meldestelle-Eingang-LtStb-mit-computer",
    "meldewege/Stabsstelle-Ausgang-LtStb-ohne-computer","meldewege/Meldestelle-Ausgang-LtStb-ohne-computer",
    "meldewege/Stabsstelle-Ausgang-Direkt-Email-computer","einfuehrung/01-anmeldung","einfuehrung/16-neues-thema"]);
  assert.deepEqual([...new Set(list.map(v=>v.groupLabel))],["Meldeweg, wenn der Leiter des Stabes mit Computer arbeitet",
    "Meldeweg, wenn der Leiter des Stabes ohne Computer arbeitet","Direkte Kommunikation durch Stabsstelle","Einführung"]);
  assert.equal(list[0].title,"Meldestelle: Eingang");
  assert.equal(list[1].title,"Stabsstelle: Ausgang");
  assert.equal(list[3].title,"Stabsstelle: Ausgang per E-Mail");
  assert.equal(list[0].poster,"/api/demo-videos/meldewege/Meldestelle-Eingang-LtStb-mit-computer.jpg");
  assert.equal(list[1].poster,null);
  assert.equal(list[4].title,"Anmeldung");
  assert.equal(list[4].subtitles,"/api/demo-videos/einfuehrung/01-anmeldung.vtt");
  assert.equal(list[5].subtitles,null);
  assert.equal(list[5].title,"Neues Thema");
  assert.equal(titleFromName("04-kraefte"),"Kräfte");
});

test("Katalog: jede Datei hat eine Gruppe; Kartentitel ohne Papier/digital; Schreibweise Stabsstelle",async()=>{
  const catalog=JSON.parse(await fs.readFile(CATALOG,"utf8"));
  const groups=new Set(catalog.gruppen.map(g=>g.id));
  assert.deepEqual(catalog.gruppen.map(g=>g.titel),DEFAULT_CATALOG.gruppen.map(g=>g.titel));
  const counts={};
  for(const e of [...catalog.themen,...catalog.meldewege]){
    assert.ok(groups.has(e.gruppe),e.datei);
    counts[e.gruppe]=(counts[e.gruppe]||0)+1;
    assert.doesNotMatch(e.kartentitel,/Papier|digital|Stabspostfach/i,e.datei);
    assert.doesNotMatch(e.titel,/Papier/,e.datei);
  }
  assert.deepEqual(counts,{"meldeweg-mit-computer":3,"meldeweg-ohne-computer":3,"direkt":1,"einfuehrung":15});
  // Rückfall-Katalog der Route entspricht dem versionierten Katalog.
  for(const key of ["themen","meldewege"])
    assert.deepEqual(catalog[key].map(e=>[e.datei,e.kartentitel,e.gruppe]),DEFAULT_CATALOG[key].map(e=>[e.datei,e.kartentitel,e.gruppe]));
});

test("unlesbarer Katalog fällt auf die eingebaute Gliederung zurück",async()=>{
  assert.equal(await loadCatalog(path.join(os.tmpdir(),"fehlt-"+Date.now()+".json")),DEFAULT_CATALOG);
});

test("fehlender Videoordner liefert leere Liste",async()=>{
  assert.deepEqual(await listDemoVideos(path.join(os.tmpdir(),"gibt-es-nicht-"+Date.now())),[]);
});

test("Auslieferung mit Range, nur angemeldet und ohne Pfadausbruch",async()=>{
  const dir=await fixture();
  const {base,close}=await serve(dir);
  try{
    const list=await (await fetch(base+"/api/demo-videos")).json();
    assert.equal(list.videos.length,6);
    const poster=await fetch(base+"/api/demo-videos/meldewege/Meldestelle-Eingang-LtStb-mit-computer.jpg");
    assert.equal(poster.status,200);
    assert.match(poster.headers.get("content-type"),/image\/jpeg/);
    const ranged=await fetch(base+"/api/demo-videos/einfuehrung/01-anmeldung.mp4",{headers:{Range:"bytes=0-99"}});
    assert.equal(ranged.status,206);
    assert.equal((await ranged.arrayBuffer()).byteLength,100);
    assert.match(ranged.headers.get("content-type"),/video\/mp4/);
    assert.equal((await fetch(base+"/api/demo-videos/meldewege/Meldestelle-Eingang-LtStb-mit-computer.mp4")).status,200);
    const vtt=await fetch(base+"/api/demo-videos/einfuehrung/01-anmeldung.vtt");
    assert.match(vtt.headers.get("content-type"),/text\/vtt/);
    for(const bad of ["/api/demo-videos/einfuehrung/geheim.txt","/api/demo-videos/einfuehrung/..%2Fgeheim.mp4",
      "/api/demo-videos/fremd/01-anmeldung.mp4","/api/demo-videos/meldeweg-mit-computer/Meldestelle-Eingang-LtStb-mit-computer.mp4","/api/demo-videos/einfuehrung/geheim.jpg","/api/demo-videos/einfuehrung/fehlt.mp4"]){
      assert.equal((await fetch(base+bad)).status,404,bad);
    }
  }finally{await close();}
  const anon=await serve(dir,{authed:false});
  try{
    assert.equal((await fetch(anon.base+"/api/demo-videos")).status,401);
    assert.equal((await fetch(anon.base+"/api/demo-videos/einfuehrung/01-anmeldung.mp4")).status,401);
  }finally{await anon.close();}
});
