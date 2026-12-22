import test from "node:test";
import assert from "node:assert/strict";
import {crc32,deflateRawSync} from "node:zlib";
import {createRequire} from "node:module";
import {encodePng} from "../../../server/services/scan/imageOps.mjs";
import {createScanService} from "../../../server/services/scan/scanService.mjs";
import {createScanSheet,measureScanSheets,PRINT_CONTENT_WIDTH_PX} from "../../../server/services/scan/scanSheets.mjs";
import {recognizeInWorker} from "../../../server/services/scan/scanWork.mjs";
import {sheetHtml} from "../../../server/utils/protocolSheetHtml.mjs";
import {normalizeTaskConfig} from "../../../server/utils/llmTaskConfig.mjs";
import {readZip} from "../zipReader.mjs";
import {buildScanCases,parseReferenceCsv} from "../scanImport.mjs";
import {createCustomCaseService} from "../customCases.mjs";
import {countApprovedScanReferences} from "../ocrFixtures.mjs";
import {catalogCoverage} from "../catalog.mjs";
import {createExerciseManager} from "../exerciseManager.mjs";
import {createBenchmarkAdminRoutes} from "../adminRoutes.mjs";
import {inspectModels} from "../modelInventory.mjs";
import {reviewPackage} from "../reviewPackage.mjs";
import {compareRun} from "../runComparison.mjs";
import {buildRetryPlan} from "../retryPlan.mjs";
import {ollamaDouble,model} from "./support/knowledgeFixture.mjs";

// Entirely fictional sheets; nothing here is a real Meldezettel.
function zip(files,{store=false,flags=0x800}={}){
  const locals=[],central=[];let offset=0;
  for(const [name,content] of Object.entries(files)){
    const data=Buffer.from(content),packed=store?data:deflateRawSync(data),label=Buffer.from(name);
    const head=Buffer.alloc(30);head.writeUInt32LE(0x04034b50);head.writeUInt16LE(label.length,26);
    const dir=Buffer.alloc(46);dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(flags,8);dir.writeUInt16LE(store?0:8,10);
    dir.writeUInt32LE(crc32(data),16);dir.writeUInt32LE(packed.length,20);dir.writeUInt32LE(data.length,24);
    dir.writeUInt16LE(label.length,28);dir.writeUInt32LE(offset,42);
    locals.push(head,label,packed);central.push(dir,label);offset+=30+label.length+packed.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22),count=Object.keys(files).length;
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,directory,end]);
}
const crop=shade=>encodePng({w:40,h:20,data:new Uint8Array(800).fill(shade)});
const sheet=(kind,fields)=>({payload:{kind},fields:Object.fromEntries(Object.entries(fields).map(([key,[shade,empty=true]])=>[key,{type:"text",empty,crop:crop(shade)}]))});

test("ZIP: begrenzt, nur im Speicher, beschädigte und unzulässige Einträge abgelehnt",()=>{
  for(const store of [false,true])assert.equal(readZip(zip({"scans/a.png":"x"},{store})).get("scans/a.png").toString(),"x");
  assert.equal(readZip(zip({"__MACOSX/a":"x","scans/":""})).size,0);
  for(const bad of [Buffer.from("kein zip"),zip({"../a":"x"}),zip({"/a":"x"}),zip({a:"x"},{flags:1}),zip({a:"x"}).subarray(1)])
    assert.throws(()=>readZip(bad),{status:400});
  const corrupt=zip({a:"xyz"},{store:true});corrupt[31]^=1;
  assert.throws(()=>readZip(corrupt),/beschädigt/);
  assert.throws(()=>readZip(zip({a:"x".repeat(5000)}),{entries:9,entryBytes:100,totalBytes:1000}),/Größe/);
  // A forged size in the directory cannot trigger unbounded inflation.
  const forged=zip({a:"x".repeat(5000)}),at=forged.indexOf(Buffer.from([0x50,0x4b,1,2]));forged.writeUInt32LE(10,at+24);
  assert.throws(()=>readZip(forged),/beschädigt/);
});
test("solltext.csv: Strichpunkt, Anführungszeichen, Zeilenumbruch, UTF-8 und Windows-1252",()=>{
  const rows=parseReferenceCsv(Buffer.from("\ufeffDatei;Feld;Solltext\r\na.png;information;\"Zeile 1; mit \"\"Zitat\"\"\nZeile 2\"\r\n\r\na.png;zeit;\r\n"));
  assert.deepEqual(rows.map(r=>r.cells[2]),['Zeile 1; mit "Zitat"\nZeile 2',""]);
  assert.deepEqual(rows.map(r=>r.line),[2,5]);
  assert.equal(parseReferenceCsv(Buffer.from("datei;feld;solltext\na;zu;Stützpunkt","latin1"))[0].cells[2],"Stützpunkt");
  for(const bad of ["a;b\n","datei;feld;solltext\n","datei;feld;solltext\na;b;\"offen"])assert.throws(()=>parseReferenceCsv(Buffer.from(bad)),{status:400});
});
test("Import: ganze Blätter, mehrere Seiten, Fehlerliste ohne Solltexte und ohne Teilspeicherung",async()=>{
  const pages={a:[sheet("blank",{datum:[10],zeit:[20]})],b:[sheet("entry",{information:[30,false],kanal:[40]}),Object.assign(Error("Passmarken nicht gefunden"),{status:422})]};
  let prepared=0;
  const prepareSheet=async buffer=>{prepared++;return pages[buffer.toString()];};
  const build=csv=>buildScanCases({prepareSheet,archive:zip({"paket/scans/a.png":"a","paket/scans/b.pdf":"b","paket/solltext.csv":"datei;feld;solltext\n"+csv})});
  const {cases,sheets}=await build("a.png;datum;01.06.2026\nscans/A.PNG;zeit;\nb.pdf#1;kanal;Fiktivkanal\n");
  assert.equal(sheets,2);assert.equal(prepared,2);
  assert.deepEqual(cases.map(c=>[c.context.fieldKey,c.reference,c.context.scanFormat]),[["datum","01.06.2026","field-crop"],["zeit","","field-crop"],["kanal","Fiktivkanal","field-crop"]]);
  assert.doesNotMatch(JSON.stringify(cases.map(c=>c.prompt)),/a\.png|b\.pdf/);
  prepared=0;
  await assert.rejects(build("a.png;datum;GEHEIM\nfehlt.png;zeit;GEHEIM\na.png;unbekannt;GEHEIM\na.png;datum;GEHEIM\na.png;zeit;zu;viel\na.png;zu;GEHEIM\na.png;datum;1.6.26\n"),error=>{
    assert.deepEqual(error.details.map(d=>d.slice(0,7)),["Zeile 2","Zeile 3","Zeile 4","Zeile 5","Zeile 6","Zeile 7","Zeile 8"]);
    assert.doesNotMatch(JSON.stringify(error.details)+error.message,/GEHEIM/);return true;});
  assert.equal(prepared,0);
  await assert.rejects(build("b.pdf;information;x\nb.pdf#2;kanal;x\nb.pdf#3;kanal;x\na.png;kanal;x\n"),error=>{
    assert.match(error.details.join("|"),/bereits gedruckt.*Passmarken nicht gefunden.*Seite 3 nicht vorhanden.*nicht vorhanden/s);return true;});
  await assert.rejects(buildScanCases({archive:zip({"scans/a.png":"a","solltext.csv":"datei;feld;solltext\na.png;datum;01.06.2026"}),prepareSheet:async()=>{throw Object.assign(Error("ausgelastet"),{status:503});}}),{status:503});
});
function memory(){
  const rows=new Map();
  return {rows,listCustomCases:async()=>[...rows].map(([id,row])=>{const {image,...definition}=row.definition;return {id,enabled:row.enabled,definition};}),
    loadCustomCase:async id=>rows.has(id)?{id,...rows.get(id)}:null,
    importCustomCases:async({insert,replace})=>{for(const {id} of replace)rows.get(id).enabled=false;for(const {id,definition} of insert)rows.set(id,{enabled:true,definition});}};
}
test("wiederholter Import korrigiert Solltexte als Revision; Abdeckung zählt nur ausführbare Freigaben",async()=>{
  const repository=memory(),service=createCustomCaseService({repository,authorize:async()=>true});
  const input=(shade,reference,fieldKey="datum")=>({task:"scan",prompt:"p",criterion:"k",context:{scanFormat:"field-crop",fieldKey},image:crop(shade).toString("base64"),reference});
  await assert.rejects(service.importScans({actor:"a",cases:[input(1,"x")]}),{status:400});
  assert.deepEqual(await service.importScans({actor:"a",confirmed:true,cases:[input(1,"x"),input(2,"")]}),{imported:2,revised:0,unchanged:0});
  assert.deepEqual(await service.importScans({actor:"a",confirmed:true,cases:[input(1,"y"),input(2,""),input(3,"z")]}),{imported:1,revised:1,unchanged:1});
  assert.equal(countApprovedScanReferences(await repository.listCustomCases()),3);
  assert.equal(catalogCoverage({approvedScans:3}).find(r=>r.task==="scan").provided,3);
  const id=[...repository.rows.keys()].at(-1);
  repository.rows.get(id).definition.context={};
  assert.equal(countApprovedScanReferences(await repository.listCustomCases()),2);
});
test("Import-Route prüft Rechte, Master-Key und Bestätigung vor dem Upload",async()=>{
  const handlers=new Map(),router=Object.fromEntries(["get","post","put","patch","delete"].map(m=>[m,(p,fn)=>handlers.set(m+p,fn)]));
  let uploads=0,unlocked=true;
  createBenchmarkAdminRoutes({router,repository:{...memory(),isInstalled:async()=>true,settings:async()=>({})},hasAdmin:u=>u.role==="Admin",isUnlocked:()=>unlocked,
    uploadParser:(req,_res,next)=>{uploads++;req.body=zip({"scans/a.png":"a","solltext.csv":"datei;feld;solltext\na.png;"+(req.bad?"nein":"datum")+";01.06.2026"});next();},
    prepareSheet:async()=>[sheet("blank",{datum:[10]})]});
  const send=async fields=>{const out={status:200};const res={set(){},status(n){out.status=n;return this;},json(d){out.data=d;}};
    await handlers.get("post/scan-import")({user:{id:1,role:"Admin"},query:{confirmed:"real-scan,privacy,reference"},...fields},res,e=>{out.status=e.status;});return out;};
  assert.equal((await send({user:null})).status,401);
  assert.equal((await send({user:{id:2,role:"S1"}})).status,403);
  assert.equal((await send({query:{}})).status,400);
  unlocked=false;assert.equal((await send({})).status,423);unlocked=true;
  assert.equal(uploads,0);
  const rejected=await send({bad:true});
  assert.equal(rejected.status,400);assert.equal(rejected.data.details.length,1);
  assert.deepEqual((await send({})).data,{imported:1,revised:0,unchanged:0,sheets:1});
});
test("fiktives Leerformular: produktive Blattaufbereitung, Import, Laufgruppe Meldezettel-Scan und Auswertung",async t=>{
  let browser;
  const {default:puppeteer}=await import(createRequire(new URL("../../../server/package.json",import.meta.url)).resolve("puppeteer"));
  try{browser=await (puppeteer.default??puppeteer).launch({headless:true,args:["--no-sandbox"],executablePath:process.env.SCAN_TEST_CHROME||process.env.PUPPETEER_EXECUTABLE_PATH||undefined});}
  catch(error){return t.skip("Kein Browser für Puppeteer: "+error.message);}
  t.after(()=>browser.close());
  const page=await browser.newPage(),blank=await createScanSheet({kind:"blank"});
  await page.setViewport({width:PRINT_CONTENT_WIDTH_PX,height:1077,deviceScaleFactor:1});
  await page.setContent(sheetHtml({infoTyp:"__blank__"},"","blank",blank),{waitUntil:"load"});
  const layouts=new Map();
  await measureScanSheets(page,[blank],{item:{},recipients:[""],store:{save:async l=>layouts.set(l.sheetId,l),prune:async()=>0}});
  await page.evaluate(()=>{for(const [key,text] of [["datum","01.06.2026"],["information","Fiktiver Keller überflutet"]]){
    const span=document.createElement("span");span.textContent=text;span.style.cssText="font:italic 15px cursive;color:#1a237e";document.querySelector(`[data-scan="${key}"]`).append(span);}
    document.body.style.margin="23px";});
  await page.setViewport({width:794,height:1123,deviceScaleFactor:300/96});
  const scan=Buffer.from(await page.screenshot({type:"png"}));
  let released=0;
  const service=createScanService({configStore:{},inbox:new Proxy({},{get:()=>assert.fail}),layoutStore:{load:async id=>layouts.get(id)??null},
    getScope:assert.fail,readEntry:assert.fail,recognize:recognizeInWorker,beginScan:()=>()=>{released++;}});
  const {cases}=await buildScanCases({prepareSheet:service.prepareSheet,archive:zip({"scans/blatt.png":scan,
    "solltext.csv":"datei;feld;solltext\nblatt.png;datum;01.06.2026\nblatt.png;information;Fiktiver Keller überflutet\nblatt.png;kanal;\n"})});
  assert.equal(cases.length,3);assert.equal(released,1);
  assert.match((await service.prepareSheet(crop(255)))[0].message,/Passmarken/);

  const store=memory(),custom=createCustomCaseService({repository:store,authorize:async()=>true});
  await custom.importScans({actor:"a",confirmed:true,cases});
  const ollama=await ollamaDouble(t,{capabilities:["completion","vision"],reply:body=>/TT\.MM\.JJJJ/.test(JSON.stringify(body.messages))?"1.6.2026":"Fiktiver Keller überflutet"});
  const configuration=normalizeTaskConfig({tasks:{scan:{model:model.name}}});
  let run,rows=[],held=false;
  const repository={...store,settings:async()=>({enabled:true}),
    create:async data=>{rows=[];run=JSON.parse(JSON.stringify({...data,catalog_version:data.catalogVersion,status:"queued",nextIndex:0}));},
    load:async()=>structuredClone(run),start:async()=>{run.status="running";},finish:async(_,status)=>{run.status=status;},comparisonRows:async()=>structuredClone(rows),
    checkpoint:async(_,i,result)=>{rows.push({case_index:i,result:JSON.parse(JSON.stringify(result))});run.nextIndex++;},markRecovery:assert.fail};
  const maintenance={status:()=>held?{id:run.id}:null,acquire:async({id})=>{held=true;return {operationId:id,assertExclusive:async()=>{},release:async()=>{held=false;},requireRecovery:assert.fail};}};
  const manager=createExerciseManager({repository,maintenance,authorize:async()=>true,loadConfiguration:async()=>configuration,localBaseUrl:ollama.baseUrl,
    probe:Object.assign(assert.fail,{captureSequence:assert.fail,applySequence:assert.fail}),resolveScope:assert.fail,loadTemplates:assert.fail,readBehavior:assert.fail,loadSummaryOverrides:assert.fail});
  const {runId,total}=await manager.prepare({actor:"a",request:{mode:"scan",tasks:["scan"],repetitions:1}});
  assert.equal(total,3);
  assert.ok(run.plan.every(item=>item.fixture.image===undefined&&item.textMode==="scan"));
  await manager.start({runId,actor:"a"});
  const result=await manager.settle();
  assert.equal(result.phase,"completed",result.error??"");
  assert.equal(ollama.resident.size,0);
  assert.ok(ollama.requests.filter(r=>r.path==="/api/chat"&&r.body.messages?.length).every(r=>JSON.stringify(r.body.messages).includes("images")));
  const byField=Object.fromEntries(rows.map(({result:r})=>[r.scanField,r.evaluation.ocr]));
  assert.equal(byField.datum.exact,true);// The production path reads large fields line by line; the double repeats itself.
  assert.match(rows.find(({result:r})=>r.scanField==="information").result.raw,/^Fiktiver Keller überflutet/);assert.equal(byField.kanal.falseFill,true);
  const [group]=compareRun(run,rows);
  assert.equal(group.ocr.count,3);assert.equal(group.ocr.exact,Object.values(byField).filter(o=>o.exact).length);assert.equal(group.ocr.falseFill,1);assert.ok(group.ocr.cer>0);
  assert.throws(()=>reviewPackage(run,rows),{status:409});
  const failed=structuredClone(rows);failed[1].result.evaluation.completed=false;
  assert.equal((await buildRetryPlan({...repository,comparisonRows:async()=>failed},runId,()=>{})).length,1);
  const models=await inspectModels({request:{task:"scan",serverId:"local"},loadConfiguration:async()=>configuration,localBaseUrl:ollama.baseUrl});
  assert.equal(models.baseline.name,model.name);assert.equal(models.models.length,1);
  await assert.rejects(manager.prepare({actor:"a",request:{mode:"scan",tasks:["chat"]}}),{status:409});
  // A changed reference after planning must not be measured with the old plan.
  await manager.prepare({actor:"a",request:{mode:"scan",tasks:["scan"]}});
  store.rows.delete(run.plan[0].fixture.id);
  await manager.start({runId:run.id,actor:"a"}).catch(()=>{});
  assert.notEqual((await manager.settle().catch(()=>({phase:"failed"}))).phase,"completed");
  for(const row of store.rows.values())row.enabled=false;
  await assert.rejects(manager.prepare({actor:"a",request:{mode:"scan",tasks:["scan"]}}),/Zuerst Meldezettel importieren/);
});
