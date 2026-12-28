// Übungssimulation gegen eine echte Core-Datenbank mit den echten ESAS-Befehlen. Nur gegen die
// Wegwerf-Instanz der CI: Das Schema verlangt den festen Namen. Gibt es die Datenbank schon, bricht der Test ab.
import test,{after,before} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {applyDatabaseMigrations} from "../db/schema.mjs";
import {migrationsForRole} from "../db/migrations.mjs";
import {createOperationalDomain} from "../services/operationalDomain.mjs";
import {createOperationalScenarioRun,nearestUnit} from "../services/operationalScenarioRun.mjs";
import {createOperationalProtocolIntake} from "../services/operationalProtocolIntake.mjs";
import {createOperationalProtocolCommands} from "../services/operationalProtocolCommands.mjs";
import {createOperationalBoardCommands} from "../services/operationalBoardCommands.mjs";

const skip=process.env.EINFO_DB_INTEGRATION!=="1",DB="einfo_core";
const seed=async name=>JSON.parse(await fs.readFile(new URL("../db/seeds/"+name,import.meta.url),"utf8"));
const template=await seed("scenarios/hochwasser_feldkirchen.json"),standorte=await seed("group_locations.json");
const vehicles=(await seed("vehicles.json")).filter(v=>["FF Feldkirchen","FF Tschwarzen","FF Sirnitz"].includes(v.ort));
const admin={id:"1",label:"Admin",roles:["ADMIN"]},who=r=>({id:"user-"+r,label:"Test "+r,username:r.toLowerCase(),roles:[r]});
let erstellt=false,dataDir,pool,domain,intake,commands,board,online=[],scope,uhr=Date.parse("2026-12-28T08:00:00Z"),modell=null;
const dienst=(options={})=>createOperationalScenarioRun({domain,getOnlineRoles:async()=>online,loadGroupLocations:async()=>standorte,clock:()=>new Date(uhr),...options});
let lauf;
const mitAdmin=async work=>{const c=new pg.Client();await c.connect();try{return await work(c);}finally{await c.end();}};

before(async()=>{
  if(skip)return;
  await mitAdmin(c=>c.query(`CREATE DATABASE ${DB} TEMPLATE template0`));erstellt=true;
  const owner=new pg.Client({database:DB});await owner.connect();
  try{await applyDatabaseMigrations(owner,{role:"core",installationId:randomUUID(),migrations:migrationsForRole("core")});}finally{await owner.end();}
  pool=new pg.Pool({database:DB,max:8});
  const transaction=async work=>{
    const c=await pool.connect();
    try{await c.query("BEGIN");const value=await work(c);await c.query("COMMIT");return value;}
    catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
  };
  dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-uebung-"));domain=createOperationalDomain({transaction,dataDir});
  const isPrimaryOnline=async ids=>ids.some(r=>online.includes(r)),getDefaultDueMinutes=async()=>30;
  intake=createOperationalProtocolIntake({domain,getDefaultDueMinutes});commands=createOperationalProtocolCommands({domain,getDefaultDueMinutes,isPrimaryOnline});
  board=createOperationalBoardCommands({domain});lauf=dienst();
});
after(async()=>{await pool?.end();if(dataDir)await fs.rm(dataDir,{recursive:true,force:true});if(erstellt)await mitAdmin(c=>c.query(`DROP DATABASE ${DB}`));});

async function neu(rollen,vorlage=template){
  let state=await domain.lifecycle.read();const id=randomUUID(),sid="scenario_"+id;
  if(state.active){await domain.lifecycle.end({id:state.scenario_id,generation:state.generation,actor:admin});state=await domain.lifecycle.read();}
  const receipt=await domain.initialSetup.resetAndStart({requestId:id,expectedScope:{id:state.scenario_id,generation:state.generation},newWorkspace:{id:sid,title:"Übung",stab:"BFKDO"},
    actor:admin,templates:vehicles,start:{generation:id,exercise:true,eventType:null,initialSituation:"Übung",weather:null}});
  scope={id:sid,generation:receipt.new_generation};online=rollen;modell=null;await lauf.start({scope,template:vorlage});
}
async function sende(rolle,text,{bestaetigt=true,an="Bauhof"}={}){
  const {nr}=await intake.create({scope,actor:who(rolle),actorRole:rolle,requestKey:"req-"+randomUUID(),confirmDuplicate:true,payload:{datum:"2026-12-28",zeit:"09:00",infoTyp:"Auftrag",
    anvon:an,information:text,ergehtAn:[an],uebermittlungsart:{aus:true,kanalNr:"Funk"},massnahmen:[]}});
  if(bestaetigt){await commands.edit({scope,nr,actor:who("LTSTB"),payload:{otherRecipientConfirmation:{confirmed:true}}});await commands.release({scope,nr,actor:who("LTSTB")});}
  return nr;
}
// Wie im Betrieb: erst die unklaren Texte beurteilen lassen, dann der Schritt.
async function step(){
  uhr+=300000;
  const urteile=[];for(const f of await lauf.unclear())urteile.push({nr:f.nr,revision:f.revision,antwort:modell?await modell(f):null});
  return lauf.step({scope,urteile});
}
const bis=async m=>{let r;do r=await step();while(!r.beendet&&!r.pausiert&&!r.angehalten&&r.minute<m);return r;};
const lies=fn=>domain.snapshot((_s,r)=>fn(r),{readOnly:true}),stand=()=>lauf.read(),protokoll=()=>lies(r=>r.protocolEntries());
const karten=async()=>Object.entries((await lies(r=>r.board())).columns).flatMap(([spalte,c])=>c.items.map(i=>({...i,spalte}))),titel=async()=>(await karten()).map(k=>k.content);
const aufgaben=async rolle=>(await lies(r=>r.taskBoards({roleIds:[rolle]})))[rolle].items.map(a=>[a.title,a.status]);
const voll=["LTSTB","S2","S3","S4"],damm="Bitte 200 Sandsäcke zur Tiebelbrücke liefern.";
const vorrat=t=>Object.fromEntries(t.drehbuch.ressourcen.map(r=>[r.id,r.menge]));
const simuliert=async()=>(await protokoll()).filter(e=>e.uebermittlungsart.aus&&e.uebermittlungsart.kanalNr==="CHATBOT");
// Der angemeldete LtStb gibt die Aufträge der unbesetzten Stellen frei.
const genehmige=async()=>{for(const e of await simuliert())if(!e.otherRecipientConfirmation?.confirmed&&!e.discarded){
  await commands.edit({scope,nr:e.nr,actor:who("LTSTB"),payload:{otherRecipientConfirmation:{confirmed:true}}});await commands.release({scope,nr:e.nr,actor:who("LTSTB")});}};
const pruefe=(name,fn)=>test(name,{skip},fn);

pruefe("rechtzeitig gehandelt: ganze Übung, Antworten mit Bezug und Zahlen aus dem Vorrat",async()=>{
  await neu(voll);await bis(5);
  const a=await sende("S4","Bitte 250 Sandsäcke zur Tiebelbrücke liefern.");await bis(20);
  await sende("S3","Altenheim Sonnenschein sofort evakuieren",{an:"Rotes Kreuz"});await bis(40);
  await sende("S4","Notstrom für das Pumpwerk organisieren, ein Aggregat genügt.",{an:"KELAG"});
  const end=await bis(999);assert.deepEqual([end.beendet,end.minute],[true,90]);
  assert.deepEqual((await titel()).sort(),["Kellerüberflutung Hauptplatz 5","Straßenüberflutung B94"]);
  const p=await protokoll(),antwort=p.find(e=>e.meta?.bezugNr===a);
  assert.equal(p.find(e=>e.nr===a).rueckmeldung1,"answered");
  assert.deepEqual([antwort.information,antwort.anvon,antwort.ergehtAn,antwort.infoTyp,antwort.uebermittlungsart.ein,antwort.uebermittlungsart.aus],
    ["250 Sandsäcke für Tiebelbrücke, 10.-Oktober-Straße bestätigt, Eintreffen in 10 Minuten.","GEM",["S4"],"Rueckmeldung",true,false]);
  assert.deepEqual(p.map(e=>e.nr).sort((x,y)=>x-y),p.map((_,i)=>i+1),"Geschäftszahlen lückenlos");
  assert.deepEqual(Object.values((await stand()).state.gefahren).map(g=>g.status),["entspannt","entspannt","entspannt"]);
  assert.deepEqual(await step(),{beendet:true});
});
pruefe("nichts getan: Einsatzstellen aus dem Drehbuch kommen auf das Board",async()=>{await neu(voll);await bis(999);assert.equal((await titel()).length,8);});
pruefe("unbestätigt wirkt nicht, nach der Bestätigung schon; mit Meldestelle erst nach „Erledigt“; verworfen nie",async()=>{
  const bestand=async()=>(await stand()).state.bestand.sandsaecke;
  await neu(voll);await bis(5);let nr=await sende("S4",damm,{bestaetigt:false});await bis(15);assert.equal(await bestand(),500);
  await commands.edit({scope,nr,actor:who("LTSTB"),payload:{otherRecipientConfirmation:{confirmed:true}}});await commands.release({scope,nr,actor:who("LTSTB")});await bis(20);assert.equal(await bestand(),300);
  await neu([...voll,"MS"]);await bis(5);nr=await sende("S4",damm);await bis(10);assert.equal(await bestand(),500);
  await commands.finalize({scope,nr,actor:who("MS")});await bis(15);assert.equal(await bestand(),300);
  await neu(voll);await bis(5);nr=await sende("S4",damm,{bestaetigt:false});
  await commands.discard({scope,nr,actor:who("LTSTB"),reason:"Test"});await bis(30);assert.equal(await bestand(),500);
});
pruefe("LtStb nicht angemeldet: Simulation bestätigt, aber nie eine gerade geöffnete Meldung",async()=>{
  await neu(["S2","S3","S4"]);await bis(5);const nr=await sende("S4",damm,{bestaetigt:false});
  await commands.acquire({scope,nr,actor:who("S4")});
  await bis(10);assert.equal((await stand()).state.bestand.sandsaecke,500);
  await commands.release({scope,nr,actor:who("S4")});await bis(15);
  assert.deepEqual([(await protokoll()).find(e=>e.nr===nr).otherRecipientConfirmation.by,(await stand()).state.bestand.sandsaecke],["Simulation",300]);
  // Auch eine schon bestätigte Meldung wirkt nicht, solange jemand sie bearbeitet (Codex).
  online=voll;const zweite=await sende("S4","Bitte 100 Sandsäcke zur Tiebelbrücke liefern.");await commands.acquire({scope,nr:zweite,actor:who("S4")});
  await step();assert.equal((await stand()).state.bestand.sandsaecke,300);
  await commands.release({scope,nr:zweite,actor:who("S4")});await step();assert.equal((await stand()).state.bestand.sandsaecke,200);
});
pruefe("keine Stabsstelle angemeldet: kein Schritt, nichts wird geschrieben, danach geht es weiter",async()=>{
  await neu(voll);await bis(10);const vorher=await stand(),p=(await protokoll()).length;
  for(const rollen of [[],["MS"],["ADMIN"]]){online=rollen;for(let i=0;i<3;i++)assert.deepEqual(await step(),{pausiert:true});assert.equal((await lauf.status()).wartetAufRollen,true);}
  assert.deepEqual(await stand(),vorher);assert.equal((await protokoll()).length,p);
  online=["S4"];assert.equal((await step()).minute,15);
  await neu([]);assert.deepEqual(await step(),{pausiert:true});assert.equal((await titel()).length,0);
});
pruefe("anhalten übersteht einen Neustart; danach fortsetzen oder neu starten",async()=>{
  await neu(voll);await bis(20);await lauf.halt({scope,angehalten:true});
  const neuerProzess=dienst();assert.deepEqual(await neuerProzess.step({scope}),{angehalten:true});
  assert.deepEqual((({laeuft,angehalten,minute})=>({laeuft,angehalten,minute}))(await neuerProzess.status()),{laeuft:false,angehalten:true,minute:20});
  await neuerProzess.halt({scope,angehalten:false});await assert.rejects(neuerProzess.start({scope,template}),/läuft bereits/);
  const r=await neuerProzess.step({scope});assert.deepEqual([r.minute,r.einsatzstellen],[25,["damm-sickert"]]);
  await neuerProzess.halt({scope,angehalten:true});await neuerProzess.start({scope,template});assert.equal((await stand()).state.minute,0);
});
pruefe("neue Übung im selben Arbeitsbereich: Meldungen der vorigen wirken nicht (Codex)",async()=>{
  await neu(voll);await bis(5);await sende("S4","Bitte 250 Sandsäcke zur Tiebelbrücke liefern.");await bis(10);
  const spaet=await sende("S4","Bitte 100 Sandsäcke zur Tiebelbrücke liefern.",{bestaetigt:false});
  await lauf.halt({scope,beenden:true});await lauf.start({scope,template});
  online=["S2","S3","S4"];const r=await bis(10),z=(await stand()).state;
  assert.equal(r.minute,10);assert.equal(z.bestand.sandsaecke,vorrat(template).sandsaecke);assert.deepEqual([z.lieferungen,z.verarbeitet],[[],[]]);
  assert.notEqual((await protokoll()).find(e=>e.nr===spaet).otherRecipientConfirmation?.confirmed,true);
  const nr=await sende("S4","Bitte 200 Sandsäcke zur Tiebelbrücke liefern.");await step();assert.deepEqual((await stand()).state.verarbeitet,[nr]);
});
pruefe("Meldung an eine besetzte Stabsstelle veranlasst außen nichts, an eine unbesetzte schon (Codex)",async()=>{
  await neu(voll);await bis(5);
  const intern=await sende("S2",damm,{an:"S4",bestaetigt:false});await step();
  assert.deepEqual((await stand()).state.verarbeitet,[]);assert.equal((await protokoll()).some(e=>e.meta?.bezugNr===intern),false);
  await sende("S4",damm);await step();assert.equal((await stand()).state.verarbeitet.length,1);
  await neu(["LTSTB","S2","S3"]);await bis(5);const nr=await sende("S2",damm,{an:"S4",bestaetigt:false});await step();
  assert.deepEqual((await stand()).state.verarbeitet,[nr]);
});
pruefe("Anforderung und Ergänzung im selben Schritt: geliefert, ohne Sprachmodell; fremder Auftrag ergänzt nichts (Codex)",async()=>{
  await neu(voll);await bis(5);modell=async()=>assert.fail("Modell gefragt");
  await sende("S4","Bitte Sandsäcke zur Tiebelbrücke liefern.");await sende("S3","Bitte Pumpen zum Hauptplatz schicken.");await sende("S4","200 Stück");await step();
  let z=(await stand()).state;assert.equal(z.bestand.sandsaecke,300);assert.deepEqual(z.offen.map(o=>[o.rolle,o.ziel]),[["S3","r:pumpen"]]);assert.equal(z.verarbeitet.length,3);
  modell=null;await sende("S3","Bitte 3 Hubschrauber entsenden");await step();z=(await stand()).state;
  assert.deepEqual([z.bestand.pumpen,z.offen.length],[vorrat(template).pumpen,1]);
});
pruefe("Ausgang vom Papier, erfasst durch die Meldestelle: wirkt für die Stelle im Absenderfeld, sonst für den LtStb (Codex)",async()=>{
  const erfasse=async(anvon,ergehtAnText)=>{
    const {nr}=await intake.create({scope,actor:who("MS"),actorRole:"MS",requestKey:"req-"+randomUUID(),confirmDuplicate:true,payload:{datum:"2026-12-28",zeit:"09:00",infoTyp:"Auftrag",anvon,information:damm,ergehtAn:["LtStb"],ergehtAnText,uebermittlungsart:{aus:true,kanalNr:"Telefon"},massnahmen:[]}});
    await commands.edit({scope,nr,actor:who("LTSTB"),payload:{otherRecipientConfirmation:{confirmed:true}}});await commands.release({scope,nr,actor:who("LTSTB")});return nr;};
  for(const [anvon,an,rolle] of [["S4","Bauhof","S4"],["Bauhof","","LTSTB"]]){
    await neu([...voll,"MS"]);await bis(5);const nr=await erfasse(anvon,an);await step();assert.equal((await stand()).state.bestand.sandsaecke,500);
    await commands.finalize({scope,nr,actor:who("MS")});await step();assert.equal((await stand()).state.bestand.sandsaecke,300,anvon);
    assert.deepEqual((await protokoll()).find(e=>e.meta?.bezugNr===nr).ergehtAn,[rolle]);
  }
});
pruefe("LtStb ändert den Auftrag einer unbesetzten Stelle: es gilt sein Text (Codex)",async()=>{
  const lauf1=async text=>{
    await neu(["LTSTB"]);let e;do{await step();e=(await simuliert()).find(x=>/Sandsäcke/.test(x.information));}while(!e);
    await commands.edit({scope,nr:e.nr,actor:who("LTSTB"),payload:{information:text(e.information),otherRecipientConfirmation:{confirmed:true}}});await commands.release({scope,nr:e.nr,actor:who("LTSTB")});await step();
    const z=(await stand()).state,m=Object.values(z.gefahren).map(g=>g.massnahmen["damm-sichern"]).find(Boolean);return [z.bestand.sandsaecke,z.lieferungen.map(l=>l.ort),m?.wirksam_min!=null];};
  assert.deepEqual(await lauf1(()=>"Bitte nur 100 Sandsäcke zum Hauptplatz liefern."),[400,["hauptplatz"],false]);
  assert.deepEqual(await lauf1(t=>t+" Dringend!"),[300,["tiebelbruecke"],true]);
  assert.deepEqual(await lauf1(()=>"Es werden keine Sandsäcke benötigt."),[500,[],false]);
});
pruefe("Status und unklare Meldungen kommen mit der einen offenen Core-Verbindung aus (Codex)",async()=>{
  await neu(voll);await bis(5);await sende("S4","Wie geht es dem Weltfrieden?");
  const lauf2=createOperationalScenarioRun({domain:{snapshot:()=>assert.fail("zweite Verbindung")},getOnlineRoles:async()=>online});
  const [status,unklar]=await domain.snapshot(async(state,read)=>[await lauf2.status({state,read}),await lauf2.unclear({state,read})],{readOnly:true});
  assert.equal(status.minute,5);assert.equal(unklar.length,1);
});
pruefe("gleichzeitige Schritte: je Prozess genau einer, über Prozesse nie derselbe doppelt",async()=>{
  await neu(voll);await bis(5);let r=await Promise.allSettled([1,2,3].map(()=>lauf.step({scope})));
  assert.equal(r.filter(x=>x.status==="fulfilled").length,1);assert.equal((await stand()).state.minute,10);
  const v=await stand();r=await Promise.allSettled([dienst(),dienst(),dienst()].map(d=>d.step({scope})));const n=await stand(),ok=r.filter(x=>x.status==="fulfilled").length;
  assert.deepEqual([n.step-v.step,n.state.minute-v.state.minute],[ok,5*ok]);
});
pruefe("Abbruch mitten im Schritt: alles wird zurückgerollt",async()=>{
  await neu(["LTSTB"]);await bis(5);const vorher=[await stand(),await karten(),(await protokoll()).length,await aufgaben("S4")];
  const kaputt=dienst({domain:{...domain,atomic:(o,fn)=>domain.atomic(o,(tx,s)=>fn({...tx,simulation:{...tx.simulation,step:async()=>{throw Error("Ausfall");}}},s))}});
  await assert.rejects(kaputt.step({scope}),/Ausfall/);
  assert.deepEqual([await stand(),await karten(),(await protokoll()).length,await aufgaben("S4")],vorher);
});
pruefe("unbesetzte Stellen: Aufgabe mit Statuswechseln nacheinander, nächstgelegene Einheit, Status der Einsatzstellen",async()=>{
  await neu(["LTSTB"]);const verlauf=[];let r;
  do{r=await step();await genehmige();verlauf.push((await aufgaben("S4")).find(a=>a[0].startsWith("Damm"))?.[1]);
    const k=await karten();if(r.minute>=5&&!r.beendet)assert.ok(k.some(x=>x.spalte==="in-bearbeitung"),"Minute "+r.minute);
  }while(!r.beendet);
  assert.deepEqual([...new Set(verlauf)],["Neu","In Bearbeitung","Erledigt"]);
  assert.deepEqual((await aufgaben("S3")).map(a=>a[1]),["Erledigt"]);assert.equal((await aufgaben("S4")).length,2);
  const k=await karten();assert.equal(k.length,2,"keine Eskalation, wenn niemand etwas versäumen kann");
  assert.deepEqual(k.map(x=>x.spalte).sort(),["erledigt","in-bearbeitung"]);
  // Erste Zuteilung am Hauptplatz: eine Einheit der FF Feldkirchen, nicht aus Sirnitz.
  const erste=await lies(x=>x.operationalJournalRows()),zu=erste.filter(x=>x.family==="unit"&&x.action==="transfer"&&x.snapshot.to);
  assert.ok(zu.length>=2);assert.equal(zu.every(x=>!x.entity_id.includes("Sirnitz")),true);
});
pruefe("Auftrag einer unbesetzten Stelle: wirkt erst mit Freigabe des LtStb, verworfen nie, ohne LtStb von selbst (Codex)",async()=>{
  const bestand=async()=>(await stand()).state.bestand.sandsaecke;
  await neu(["LTSTB"]);await bis(20);let auftraege=await simuliert();assert.equal(auftraege.length,1);assert.equal(await bestand(),500);
  await genehmige();await step();assert.equal(await bestand(),300);await step();assert.equal(await bestand(),300,"nur einmal");
  await neu(["LTSTB"]);await bis(15);[{nr:auftraege}]=await simuliert();await commands.discard({scope,nr:auftraege,actor:who("LTSTB"),reason:"Nicht nötig"});
  await bis(60);assert.equal(await bestand(),500);assert.ok((await titel()).some(t=>t.startsWith("Damm")||t.includes("Tiebeldamm")));
  await neu(["S2"]);await bis(20);assert.equal(await bestand(),300);assert.equal((await simuliert())[0].otherRecipientConfirmation.by,"Simulation");
  await bis(999);assert.equal((await titel()).length,2);
});
pruefe("besetzte Stellen: Aufgaben, Einheiten und Status bleiben beim Menschen",async()=>{
  await neu(voll);await bis(30);
  assert.deepEqual([await aufgaben("S4"),await aufgaben("S3")],[[],[]]);
  assert.ok((await karten()).every(k=>k.spalte==="neu"&&!k.assignedVehicles?.length));
});
pruefe("Stelle meldet sich mitten in der Übung an: Die Simulation ändert ihre Aufgabe nicht mehr",async()=>{
  await neu(["LTSTB"]);await bis(5);assert.deepEqual((await aufgaben("S4")).map(a=>a[1]),["Neu"]);
  online=["LTSTB","S4"];await bis(20);assert.deepEqual((await aufgaben("S4")).filter(a=>a[0].startsWith("Damm")).map(a=>a[1]),["Neu"]);
});
pruefe("Maßnahme durch zugeteilte Fahrzeuge",async()=>{
  const v=structuredClone(template),m=v.drehbuch.gefahren[0].massnahmen[0];for(const k of ["ressource","menge_min","ort"])delete m[k];m.einheiten={einsatzstelle:"keller-hauptplatz",anzahl:1};
  await neu(voll,v);await bis(5);
  await board.assign({scope,actor:who("S3"),id:(await stand()).state.einsatzstellen["keller-hauptplatz"],payload:{vehicleId:vehicles[0].id}});
  await bis(30);assert.equal((await stand()).state.gefahren.tiebeldamm.status,"entspannt");
});
pruefe("unklarer Text: Urteil des Modells zählt nur als exaktes JSON und löst nie eine Maßnahme aus",async()=>{
  await neu(voll);await bis(5);const text="Verpflegung für 60 Personen um 12 Uhr anliefern.";
  let nr=await sende("S4",text);assert.deepEqual((await lauf.unclear()).map(f=>f.nr),[nr]);
  // Ohne Urteil bleibt die Meldung bis zum nächsten Schritt liegen.
  await lauf.step({scope});assert.equal((await stand()).state.verarbeitet.includes(nr),false);
  modell=()=>'{"absicht":"auftrag","ziel":"m:altenheim-evakuieren"}';await step();
  assert.match((await protokoll()).find(e=>e.meta?.bezugNr===nr).information,/Anliegen ist aufgenommen/);
  assert.equal((await stand()).state.gefahren.altenheim.massnahmen["altenheim-evakuieren"],undefined);
  nr=await sende("S4",text+" Danke im Voraus.");modell=()=>'Gerne! {"absicht":';const r=await step();
  assert.deepEqual(r.verworfen.map(x=>x.nr),[nr]);assert.equal((await stand()).state.verarbeitet.includes(nr),true);
});
pruefe("Szenario ohne oder mit ungültigem Drehbuch startet nicht",async()=>{
  await neu(voll);await lauf.halt({scope,angehalten:true});const v=structuredClone(template);v.drehbuch.gefahren[0].extra=1;
  await assert.rejects(lauf.start({scope,template:v}),/Unzulässiges Feld extra/);delete v.drehbuch;await assert.rejects(lauf.start({scope,template:v}),/kein Drehbuch/);
});
test("nächstgelegene Einheit: frei, verfügbar, Fahrzeugposition vor Standort, größere Mannschaft bei gleicher Entfernung",()=>{
  const e=(unit_id,x={})=>({unit_id,organization_label:"FF A",effective_available:true,incident_id:null,origin:"template",crew:2,...x}),orte={"FF A":{lat:46.72,lon:14.09},"FF B":{lat:46.9,lon:14.3}},ziel={latitude:46.72,longitude:14.09};
  const name=(units,z=ziel)=>nearestUnit(units,orte,z)?.unit_id??null;
  assert.equal(name([e("1"),e("2",{crew:9}),e("3",{organization_label:"FF B",crew:20})]),"2");
  assert.equal(name([e("1",{incident_id:"x"}),e("2",{effective_available:false}),e("3",{origin:"clone"}),e("4",{organization_label:"FF B"})]),"4");
  assert.equal(name([e("1"),e("2",{organization_label:"FF B",latitude:46.7201,longitude:14.0901,crew:9}),e("3",{latitude:47,longitude:15})]),"1");
  assert.equal(name([e("1",{organization_label:"unbekannt"})]),null);assert.equal(name([e("1")],{latitude:null,longitude:null}),null);
});
