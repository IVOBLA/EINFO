import express from "express";
import fs from "node:fs/promises";
import path from "node:path";

// Schulungsvideos für die Auswahl beim Start im Demomodus.
// Quelle ist ausschließlich der versionierte Ordner docs/video-hilfe/videos
// (Unterordner meldewege/ für die Meldewegfilme). Es wird nur ausgeliefert, was
// tatsächlich als Datei existiert – kein freier Pfadzugriff.
//
// Gruppen, Überschriften, Reihenfolge und Kartentitel stehen im Katalog
// (docs/video-hilfe/katalog.json: "gruppen", je Video "gruppe" und "kartentitel"),
// nicht im Dateinamen. Vorgabe des Anwenders 11.12.2026: drei Meldeweg-Reihen,
// danach Einführung.

// Ablageordner (Teil der URL, bleibt stabil, unabhängig von der Anzeige-Gruppe).
const DIRS={meldewege:"meldewege",einfuehrung:""};

// Rückfall, falls der Katalog fehlt oder unlesbar ist (gleicher Inhalt wie katalog.json).
export const DEFAULT_CATALOG={
  gruppen:[
    {id:"meldeweg-mit-computer",titel:"Meldeweg, wenn der Leiter des Stabes mit Computer arbeitet"},
    {id:"meldeweg-ohne-computer",titel:"Meldeweg, wenn der Leiter des Stabes ohne Computer arbeitet"},
    {id:"direkt",titel:"Direkte Kommunikation durch Stabsstelle"},
    {id:"einfuehrung",titel:"Einführung"},
  ],
  themen:[
    ["01-anmeldung","Anmeldung"],["02-einsatzstellen","Einsatzstellen"],["03-abschnitte","Abschnitte"],
    ["04-kraefte","Kräfte"],["05-meldestelle","Meldestelle"],["06-scan","Scan von Meldezetteln"],
    ["07-sprache","Spracheingabe"],["08-aufgaben","Aufgaben"],["09-lagekarte","Lagekarte"],
    ["10-wetter-pegel","Wetter und Pegel"],["11-protokolle","Protokolle"],["12-postfach","Postfach"],
    ["13-dateiablage","Dateiablage"],["14-kontakte","Kontakte"],["15-stabsuebung","Stabsübung"],
    ["16-stabsuebung-ohne-computer","Stabsübung (Leiter ohne Computer)"],
  ].map(([datei,kartentitel])=>({datei,kartentitel,gruppe:"einfuehrung"})),
  meldewege:[
    ["Meldestelle-Eingang-LtStb-mit-computer","Meldestelle: Eingang","meldeweg-mit-computer"],
    ["Stabsstelle-Ausgang-LtStb-mit-computer","Stabsstelle: Ausgang","meldeweg-mit-computer"],
    ["Meldestelle-Ausgang-LtStb-mit-computer","Meldestelle: Ausgang","meldeweg-mit-computer"],
    ["Meldestelle-Eingang-LtStb-ohne-computer","Meldestelle: Eingang","meldeweg-ohne-computer"],
    ["Stabsstelle-Ausgang-LtStb-ohne-computer","Stabsstelle: Ausgang","meldeweg-ohne-computer"],
    ["Meldestelle-Ausgang-LtStb-ohne-computer","Meldestelle: Ausgang","meldeweg-ohne-computer"],
    ["Stabsstelle-Ausgang-Direkt-Email-computer","Stabsstelle: Ausgang per E-Mail","direkt"],
  ].map(([datei,kartentitel,gruppe])=>({datei,kartentitel,gruppe})),
};

// Groß-/Kleinbuchstaben erlaubt (Meldewege: "Meldestelle-Eingang-LtStb-mit-computer"); kein Punkt/Schrägstrich.
const NAME_RE=/^[A-Za-z0-9][A-Za-z0-9-]{0,80}$/;
const TYPES={mp4:"video/mp4",vtt:"text/vtt; charset=utf-8",jpg:"image/jpeg"};

// Fallback für neue Dateien ohne Katalogeintrag: "16-neues-thema" → "Neues Thema".
export function titleFromName(name,catalog=DEFAULT_CATALOG){
  const entry=[...(catalog.themen||[]),...(catalog.meldewege||[])].find(e=>e.datei===name);
  if(entry?.kartentitel)return entry.kartentitel;
  const words=name.replace(/^\d+-/,"").split("-").filter(Boolean);
  return words.map(w=>w[0].toUpperCase()+w.slice(1)).join(" ")||name;
}

export async function loadCatalog(catalogPath){
  if(!catalogPath)return DEFAULT_CATALOG;
  try{
    const data=JSON.parse(await fs.readFile(catalogPath,"utf8"));
    if(!Array.isArray(data?.gruppen)||!Array.isArray(data?.themen)||!Array.isArray(data?.meldewege))return DEFAULT_CATALOG;
    return data;
  }catch{return DEFAULT_CATALOG;}
}

async function filesIn(dir){
  try{return new Set(await fs.readdir(dir));}catch{return new Set();}
}

export async function listDemoVideos(videoDir,{catalog=DEFAULT_CATALOG}={}){
  const groups=catalog.gruppen;
  const known=new Set(groups.map(g=>g.id));
  const result=[];
  const seen=new Set();
  const add=(dirKey,names,entry,groupId)=>{
    const name=entry.datei;
    if(!NAME_RE.test(name)||!names.has(`${name}.mp4`)||seen.has(`${dirKey}/${name}`))return;
    seen.add(`${dirKey}/${name}`);
    const group=groups.find(g=>g.id===groupId);
    const base=`/api/demo-videos/${dirKey}/${name}`;
    result.push({
      id:`${dirKey}/${name}`,group:group.id,groupLabel:group.titel,
      title:entry.kartentitel||titleFromName(name,catalog),video:`${base}.mp4`,
      subtitles:names.has(`${name}.vtt`)?`${base}.vtt`:null,
      poster:names.has(`${name}.jpg`)?`${base}.jpg`:null,
    });
  };
  const sets={meldewege:await filesIn(path.join(videoDir,DIRS.meldewege)),einfuehrung:await filesIn(videoDir)};
  // Katalogeinträge je Gruppe in Katalogreihenfolge.
  for(const group of groups){
    for(const [dirKey,list] of [["meldewege",catalog.meldewege],["einfuehrung",catalog.themen]]){
      for(const entry of list){
        const groupId=known.has(entry.gruppe)?entry.gruppe:(dirKey==="meldewege"?groups[0].id:"einfuehrung");
        if(groupId===group.id)add(dirKey,sets[dirKey],entry,groupId);
      }
    }
  }
  // Dateien ohne Katalogeintrag: am Ende ihrer Ordnergruppe, alphabetisch.
  for(const [dirKey,names] of Object.entries(sets)){
    const fallback=dirKey==="einfuehrung"?"einfuehrung":groups.find(g=>g.id!=="einfuehrung")?.id;
    if(!known.has(fallback))continue;
    for(const file of [...names].filter(f=>f.endsWith(".mp4")).sort()){
      add(dirKey,names,{datei:file.slice(0,-4)},fallback);
    }
  }
  // Anzeige-Reihenfolge: Gruppen wie im Katalog, innerhalb der Gruppe wie eingefügt.
  const order=new Map(groups.map((g,i)=>[g.id,i]));
  return result.map((v,i)=>[v,i]).sort((a,b)=>order.get(a[0].group)-order.get(b[0].group)||a[1]-b[1]).map(([v])=>v);
}

export function createDemoVideoRoutes({requireAuth,videoDir,catalogPath}){
  const router=express.Router();
  router.get("/demo-videos",requireAuth,async(_req,res)=>{
    try{
      res.set("Cache-Control","no-store");
      res.json({videos:await listDemoVideos(videoDir,{catalog:await loadCatalog(catalogPath)})});
    }catch(error){
      res.status(500).json({error:error?.message||"Videoliste nicht lesbar"});
    }
  });
  router.get("/demo-videos/:dir/:file",requireAuth,(req,res)=>{
    const dir=Object.hasOwn(DIRS,req.params.dir)?DIRS[req.params.dir]:null;
    const match=/^(.+)\.(mp4|vtt|jpg)$/.exec(req.params.file||"");
    if(dir===null||!match||!NAME_RE.test(match[1]))return res.status(404).end();
    const root=path.resolve(videoDir,dir);
    // sendFile unterstützt HTTP-Range: der Browser lädt für die Vorschau nur
    // die Metadaten und den benötigten Ausschnitt, nicht die ganze Datei.
    res.sendFile(`${match[1]}.${match[2]}`,{
      root,dotfiles:"deny",maxAge:"1h",
      headers:{"Content-Type":TYPES[match[2]]},
    },error=>{if(error&&!res.headersSent)res.status(error.status||404).end();});
  });
  return router;
}
