import express from "express";
import fs from "node:fs/promises";
import path from "node:path";

// Schulungsvideos für die Auswahl beim Start im Demomodus.
// Quelle ist ausschließlich der versionierte Ordner docs/video-hilfe/videos
// (zwei Gruppen: Einführung und Meldewege). Es wird nur ausgeliefert, was im
// Katalog steht UND tatsächlich als Datei existiert – kein freier Pfadzugriff.

// Reihenfolge = Anzeige im Auswahlfenster: Meldewege zuerst (Vorgabe des Anwenders 10.12.2026).
const GROUPS=[
  {id:"meldewege",label:"Meldewege der Meldestelle",dir:"meldewege"},
  {id:"einfuehrung",label:"Einführung",dir:""},
];

const TITLES={
  "01-anmeldung":"Anmeldung",
  "02-einsatzstellen":"Einsatzstellen",
  "03-abschnitte":"Abschnitte",
  "04-kraefte":"Kräfte",
  "05-meldestelle":"Meldestelle",
  "06-scan":"Scan von Meldezetteln",
  "07-sprache":"Spracheingabe",
  "08-aufgaben":"Aufgaben",
  "09-lagekarte":"Lagekarte",
  "10-wetter-pegel":"Wetter und Pegel",
  "11-protokolle":"Protokolle",
  "12-postfach":"Postfach",
  "13-dateiablage":"Dateiablage",
  "14-kontakte":"Kontakte",
  "15-stabsuebung":"Stabsübung",
  "Meldestelle-Eingang-LtStb-ohne-computer":"Meldestelle: Eingang – Papierbestätigung",
  "Meldestelle-Eingang-LtStb-mit-computer":"Meldestelle: Eingang – digital",
  "Stabsstelle-Ausgang-LtStb-ohne-computer":"Stabsstelle: Ausgang – Papierbestätigung",
  "Stabsstelle-Ausgang-LtStb-mit-computer":"Stabsstelle: Ausgang – digital",
  "Meldestelle-Ausgang-LtStb-ohne-computer":"Meldestelle: Ausgang – Papierbestätigung",
  "Meldestelle-Ausgang-LtStb-mit-computer":"Meldestelle: Ausgang – digital",
  "Stabsstelle-Ausgang-Direkt-Email-computer":"Stabspostfach: Ausgang – direkt kommuniziert",
};

// Groß-/Kleinbuchstaben erlaubt (Meldewege: "Meldestelle-Eingang-LtStb-mit-computer"); kein Punkt/Schrägstrich.
const NAME_RE=/^[A-Za-z0-9][A-Za-z0-9-]{0,80}$/;
// Reihenfolge wie im Katalog (TITLES); unbekannte Dateien danach alphabetisch.
const ORDER=new Map(Object.keys(TITLES).map((name,i)=>[name,i]));
const byCatalog=(a,b)=>(ORDER.get(a.slice(0,-4))??Infinity)-(ORDER.get(b.slice(0,-4))??Infinity)||a.localeCompare(b);

// Fallback für neue Dateien ohne Katalogeintrag: "16-neues-thema" → "Neues Thema".
export function titleFromName(name){
  if(TITLES[name])return TITLES[name];
  const words=name.replace(/^\d+-/,"").split("-").filter(Boolean);
  return words.map(w=>w[0].toUpperCase()+w.slice(1)).join(" ")||name;
}

export async function listDemoVideos(videoDir){
  const result=[];
  for(const group of GROUPS){
    let files=[];
    try{files=await fs.readdir(path.join(videoDir,group.dir));}catch{continue;}
    const names=new Set(files);
    for(const file of files.filter(f=>f.endsWith(".mp4")).sort(byCatalog)){
      const name=file.slice(0,-4);
      if(!NAME_RE.test(name))continue;
      const base=`/api/demo-videos/${group.id}/${name}`;
      result.push({
        id:`${group.id}/${name}`,group:group.id,groupLabel:group.label,
        title:titleFromName(name),video:`${base}.mp4`,
        subtitles:names.has(`${name}.vtt`)?`${base}.vtt`:null,
      });
    }
  }
  return result;
}

export function createDemoVideoRoutes({requireAuth,videoDir}){
  const router=express.Router();
  router.get("/demo-videos",requireAuth,async(_req,res)=>{
    try{
      res.set("Cache-Control","no-store");
      res.json({videos:await listDemoVideos(videoDir)});
    }catch(error){
      res.status(500).json({error:error?.message||"Videoliste nicht lesbar"});
    }
  });
  router.get("/demo-videos/:group/:file",requireAuth,(req,res)=>{
    const group=GROUPS.find(g=>g.id===req.params.group);
    const match=/^(.+)\.(mp4|vtt)$/.exec(req.params.file||"");
    if(!group||!match||!NAME_RE.test(match[1]))return res.status(404).end();
    const root=path.resolve(videoDir,group.dir);
    // sendFile unterstützt HTTP-Range: der Browser lädt für die Vorschau nur
    // die Metadaten und den benötigten Ausschnitt, nicht die ganze Datei.
    res.sendFile(`${match[1]}.${match[2]}`,{
      root,dotfiles:"deny",maxAge:"1h",
      headers:{"Content-Type":match[2]==="vtt"?"text/vtt; charset=utf-8":"video/mp4"},
    },error=>{if(error&&!res.headersSent)res.status(error.status||404).end();});
  });
  return router;
}
