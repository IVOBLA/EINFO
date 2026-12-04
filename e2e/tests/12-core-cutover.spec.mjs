import {test,expect} from "@playwright/test";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {validateJournalCsv} from "../support/journal-integrity.mjs";
import {asRole,createProtocolApi,createProtocolUI,fuelleUndSpeichereProtokoll,listProtocols,neueAufgabeUI,
  aufgabeWeiterschaltenUI,listAufgaben,uniq} from "../support/helpers.mjs";

test.skip(process.env.E2E_CORE_SQL!=="1","SQL Core browser fixture only");
const header="x-einfo-operational-scope";
const context=async api=>{
  const res=await api.get("/api/operational/status");
  expect(res.ok(),await res.text()).toBeTruthy();
  const scope=JSON.parse(res.headers()[header]);
  expect(scope.id).toBeTruthy();
  return scope;
};
const scoped=scope=>({[header]:JSON.stringify(scope)});
const ok=async r=>{expect(r.ok(),await r.text()).toBeTruthy();return r.json();};

test("SQL Meldestelle: Speichern/Neu, Folgeauftrag und sichtbare Aufgaben @prio1",async({browser})=>{
  const s=await asRole(browser,"S2");
  try{
    const scope=await context(s.api);
    const one=await createProtocolUI(s.page,{infoTyp:"Lagemeldung",saveNew:true});
    expect(one.ok,JSON.stringify(one)).toBe(true);
    const two=await fuelleUndSpeichereProtokoll(s.page,{infoTyp:"Lagemeldung"});
    expect(two.ok,JSON.stringify(two)).toBe(true);expect(two.nr).toBe(one.nr+1);
    const list=await listProtocols(s.api);
    for(const entry of [one,two]){
      const stored=list.find(x=>x.nr===entry.nr);
      expect(stored.information).toBe(entry.information);
      expect(stored.revision).toBeGreaterThanOrEqual(0);
      await expect.poll(async()=> (await listAufgaben(s.api,"S2")).some(t=>Number(t.meta?.protoNr)===entry.nr)).toBe(true);
    }
    const title=uniq("SQL Aufgabentest");
    await neueAufgabeUI(s.page,{title});
    const initial=(await listAufgaben(s.api,"S2")).find(x=>x.title===title);
    expect(initial).toBeTruthy();
    await aufgabeWeiterschaltenUI(s.page,title,"Erledigt");
    const final=(await listAufgaben(s.api,"S2")).find(x=>x.id===initial.id);
    expect(final.status).toBe("Erledigt");
    expect(final.revision).toBeGreaterThan(initial.revision);
    expect(await context(s.api)).toEqual(scope);
    expect(s.problems).toEqual([]);
  }finally{await s.close();}
});
test("SQL Board: sichtbare Änderung über zweite Sitzung und Revisionskonflikt @prio1",async({browser})=>{
  const s=await asRole(browser,"S2");
  const second=await asRole(browser,"S2");
  try{
    const scope=await context(s.api);
    const boardLoaded=second.page.waitForResponse(r=>new URL(r.url()).pathname==="/api/board"&&r.ok());
    await second.page.goto("/");
    await boardLoaded;
    await expect(second.page.locator("section h2").filter({hasText:"In Bearbeitung"})).toBeVisible();
    const mode=second.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await expect(mode).toHaveAttribute("aria-checked","false");
    await mode.click();
    await expect(mode).toHaveAttribute("aria-checked","true");
    const title=uniq("SQL-Einsatz");
    const {card}=await ok(await s.api.post("/api/cards",{headers:scoped(scope),data:{title,columnId:"in-bearbeitung"}}));
    expect(card.revision).toBeGreaterThanOrEqual(0);
    const tile=second.page.locator("li").filter({has:second.page.getByText(title,{exact:true})});
    await expect(tile).toBeVisible({timeout:20000});
    const {vehicle}=await ok(await s.api.post("/api/vehicles",{headers:scoped(scope),data:{ort:title,label:"Test",mannschaft:3}}));
    await ok(await s.api.post("/api/cards/"+card.id+"/assign",{headers:scoped(scope),data:{vehicleId:vehicle.id,revision:card.revision}}));
    await expect(tile.getByTitle("Personalzahl bearbeiten")).toContainText("3",{timeout:20000});
    const conflict=await s.api.patch("/api/cards/"+card.id,{headers:scoped(scope),data:{title:"Veralteter Titel",revision:card.revision}});
    expect(conflict.status()).toBe(409);
    await expect(tile).toBeVisible();
    expect(second.problems).toEqual([]);
  }finally{await Promise.all([s.close(),second.close()]);}
});
test("SQL Lifecycle: Start/Ende, ETB-Grenze und Altaufträge @prio1",async({browser})=>{
  const lt=await asRole(browser,"LTSTB");
  try{
    const before=await context(lt.api),generation=randomUUID();
    const started=await ok(await lt.api.post("/api/protocol/stab/hochfahren",{headers:{...scoped(before),"X-EINFO-Lifecycle-Request":generation},
      data:{einsatztitel:"SQL Browserübung",exercise:true}}));
    expect(started.generation).toBe(generation);
    const current=await context(lt.api);
    expect(current.generation).toBe(generation);
    expect((await ok(await lt.api.get("/api/protokolle/etb/access"))).canEdit).toBe(true);
    const stale=await lt.api.post("/api/cards",{headers:scoped(before),data:{title:"veralteter Auftrag"}});
    expect(stale.status()).toBe(409);
    await ok(await lt.api.post("/api/protocol/einsatz/beenden",{headers:scoped(current)}));
    const state=await ok(await lt.api.get("/api/operational/status"));
    expect(state.active).toBe(false);
    const access=await ok(await lt.api.get("/api/protokolle/etb/access"));
    expect(access.canEdit).toBe(false);
  }finally{await lt.close();}
});

test("SQL ETB: manuelle und automatische Einträge, Revisionen und aktive Schreibgrenze",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.GITHUB_ACTIONS!=="true","Isolierte CI-Datenbank erforderlich");
  const lt=await asRole(browser,"LTSTB"),admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const db=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
  const entries="/api/protokolle/etb/entries",inbox="/api/protokolle/etb/proposals",rulesUrl="/api/admin/etb-rules";
  let originalRules,scope;
  const post=(url,data,h=scope)=>lt.api.post(url,{headers:scoped(h),data});
  try{
    await db.connect();
    const prior=await context(lt.api),generation=randomUUID();
    const title=uniq("SQL ETB");
    originalRules=(await ok(await admin.api.get(rulesUrl))).rules;
    const rules=Object.fromEntries(Object.keys(originalRules).map(key=>[key,"proposal"]));
    await ok(await admin.api.put(rulesUrl,{data:{rules}}));
    await ok(await lt.api.post("/api/protocol/stab/hochfahren",{headers:{...scoped(prior),"X-EINFO-Lifecycle-Request":generation},
      data:{einsatztitel:title,exercise:true,dienststelle:"Teststab"}}));
    scope=await context(lt.api);
    const scenarioId=scope.id;
    expect(scope.generation).toBe(generation);
    expect((await ok(await lt.api.get(entries))).entries.map(e=>e.lifecycle_key)).toEqual(["start"]);
    const input={scenarioId,direction:"intern",information:"Lagebeurteilung",notes:"Entscheidung",requestId:randomUUID()};
    expect((await post(entries,input,prior)).status()).toBe(409);
    expect((await lt.api.post(entries,{data:input})).status()).toBe(428);
    const created=await post(entries,input);
    expect(created.status()).toBe(201);
    const first=(await created.json()).entry;
    expect(first.nr).toBe(2);
    const replay=await post(entries,input);
    expect(replay.status()).toBe(200);
    expect((await replay.json()).entry.id).toBe(first.id);
    expect((await post(entries,{...input,information:"anderer Inhalt"})).status()).toBe(409);
    const message=await createProtocolApi(s2.api,{information:title+" Lagemeldung",infoTyp:"Lagemeldung"});
    expect(message.ok,JSON.stringify(message)).toBe(true);
    const {card}=await ok(await s2.api.post("/api/cards",{headers:scoped(scope),data:{title:title+" Einsatz",columnId:"neu",ort:"Feldkirchen"}}));
    const related={scenarioId,direction:"ein",address:"FF Poitschach",information:"Bezug zur Meldung",gz:message.nr,gzId:message.id,requestId:randomUUID()};
    const correction={...input,information:"Korrektur",correctionOf:2,requestId:randomUUID()};
    const pair=await Promise.all([related,correction].map(async data=>(await ok(await post(entries,data))).entry));
    expect(pair.map(e=>e.nr).sort((a,b)=>a-b)).toEqual([3,4]);
    expect((await post(entries,{...related,gzId:"falsche-id",requestId:randomUUID()})).status()).toBe(404);
    const incident=(await ok(await post(entries,{...input,incidentId:card.id,requestId:randomUUID()}))).entry;
    expect(incident).toMatchObject({nr:5,incident_id:card.id,incident_label:String(card.humanId)});
    const patch={scenarioId,revision:0,direction:"intern",sender:first.sender,information:"Präzisiert",notes:"Nachtrag"};
    expect((await lt.api.put(entries+"/"+first.id,{headers:scoped(scope),data:{...patch,sender:""}})).status()).toBe(400);
    const edited=(await ok(await lt.api.put(entries+"/"+first.id,{headers:scoped(scope),data:patch}))).entry;
    expect(edited).toMatchObject({nr:2,revision:1,information:patch.information});
    expect((await lt.api.put(entries+"/"+first.id,{headers:scoped(scope),data:patch})).status()).toBe(409);
    const attachmentPath=entries+"/"+first.id+"/attachments";
    const uploadUrl=attachmentPath+"?scenarioId="+encodeURIComponent(scenarioId)+"&uploadId="+randomUUID();
    const multipart={files:{name:"Lageplan.txt",mimeType:"text/plain",buffer:Buffer.from("SQL ETB-Anhang")}};
    const uploaded=(await ok(await lt.api.post(uploadUrl,{headers:scoped(scope),multipart}))).files;
    expect(uploaded).toHaveLength(1);
    expect((await ok(await lt.api.post(uploadUrl,{headers:scoped(scope),multipart}))).files.map(f=>f.id)).toEqual(uploaded.map(f=>f.id));
    const downloadUrl=attachmentPath+"/"+uploaded[0].id+"?scenarioId="+encodeURIComponent(scenarioId);
    const download=await lt.api.get(downloadUrl);
    expect(download.ok()).toBe(true);
    expect(await download.text()).toBe("SQL ETB-Anhang");
    const proposals=await ok(await lt.api.get(inbox));
    expect(proposals.automationStatus).toBe("active");
    const proposal=proposals.proposals.find(p=>p.payload.incidentId===card.id&&p.payload.rule==="incident.created");
    expect(proposal).toBeTruthy();
    const decision={scenarioId,sourceKey:proposal.source_key,decision:"accept",notes:"Bestätigt"};
    const decisions=await Promise.all([post(inbox+"/decision",decision),post(inbox+"/decision",decision)]);
    expect(decisions.map(r=>r.status()).sort()).toEqual([200,409]);
    await ok(await admin.api.put(rulesUrl,{data:{rules:{...rules,"incident.created":"auto"}}}));
    const {card:autoCard}=await ok(await s2.api.post("/api/cards",{headers:scoped(scope),data:{title:title+" Automatik",columnId:"neu"}}));
    await ok(await lt.api.get(inbox));
    await ok(await lt.api.get(inbox));
    const stored=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[scenarioId])).rows;
    expect(stored.map(e=>e.nr)).toEqual([1,2,3,4,5,6,7]);
    expect(stored[1].revision_history[0]).toMatchObject({before:{information:input.information},after:{information:patch.information}});
    expect(stored.find(e=>e.gz_id===message.id)).toMatchObject({gz:message.nr,information:related.information});
    expect(stored.filter(e=>e.incident_id===autoCard.id&&e.source_mode==="auto")).toHaveLength(1);
    expect(stored.filter(e=>e.source_key===proposal.source_key)).toHaveLength(1);
    const csv=await lt.api.get("/api/protokolle/etb/download");
    expect(csv.ok()).toBe(true);
    const rows=validateJournalCsv(await csv.text(),"Einsatztagebuch.csv");
    expect(rows.map(r=>[Number(r[0]),r[6]])).toEqual(stored.map(e=>[e.nr,e.information]));
    const xlsx=await lt.api.get("/api/protokolle/etb/download?format=xlsx");
    expect(xlsx.ok()).toBe(true);
    expect((await xlsx.body()).subarray(0,4).toString("hex")).toBe("504b0304");
    await ok(await lt.api.post("/api/protocol/einsatz/beenden",{headers:scoped(scope)}));
    const ended=await context(lt.api);
    expect((await post(entries,{...input,requestId:randomUUID()},ended)).status()).toBe(409);
    expect((await lt.api.put(entries+"/"+first.id,{headers:scoped(ended),data:{...patch,revision:1}})).status()).toBe(409);
    expect((await lt.api.post(uploadUrl,{headers:scoped(ended),multipart})).status()).toBe(409);
    expect((await post(inbox+"/decision",decision,ended)).status()).toBe(409);
    const final=(await db.query("SELECT nr,lifecycle_key FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[scenarioId])).rows;
    expect(final.map(e=>e.nr)).toEqual([1,2,3,4,5,6,7,8]);
    expect(final.at(-1).lifecycle_key).toBe("end");
  }finally{
    if(scope){const result=await lt.api.get("/api/operational/status");if(result.ok()&&(await result.json()).active)
      await lt.api.post("/api/protocol/einsatz/beenden",{headers:scoped(scope)});}
    if(originalRules)await admin.api.put(rulesUrl,{data:{rules:originalRules}});
    await db.end().catch(()=>{});
    await Promise.allSettled([lt.close(),admin.close(),s2.close()]);
  }
});
