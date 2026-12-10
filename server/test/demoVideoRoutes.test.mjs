import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import {createDemoVideoRoutes,listDemoVideos,titleFromName} from "../routes/demoVideoRoutes.mjs";

async function fixture(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"demo-videos-"));
  await fs.mkdir(path.join(dir,"meldewege"));
  await fs.writeFile(path.join(dir,"01-anmeldung.mp4"),Buffer.alloc(1000,1));
  await fs.writeFile(path.join(dir,"01-anmeldung.vtt"),"WEBVTT\n");
  await fs.writeFile(path.join(dir,"16-neues-thema.mp4"),Buffer.alloc(10));
  await fs.writeFile(path.join(dir,"README.md"),"x");
  for(const name of ["Meldestelle-Ausgang-LtStb-ohne-computer","Stabsstelle-Ausgang-LtStb-ohne-computer","Meldestelle-Eingang-LtStb-mit-computer"])
    await fs.writeFile(path.join(dir,"meldewege",name+".mp4"),Buffer.alloc(10));
  await fs.writeFile(path.join(dir,"geheim.txt"),"nicht ausliefern");
  return dir;
}
async function serve(dir,{authed=true}={}){
  const app=express();
  const requireAuth=(_q,res,next)=>authed?next():res.status(401).end();
  app.use("/api",createDemoVideoRoutes({requireAuth,videoDir:dir}));
  const server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});
  const base=`http://127.0.0.1:${server.address().port}`;
  return {base,close:()=>new Promise(r=>server.close(r))};
}

test("Katalog listet nur MP4 beider Gruppen mit Titel und Untertitel",async()=>{
  const dir=await fixture();
  const list=await listDemoVideos(dir);
  // Meldewege in Katalogreihenfolge, nicht alphabetisch (sprechende Namen ohne Nummer)
  // Meldewege zuerst, in Katalogreihenfolge (nicht alphabetisch; sprechende Namen ohne Nummer)
  assert.deepEqual(list.map(v=>v.id),["meldewege/Meldestelle-Eingang-LtStb-mit-computer","meldewege/Stabsstelle-Ausgang-LtStb-ohne-computer",
    "meldewege/Meldestelle-Ausgang-LtStb-ohne-computer","einfuehrung/01-anmeldung","einfuehrung/16-neues-thema"]);
  assert.equal(list[0].title,"Meldestelle: Eingang – digital");
  assert.equal(list[3].title,"Anmeldung");
  assert.equal(list[3].subtitles,"/api/demo-videos/einfuehrung/01-anmeldung.vtt");
  assert.equal(list[4].subtitles,null);
  assert.equal(list[4].title,"Neues Thema");
  assert.equal(titleFromName("04-kraefte"),"Kräfte");
});

test("fehlender Videoordner liefert leere Liste",async()=>{
  assert.deepEqual(await listDemoVideos(path.join(os.tmpdir(),"gibt-es-nicht-"+Date.now())),[]);
});

test("Auslieferung mit Range, nur angemeldet und ohne Pfadausbruch",async()=>{
  const dir=await fixture();
  const {base,close}=await serve(dir);
  try{
    const list=await (await fetch(base+"/api/demo-videos")).json();
    assert.equal(list.videos.length,5);
    const ranged=await fetch(base+"/api/demo-videos/einfuehrung/01-anmeldung.mp4",{headers:{Range:"bytes=0-99"}});
    assert.equal(ranged.status,206);
    assert.equal((await ranged.arrayBuffer()).byteLength,100);
    assert.match(ranged.headers.get("content-type"),/video\/mp4/);
    assert.equal((await fetch(base+"/api/demo-videos/meldewege/Meldestelle-Eingang-LtStb-mit-computer.mp4")).status,200);
    const vtt=await fetch(base+"/api/demo-videos/einfuehrung/01-anmeldung.vtt");
    assert.match(vtt.headers.get("content-type"),/text\/vtt/);
    for(const bad of ["/api/demo-videos/einfuehrung/geheim.txt","/api/demo-videos/einfuehrung/..%2Fgeheim.mp4",
      "/api/demo-videos/fremd/01-anmeldung.mp4","/api/demo-videos/einfuehrung/fehlt.mp4"]){
      assert.equal((await fetch(base+bad)).status,404,bad);
    }
  }finally{await close();}
  const anon=await serve(dir,{authed:false});
  try{
    assert.equal((await fetch(anon.base+"/api/demo-videos")).status,401);
    assert.equal((await fetch(anon.base+"/api/demo-videos/einfuehrung/01-anmeldung.mp4")).status,401);
  }finally{await anon.close();}
});
