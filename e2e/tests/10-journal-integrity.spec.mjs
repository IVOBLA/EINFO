// Run only against a fresh private fixture. Test API actions independently of log writers.
import { test, expect, request } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { execFileSync } from "node:child_process";
import os from "node:os";
import { BASE_URL, createProtocolApi, listProtocols, uniq } from "../support/helpers.mjs";
import { user } from "../support/credentials.mjs";
import { loadJournalDirectory, journalContract, readJournal, validateJournalCsv, verifyJournalDelta, verifyBusinessCsv,
  compareRows, checkUnchangedPrefix, protocolRows, assertJournalCoverage, taskRow } from "../support/journal-integrity.mjs";

test("Alle Journalarten: tatsächliche API-Aktionen, vollständig gespeicherte Zeilen und identische Downloads @journals", async () => {
  test.skip(process.env.E2E_CORE_SQL === "1" || process.env.E2E_PERF_FIXTURE !== "1" || !process.env.E2E_JOURNAL_MANIFEST ||
    process.env.E2E_BASE_URL || process.env.E2E_DATA_DIR || process.env.E2E_REUSE === "1" || process.env.E2E_NO_SERVER === "1",
    "Ausschließlich frischer isolierter Testserver mit Journal-Manifest");
  test.setTimeout(120000);
  const dir = loadJournalDirectory();
  const contexts = [];
  const login = async key => {
    const api = await request.newContext({ baseURL: BASE_URL });
    contexts.push(api);
    const u = user(key);
    await ok(await api.post("/api/user/login", { data: {username:u.username,password:u.password} }), "Login " + key);
    return api;
  };
  const ok = async (r, label) => {
    expect(r.ok(), label + ": " + r.status() + " " + (r.ok() ? "" : await r.text())).toBeTruthy();
    return r;
  };
  const read = (name, optional = false) => readJournal(dir,name,journalContract(name),optional);
  const covered = new Set();
  const delta = (name, before, expected) => {
    const rows = read(name); // missing file is NOT optional after a successful action
    // Show actual and expected cells on failure; the independent integrity check also
    // verifies the complete append-only prefix and detects missing/extra rows.
    expect(rows.slice(before.length).map(row=>row.slice(1)),name+" — neue Journalzeilen").toEqual(expected);
    expect(verifyJournalDelta(name,before,rows,expected),name).toEqual([]);
    covered.add(/^Aufg_log_/.test(name) ? "Aufg_log_<ROLLE>.csv" : name);
  };
  try {
    const admin = await login("ADMIN"), ms = await login("MS"), s2 = await login("S2");
    const suffix = uniq("Journal-Integration");
    const scenarioId="scenario_"+Date.now();
    const scenario=path.join(dir,"scenario_config.json");
    fs.writeFileSync(scenario+".testtmp",JSON.stringify({scenarioId,dienststelle:"Teststab",einsatztitel:suffix}));
    fs.renameSync(scenario+".testtmp",scenario);
    // A scenario config alone does not authorize ETB writes; the isolated
    // fixture then explicitly establishes a matching lifecycle generation.
    const inactive=await (await ok(await admin.get("/api/protokolle/etb/proposals"),"Inaktives Szenario")).json();
    expect(inactive.automationStatus).toBe("inactive");
    expect(inactive.proposals).toEqual([]);
    expect(await (await ok(await admin.get("/api/protokolle/etb/access"),"ETB-Transfer vor Stabsbeginn")).json()).toEqual({canEdit:false});
    expect(process.env.GITHUB_ACTIONS).toBe("true");
    const generation=randomUUID(),startedAt=new Date(Date.now()-1000).toISOString();
    const fixtureDb=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
    await fixtureDb.connect();
    try{
      await fixtureDb.query(`INSERT INTO public.einfo_etb(id,scenario_id,nr,direction,address,information,notes,stab,event,
        actor_id,actor_name,actor_roles,request_id,request_payload,lifecycle_key,sender)
        VALUES($1,$2,1,'intern','Teststab','Stabsarbeit aufgenommen','','Teststab',$3,'fixture','Teststab',ARRAY['LTSTB'],$4,$5,'start','Teststab')`,
        [generation,scenarioId,suffix,randomUUID(),JSON.stringify({kind:"start",lifecycleStartedAt:startedAt})]);
    }finally{await fixtureDb.end();}
    fs.writeFileSync(path.join(dir,"conf","stab_status.json"),JSON.stringify({active:true,scenarioId,generation,startedAt}));

    // protocol.csv: independent expected actions, in/out/intern, update and previous history.
    const prior = read("protocol.csv");
    const entries = [];
    for (const [direction,from,to] of [["ein","FF Poitschach",""],["aus","Stab","Gemeinde"],["intern","",""]]) {
      const input = suffix + "-" + direction;
      const created = await createProtocolApi(ms,{richtung:direction,anvon:from,information:input,infoTyp:direction==="ein"?"Lagemeldung":"Information",
        ergehtAn:direction==="intern"?[]:["S2"],ergehtAnText:to,
        extra:{betreff:input,anmerkungen:"S3 / S1 (S5)",...(direction==="intern"?{uebermittlungsart:{ein:false,aus:false,intern:true,kanalNr:""}}:{})}});
      expect(created.ok,JSON.stringify(created)).toBe(true);
      entries.push({id:created.id,nr:created.nr,direction,input,from,to});
    }
    const changed = suffix + '; Korrektur "Österreich"';
    await ok(await ms.put("/api/protocol/"+entries[0].nr,{data:{betreff:changed,information:changed,anmerkungen:"Neue Auszeichnung"}}),"Meldung ändern");
    // Every real change must append exactly one row; pre-existing rows may not
    // be rewritten. Assert action and the affected CSV cells independently.
    let lastRows=read("protocol.csv");
    expect(lastRows.find(r=>r[36]===entries[0].id&&r[1]==="create")[21],"automatisch ergänzte S2-Maßnahme bereits bei Anlage").toBe("S2");
    const appendAction=async (label, requestAction, entry, action, cells) => {
      await ok(await requestAction(),label);
      const rows=read("protocol.csv");
      expect(checkUnchangedPrefix(label,lastRows,rows)).toEqual([]);
      const added=rows.slice(lastRows.length);
      expect(added,label+" exakt eine neue Journalzeile").toHaveLength(1);
      expect([added[0][1],added[0][2],added[0][36]],label).toEqual([action,String(entry.nr),entry.id]);
      for(const [column,value] of Object.entries(cells))expect(added[0][Number(column)],label+" Spalte "+column).toBe(value);
      lastRows=rows;
    };
    const firstUrl="/api/protocol/"+entries[0].nr;
    const outgoingUrl="/api/protocol/"+entries[1].nr;
    await appendAction("Weitere Inhaltsänderung",()=>ms.put(firstUrl,{data:{prioritaet:true}}),entries[0],"update",
      {7:user("MS").displayName,12:"x",13:changed});
    await ok(await ms.put(firstUrl,{data:{prioritaet:true}}),"Unveränderte Meldung erneut speichern");
    expect(read("protocol.csv"),"Keine zusätzliche Zeile ohne Änderung").toEqual(lastRows);
    const chiefForJournal=await login("LTSTB");
    await appendAction("LtStb bestätigt ausgehende Meldung",()=>chiefForJournal.put(outgoingUrl,{data:{otherRecipientConfirmation:{confirmed:true}}}),
      entries[1],"update",{7:user("LTSTB").displayName,35:user("LTSTB").displayName,19:""});
    await appendAction("Meldestelle schließt ausgehende Meldung ab",()=>ms.post(outgoingUrl+"/finalize",{data:{}}),
      entries[1],"ms_done",{7:user("MS").displayName,19:"x"});
    await appendAction("Meldestelle schließt eingehende Meldung ab",()=>ms.post(firstUrl+"/finalize",{data:{}}),
      entries[0],"ms_done",{7:user("MS").displayName,19:"x",22:""});
    const associated=(await (await ok(await s2.get("/api/aufgaben?role=S2"),"Automatische Lageaufgabe lesen")).json()).items.find(t=>Number(t.meta?.protoNr)===entries[0].nr);
    expect(associated,"Automatisch zugehörige Aufgabe fehlt").toBeTruthy();
    await appendAction("Aufgabe erledigt → Maßnahme in Meldung erledigt",()=>s2.post("/api/aufgaben/"+associated.id+"/status?role=S2",{data:{status:"Erledigt"}}),
      entries[0],"update",{7:user("S2").displayName,19:"x",21:"S2",22:"x"});
    await ok(await s2.post("/api/aufgaben/"+associated.id+"/status?role=S2",{data:{status:"Erledigt"}}),"Aufgabenstatus wiederholt");
    expect(read("protocol.csv"),"Unveränderte Maßnahme darf keine neue Meldungszeile anlegen").toEqual(lastRows);
    const printItem=(await listProtocols(ms)).find(x=>x.id===entries[0].id);
    await appendAction("Meldung tatsächlich drucken",()=>ms.post(firstUrl+"/print",{data:{data:printItem,recipients:["S2"]}}),
      entries[0],"print",{7:user("MS").displayName,4:"x",19:"x",22:"x"});
    const current = await listProtocols(ms);
    const stored = JSON.parse(fs.readFileSync(path.join(dir,"protocol.json"),"utf8"));
    expect(compareRows("persistierte Historie vs. API",protocolRows(stored),protocolRows(current))).toEqual([]);
    const actual = read("protocol.csv");
    expect(checkUnchangedPrefix("protocol.csv",prior,actual)).toEqual([]);
    // Per stable ID, compare the entire immutable history in order. This also
    // supplies actionable cell-level diagnostics if a later state leaks backwards.
    for (const item of stored) expect(actual.filter(row=>row[36]===item.id),"GZ "+item.nr+" vollständige CSV-Historie").toEqual(protocolRows([item]));
    expect(compareRows("protocol.csv",protocolRows(stored),actual)).toEqual([]);
    const newRows = actual.slice(prior.length);
    expect(newRows.slice(0,4).map(r=>[r[1],r[2],r[7],r[13],r[36],r[37],r[38]])).toEqual([
      ...entries.map(x=>["create",String(x.nr),user("MS").displayName,x.input,x.id,x.input,"S3 / S1 (S5)"]),
      ["update",String(entries[0].nr),user("MS").displayName,changed,entries[0].id,changed,"Neue Auszeichnung"]]);
    expect(newRows.map(r=>r[1])).toEqual(["create","create","create","update","update","update","ms_done","ms_done","update","print"]);
    covered.add("protocol.csv");
    const business = await ok(await admin.get("/api/protokolle/geschaeftsbuch/download"),"Geschäftsbuch");
    const businessText = await business.text();
    expect(verifyBusinessCsv(businessText,stored)).toEqual([]);
    const gzRows = validateJournalCsv(businessText,"Geschaeftsbuch.csv");
    for (const entry of entries) {
      const row = gzRows.find(r=>r[0]===String(entry.nr));
      expect(row.slice(3,7)).toEqual(entry.direction==="ein"?["x","",entry.from,changed]:
        entry.direction==="aus"?["","x",entry.to,entry.input]:["","","",entry.input]);
    }
    covered.add("Geschaeftsbuch.csv");

    // Lagejournal: create + status, all non-time cells including human and technical ID.
    const boardName = "Lage_log.csv", boardBefore = read(boardName,true);
    const cardTitle = suffix + " Einsatz";
    const {card} = await (await ok(await s2.post("/api/cards",{data:{title:cardTitle,columnId:"neu",ort:"Feldkirchen",typ:"Sonstiges"}}),"Einsatz anlegen")).json();
    expect(card.content).toBe(cardTitle);
    await ok(await s2.post("/api/cards/"+card.id+"/move",{data:{from:"neu",to:"in-bearbeitung",toIndex:0}}),"Einsatzstatus ändern");
    delta(boardName,boardBefore,[
      [user("S2").displayName,card.humanId,cardTitle,"Einsatz erstellt","Neu","","","Feldkirchen",card.id],
      [user("S2").displayName,card.humanId,cardTitle,"Status gewechselt","Neu","In Bearbeitung","","",card.id],
    ]);
    const board = JSON.parse(fs.readFileSync(path.join(dir,"board.json"),"utf8"));
    expect(board.columns["in-bearbeitung"].items.find(c=>c.id===card.id).content).toBe(cardTitle);

    // Aufgabenjournal per role: create, edit, status and idempotent retry (no extra line).
    const taskName = "Aufg_log_S2.csv", taskBefore=read(taskName,true), taskUrl="/api/aufgaben";
    const data={title:suffix+" Aufgabe",desc:'Notiz; "Test"',type:"Auftrag",responsible:"S2",status:"Neu",clientId:suffix};
    const {item}=await (await ok(await s2.post(taskUrl+"?role=S2",{data}),"Aufgabe anlegen")).json();
    expect(item.title).toBe(data.title);
    const retry=await (await ok(await s2.post(taskUrl+"?role=S2",{data}),"Aufgabe wiederholen")).json();
    expect(retry.item.id).toBe(item.id);
    expect(retry.dedup).toBe(true);
    const updated={...item,title:data.title+" geändert",desc:"Neue Notiz"};
    await ok(await s2.post(taskUrl+"/"+item.id+"/edit?role=S2",{data:{title:updated.title,desc:updated.desc}}),"Aufgabe bearbeiten");
    await ok(await s2.post(taskUrl+"/"+item.id+"/status?role=S2",{data:{status:"In Bearbeitung"}}),"Aufgabenstatus");
    delta(taskName,taskBefore,[
      taskRow("S2",user("S2").displayName,"Angelegt",item,"","Neu"),
      taskRow("S2",user("S2").displayName,"Bearbeitet",updated,"","Neu"),
      taskRow("S2",user("S2").displayName,"Status geändert",updated,"Neu","In Bearbeitung"),
    ]);
    const taskBoard=JSON.parse(fs.readFileSync(path.join(dir,"Aufg_board_S2.json"),"utf8"));
    expect(taskBoard.items.find(x=>x.id===item.id)).toMatchObject({title:updated.title,desc:updated.desc,status:"In Bearbeitung"});

    // Einsatz-Upload audit: signed invite + real multipart upload, no fake file rows.
    const uploadName="Einsatz_upload_log.csv", uploadBefore=read(uploadName,true);
    const invite=await (await ok(await s2.post("/api/incidents/"+card.id+"/upload-invite",{data:{ttlMinutes:30}}),"Upload-Einladung")).json();
    const token=new URL(invite.uploadUrl).searchParams.get("t");
    const content=Buffer.from("Journal-Upload-Test\n","utf8");
    const uploaded=await (await ok(await s2.post("/api/incident-upload?t="+encodeURIComponent(token),{
      multipart:{files:{name:"journal.txt",mimeType:"text/plain",buffer:content}}
    }),"Datei hochladen")).json();
    expect(uploaded.files).toHaveLength(1);
    const uploadedFile=uploaded.files[0];
    expect(fs.readFileSync(path.join(dir,"Einsatz",invite.incidentId,uploadedFile.name))).toEqual(content);
    delta(uploadName,uploadBefore,[
      [user("S2").displayName,"incident_upload_invite_created",invite.incidentId,
        "incidentId="+invite.incidentId+"; ttlMinutes=30; expiresAt="+new Date(invite.expiresAt).toISOString()],
      [user("S2").displayName,"incident_upload_file_uploaded",invite.incidentId,
        "incidentId="+invite.incidentId+"; filename="+uploadedFile.name+"; size="+content.length],
    ]);

    // Kontaktjournal requires the dedicated PostGIS test DB (provided by CI).
    expect(process.env.E2E_CI_CONTACTS_DB,"Kontaktjournal darf nicht übersprungen werden; CI-Test-DB erforderlich").toBe("1");
    const contactsName="contacts_audit.csv", contactsBefore=read(contactsName,true);
    const contact=await (await ok(await admin.post("/api/contacts",{data:{display_name:suffix+" Kontakt"}}),"Kontakt anlegen")).json();
    await ok(await admin.post("/api/contacts/"+contact.id,{data:{display_name:suffix+" Kontakt geändert"}}),"Kontakt ändern");
    const detail=await (await ok(await admin.get("/api/contacts/"+contact.id),"Kontakt lesen")).json();
    expect(detail.item.display_name).toBe(suffix+" Kontakt geändert");
    await ok(await admin.post("/api/contacts/"+contact.id+"/active",{data:{is_active:false}}),"Kontakt deaktivieren");
    await ok(await admin.delete("/api/contacts/"+contact.id),"Kontakt löschen");
    expect((await admin.get("/api/contacts/"+contact.id)).status()).toBe(404);
    // Master setup creates the initial admin with the fixed name "Administrator";
    // unlike the other test users, this account is not created via /api/user/users.
    const actor="Administrator", roles="ADMIN", id=String(contact.id);
    const adminSession=await (await ok(await admin.get("/api/user/me"),"Administrator-Identität")).json();
    expect(adminSession).toMatchObject({username:user("ADMIN").username,displayName:actor,role:"Admin",roles:["Admin"]});
    delta(contactsName,contactsBefore,[
      [actor,roles,"create",id,"ok",""],[actor,roles,"update",id,"ok",""],
      [actor,roles,"read_detail",id,"ok","visibility=full"],[actor,roles,"set_active",id,"ok","is_active=false"],
      [actor,roles,"delete",id,"ok",""],[actor,roles,"read_detail",id,"forbidden_or_not_found",""],
    ]);

    // ETB: genuine PostgreSQL transaction, own numbering, relationship to GZ,
    // correction (append-only), parallel requests and idempotent retries.
    const etbUrl="/api/protokolle/etb/entries";
    const emptyEtb=await ok(await admin.get("/api/protokolle/etb/download"),"ETB vor eigener Erfassung");
    expect(validateJournalCsv(await emptyEtb.text(),"Einsatztagebuch.csv").map(r=>r[6])).toEqual(["Stabsarbeit aufgenommen"]);
    expect(validateJournalCsv(businessText,"Geschaeftsbuch.csv").length).toBeGreaterThan(0);
    const rolePolicy=(await (await ok(await admin.get("/api/user/roles"),"Rollen lesen")).json()).roles;
    const configured=rolePolicy.map(r=>["S2","S3"].includes(String(r.id).toUpperCase())?{...r,apps:{...r.apps,protokolle:"edit"}}:String(r.id).toUpperCase()==="ADMIN"?{...r,apps:{...r.apps,protokolle:"view"}}:r);
    const s3=await login("S3");
    try {
      await ok(await admin.put("/api/user/roles",{data:{roles:configured}}),"ETB-Rechte setzen");
      expect(await (await ok(await s3.get("/api/protokolle/etb/access"),"Aktiver Stab, S3 darf übernehmen")).json()).toEqual({canEdit:true});
      expect(await (await ok(await admin.get("/api/protokolle/etb/access"),"Aktiver Stab, Admin nur Leserecht")).json()).toEqual({canEdit:false});
      // The matching active lifecycle permits real import and message proposals.
      const importCfg=(await (await ok(await admin.get("/api/import/auto-config"),"Import-Einstellungen")).json());
      const importFile=path.join(dir,"list_filtered.json");
      const previousImport=fs.existsSync(importFile)?fs.readFileSync(importFile):null;
      try{
        await ok(await admin.post("/api/import/auto-config",{data:{enabled:false,demoMode:true}}),"Import-Demomodus");
        fs.writeFileSync(importFile,JSON.stringify([{externalId:suffix+"-import",type:"T1 "+suffix+" Import",additionalAddressInfo:"Feldkirchen",latitude:46.72129,longitude:14.09512}]));
        const imported=await (await ok(await admin.post("/api/import/trigger"),"Einsatz importieren")).json();
        expect(imported.created).toBe(1);
        const checkInbox=async()=>{
          const result=await (await ok(await s3.get("/api/protokolle/etb/proposals"),"ETB-Vorschläge aus bestehenden Ereignis")).json();
          expect(result.automationStatus).toBe("active");
          expect(result.proposals.filter(p=>p.payload.rule==="message.in"&&p.payload.gzId===entries[0].id)).toHaveLength(1);
          expect(result.proposals.filter(p=>p.payload.rule==="incident.created"&&p.payload.incidentId===imported.createdIds[0])).toHaveLength(1);
          expect(result.proposals.find(p=>p.payload.incidentId===imported.createdIds[0]).payload.sender).toBe("EinsatzInfo");
        };
        await checkInbox();
        await ok(await admin.post("/api/import/trigger"),"Import wiederholen");
        await checkInbox();
        expect((await (await ok(await s3.get(etbUrl),"ETB ohne zusätzliche Einträge")).json()).entries.map(x=>x.lifecycle_key)).toEqual(["start"]);
      }finally{
        if(previousImport===null)fs.rmSync(importFile,{force:true});else fs.writeFileSync(importFile,previousImport);
        await ok(await admin.post("/api/import/auto-config",{data:{enabled:importCfg.enabled,demoMode:importCfg.demoMode,intervalSec:importCfg.intervalSec}}),"Import-Einstellungen wiederherstellen");
      }
      const entryData={scenarioId,direction:"intern",information:"Lagebesprechung über Brückensperre",notes:"Entscheidung EL",requestId:randomUUID()};
      const posted=await ok(await s3.post(etbUrl,{data:entryData}),"ETB manuell anlegen");
      expect(posted.status()).toBe(201);
      const first=(await posted.json()).entry;
      expect(first.nr).toBe(2);
      const replay=await ok(await s3.post(etbUrl,{data:entryData}),"ETB Wiederholung");
      expect((await replay.json()).entry.id).toBe(first.id);
      expect((await s3.post(etbUrl,{data:{...entryData,information:"anderer Inhalt"}})).status()).toBe(409);
      expect((await s3.post(etbUrl,{data:{scenarioId,direction:"intern",gz:entries[0].nr,requestId:randomUUID()}})).status()).toBe(400);
      const related={scenarioId,direction:"ein",address:"FF Poitschach",information:"Sperre beurteilt",notes:"Bezug",gz:entries[0].nr,eventTime:"2026-07-01T22:10:01Z",requestId:randomUUID()};
      const correction={scenarioId,direction:"intern",information:"Korrektur der Lagebeurteilung",notes:"Nachtrag",correctionOf:2,requestId:randomUUID()};
      const pair=await Promise.all([related,correction].map(async data=>(await (await ok(await s3.post(etbUrl,{data}),"ETB parallel")).json()).entry));
      expect(pair.map(x=>x.nr).sort((a,b)=>a-b)).toEqual([3,4]);
      expect((await s3.post(etbUrl,{data:{...related,requestId:randomUUID(),gz:999999999}})).status()).toBe(404);
      expect((await admin.post(etbUrl,{data:{...entryData,requestId:randomUUID()}})).status()).toBe(403);
      const incidentEntry={direction:"intern",information:"Einsatzstelle priorisiert",notes:"Entscheidung S3",incidentId:card.id,scenarioId,requestId:randomUUID()};
      const incidentPost=await ok(await s3.post(etbUrl,{data:incidentEntry}),"Einsatzstelle gezielt ins ETB übernehmen");
      expect((await incidentPost.json()).entry).toMatchObject({nr:5,incident_id:card.id,incident_label:String(card.humanId)});
      expect((await s3.post(etbUrl,{data:{...incidentEntry,incidentId:"nicht-vorhanden",requestId:randomUUID()}})).status()).toBe(404);
      expect((await s3.post(etbUrl,{data:{...entryData,gz:entries[0].nr,gzId:"falsche-id",requestId:randomUUID()}})).status()).toBe(404);
      const apiEtb=(await (await ok(await s3.get(etbUrl),"ETB lesen")).json()).entries;
      expect(apiEtb.map(x=>x.nr)).toEqual([1,2,3,4,5]);
      // Read the real database independently (fixed isolated CI configuration only).
      expect(process.env.GITHUB_ACTIONS).toBe("true");
      const db=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
      await db.connect();
      try {
        const persisted=(await db.query("SELECT * FROM public.einfo_etb WHERE scenario_id=$1 ORDER BY nr",[scenarioId])).rows;
        expect(persisted).toHaveLength(5);
        expect(persisted.every(row=>row.sender?.trim())).toBe(true);
        expect(persisted[1].sender).toContain(user("S3").displayName);
        expect(persisted.find(row=>row.direction==="ein").sender).toBe(related.address);
        expect(persisted.map(x=>x.id)).toEqual(apiEtb.map(x=>x.id));
        expect(persisted[1]).toMatchObject({nr:2,information:entryData.information,notes:entryData.notes,actor_name:user("S3").displayName,stab:"Teststab",event:suffix});
        expect(persisted.find(x=>x.gz!==null)).toMatchObject({gz:entries[0].nr,gz_id:entries[0].id,information:related.information});
        expect(persisted.find(x=>x.correction_of!==null)).toMatchObject({correction_of:2,information:correction.information});
        const etbRaw=await ok(await admin.get("/api/protokolle/etb/download"),"ETB exportieren");
        const etbRows=validateJournalCsv(await etbRaw.text(),"Einsatztagebuch.csv");
        const formatDate=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",day:"2-digit",month:"2-digit",year:"numeric"});
        const formatTime=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
        const expected=persisted.map(row=>[String(row.nr),formatDate.format(row.registered_at),formatTime.format(row.registered_at),
          row.direction==="ein"?"x":"",row.direction==="aus"?"x":"",row.direction==="aus"?row.sender+" → "+row.address:row.sender,row.information,
          row.gz!==null?"siehe Ablage GZ "+entries[0].nr+"; Ereigniszeit: 02.07.2026 00:10:01; Bezug":
            row.lifecycle_key==="start"?"":row.correction_of!==null?"Korrektur zu ETB 2; Nachtrag":row.incident_id!==null?"Einsatzstelle "+card.humanId+"; Entscheidung S3":"Entscheidung EL","Teststab",suffix]);
        expect(etbRows).toEqual(expected);
        expect(etbRows.map(row=>row[6])).not.toContain(changed);
        const journalList=await (await ok(await admin.get("/api/protokolle"),"Zeiträume")).json();
        const etbPeriod=journalList.journals.find(j=>j.id==="etb").period;
        expect(etbPeriod).toEqual({status:"complete",from:etbRows[0][1]+" "+etbRows[0][2],to:etbRows.at(-1)[1]+" "+etbRows.at(-1)[2],entryCount:5});
        const patch={scenarioId,revision:0,direction:"intern",sender:persisted[1].sender,information:"Bearbeitete Lageentscheidung",notes:"Präzisiert",eventTime:null};
        const editUrl=etbUrl+"/"+first.id;
        expect((await admin.put(editUrl,{data:patch})).status()).toBe(403);
        expect((await s3.put(editUrl,{data:{...patch,sender:""}})).status()).toBe(400);
        const edited=(await (await ok(await s3.put(editUrl,{data:patch}),"ETB bearbeiten")).json()).entry;
        expect(edited).toMatchObject({nr:2,revision:1,information:patch.information,notes:patch.notes,actor_name:persisted[1].actor_name});
        expect((await s3.put(editUrl,{data:patch})).status()).toBe(409);
        const storedEdit=(await db.query("SELECT * FROM public.einfo_etb WHERE id=$1",[first.id])).rows[0];
        expect(storedEdit.registered_at).toEqual(persisted[1].registered_at);
        expect(storedEdit.revision_history[0]).toMatchObject({actor_name:user("S3").displayName,before:{information:entryData.information,notes:entryData.notes},after:{information:patch.information,notes:patch.notes}});
        const editedCsv=validateJournalCsv(await (await ok(await admin.get("/api/protokolle/etb/download"),"Bearbeitetes ETB exportieren")).text(),"Einsatztagebuch.csv");
        expect(editedCsv).toHaveLength(5);
        expect(editedCsv[1][6]).toBe(patch.information);
        expect(editedCsv[1][7]).toBe(patch.notes);
        const attachments=editUrl+"/attachments?scenarioId="+encodeURIComponent(scenarioId);
        const uploadUrl=attachments+"&uploadId="+randomUUID();
        const multipart={files:{name:"Lageplan.txt",mimeType:"text/plain",buffer:Buffer.from("Test-Anhang")}};
        expect((await admin.post(uploadUrl,{multipart})).status()).toBe(403);
        const uploaded=(await (await ok(await s2.post(uploadUrl,{multipart}),"ETB-Anhang speichern")).json()).files;
        expect(uploaded).toHaveLength(1);
        expect(uploaded[0].name).toBe("ETB-2 - Lageplan.txt");
        const repeatUpload=(await (await ok(await s2.post(uploadUrl,{multipart}),"ETB-Anhang wiederholen")).json()).files;
        expect(repeatUpload.map(f=>f.id)).toEqual(uploaded.map(f=>f.id));
        expect((await (await ok(await s3.get(attachments),"ETB-Anhänge lesen")).json()).files).toHaveLength(1);
        const fileUrl=editUrl+"/attachments/"+uploaded[0].id+"?scenarioId="+encodeURIComponent(scenarioId);
        expect(await (await ok(await s3.get(fileUrl),"ETB-Anhang herunterladen")).text()).toBe("Test-Anhang");
        expect((await s3.get(etbUrl+"/"+pair[0].id+"/attachments/"+uploaded[0].id+"?scenarioId="+encodeURIComponent(scenarioId))).status()).toBe(404);
        const folder=(await (await ok(await s3.get("/api/files?path=ETB"),"S3-Dateiablage ETB")).json());
        expect(folder.files.find(f=>f.name===uploaded[0].name)).toMatchObject({mine:true,role:"S2"});
        expect((await s2.get("/api/files?path=ETB")).status()).toBe(403);
        covered.add("Einsatztagebuch.csv");
      } finally { await db.end(); }
      // ETB does not create additional GZ or change protocol.csv.
      expect(read("protocol.csv")).toEqual(actual);
      expect(verifyBusinessCsv(await (await ok(await admin.get("/api/protokolle/geschaeftsbuch/download"),"GZ nach ETB")).text(),stored)).toEqual([]);
    } finally { await admin.put("/api/user/roles",{data:{roles:rolePolicy}}); }

    // Every advertised journal must have an executed content scenario. Every available
    // raw download must be byte-identical to its persisted file and have the exact schema.
    const listing=await (await ok(await admin.get("/api/protokolle"),"Journalübersicht")).json();
    expect(listing.journals.map(j=>j.filename)).toEqual(expect.arrayContaining([
      "protocol.csv","Geschaeftsbuch.csv","Einsatztagebuch.csv",boardName,taskName,contactsName,uploadName]));
    assertJournalCoverage(listing.journals.map(j=>j.filename),covered);
    for (const entry of listing.journals.filter(j=>j.available && !["Geschaeftsbuch.csv","Einsatztagebuch.csv"].includes(j.filename))) {
      const response=await ok(await admin.get("/api/protokolle/"+encodeURIComponent(entry.id)+"/download"),entry.filename);
      expect(response.headers()["content-disposition"]).toContain(entry.filename);
      const bytes=Buffer.from(await response.body());
      expect(bytes.equals(fs.readFileSync(path.join(dir,entry.filename))),entry.filename).toBe(true);
      validateJournalCsv(bytes.toString("utf8"),entry.filename);
    }
    // XLSX is a real ZIP/OOXML export, not a CSV with a renamed extension.
    for (const j of listing.journals.filter(j=>j.available && ["etb","geschaeftsbuch","meldungsverlauf","lage"].includes(j.id))) {
      const xlsx=await ok(await admin.get("/api/protokolle/"+j.id+"/download?format=xlsx"),"Excel "+j.filename);
      expect(xlsx.headers()["content-disposition"]).toContain(j.filename.replace(/\.csv$/,".xlsx"));
      const bytes=Buffer.from(await xlsx.body());expect(bytes.subarray(0,4).toString("hex")).toBe("504b0304");
      const temp=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-xlsx-"));
      try {const file=path.join(temp,"test.xlsx");fs.writeFileSync(file,bytes);
        const sheet=execFileSync("unzip",["-p",file,"xl/worksheets/sheet1.xml"],{encoding:"utf8"});
        const csv=await (await ok(await admin.get("/api/protokolle/"+j.id+"/download"),"CSV-Vergleich")).text();
        const expectedRows=validateJournalCsv(csv,j.filename);
        expect((sheet.match(/<row r=/g)||[]).length).toBe(expectedRows.length+(j.id==="etb"?3:1));
        expect(sheet).not.toContain("<f>");
        if(j.id==="etb"){expect(sheet).toContain("S3 - EINSATZTAGEBUCH");expect(sheet).toContain("A1:H1");expect(sheet).toContain("Dienststelle: Teststab");expect(sheet).toContain("Ereignis: "+suffix);}
      }finally{fs.rmSync(temp,{recursive:true,force:true});}
    }
    // Detect any new persisted journal family even if it is not advertised yet.
    const journalFiles=fs.readdirSync(dir).filter(name=>/\.csv$/i.test(name)&&/(?:log|audit|journal|buch|protocol)/i.test(name));
    assertJournalCoverage(journalFiles,covered);

    const chief=await login("LTSTB");
    await ok(await chief.post("/api/protocol/einsatz/beenden"),"Erstes Testszenario beenden");
    const started=await (await ok(await chief.post("/api/protocol/stab/hochfahren",{data:{einsatztitel:"ETB-Lebenszyklus "+suffix,ausgangslage:"Test",dienststelle:"Teststab"}}),"Stab hochfahren")).json();
    expect(started.scenarioId).not.toBe(scenarioId);
    const startRows=validateJournalCsv(await (await ok(await admin.get("/api/protokolle/etb/download"),"ETB nach Start")).text(),"Einsatztagebuch.csv");
    expect(startRows.map(r=>[r[0],r[6]])).toEqual([["1","Stabsarbeit aufgenommen"]]);
    expect(startRows[0][5]).toContain(user("LTSTB").displayName);
    // Real PostgreSQL rules, automatic inserts and a shared proposal inbox.
    const ruleUrl="/api/admin/etb-rules", inbox="/api/protokolle/etb/proposals";
    const ruleSet=(await (await ok(await admin.get(ruleUrl),"ETB-Regeln lesen")).json()).rules;
    try{
      await ok(await admin.put("/api/user/roles",{data:{roles:configured}}),"ETB-Rechte für Vorschläge");
      expect((await s3.get(ruleUrl)).status()).toBe(403);
      await ok(await admin.put(ruleUrl,{data:{rules:{...ruleSet,"incident.created":"auto","incident.status":"proposal"}}}),"Regelwerk ändern");
      const autoTitle=suffix+" Automatik";
      const {card: autoCard}=await (await ok(await s2.post("/api/cards",{data:{title:autoTitle,columnId:"neu",ort:"Feldkirchen",typ:"Sonstiges"}}),"Automatische ETB-Einsatzstelle")).json();
      await ok(await admin.get(inbox),"ETB-Quellen synchronisieren");
      const autoEntries=(await (await ok(await admin.get(etbUrl),"ETB-Automatik lesen")).json()).entries;
      expect(autoEntries.filter(r=>r.incident_id===autoCard.id&&r.source_mode==="auto")).toHaveLength(1);
      expect(autoEntries.find(r=>r.incident_id===autoCard.id).sender).toBe(user("S2").displayName);
      await ok(await admin.put(ruleUrl,{data:{rules:{...ruleSet,"incident.created":"proposal"}}}),"Vorschlagsmodus");
      const {card: proposalCard}=await (await ok(await s2.post("/api/cards",{data:{title:suffix+" Vorschlag",columnId:"neu",ort:"Feldkirchen",typ:"Sonstiges"}}),"ETB-Vorschlagsquelle")).json();
      const list=await (await ok(await s3.get(inbox),"ETB-Vorschläge lesen")).json();
      const proposal=list.proposals.find(r=>r.payload.incidentId===proposalCard.id);
      expect(proposal).toBeTruthy();
      expect(proposal.payload.sender).toBe(user("S2").displayName);
      const decision={scenarioId:started.scenarioId,sourceKey:proposal.source_key,decision:"accept",information:"Lage von S3 bestätigt",notes:"Wesentliche Lageänderung"};
      expect((await admin.post(inbox+"/decision",{data:decision})).status()).toBe(403);
      const pair=await Promise.all([s3.post(inbox+"/decision",{data:decision}),s3.post(inbox+"/decision",{data:decision})]);
      expect(pair.map(r=>r.status()).sort()).toEqual([200,409]);
      const last=(await (await ok(await admin.get(etbUrl),"ETB nach Bestätigung")).json()).entries;
      expect(last.filter(r=>r.source_key===proposal.source_key)).toHaveLength(1);
      expect(last.find(r=>r.source_key===proposal.source_key).information).toBe(decision.information);
      expect(last.find(r=>r.source_key===proposal.source_key).sender).toBe(user("S2").displayName);
    }finally{
      await admin.put(ruleUrl,{data:{rules:ruleSet}});
      await admin.put("/api/user/roles",{data:{roles:rolePolicy}});
    }
    await ok(await chief.post("/api/protocol/einsatz/beenden"),"Stab beenden");
    await ok(await chief.post("/api/protocol/einsatz/beenden"),"Stab beenden wiederholen");
    const endRows=validateJournalCsv(await (await ok(await admin.get("/api/protokolle/etb/download"),"ETB nach Ende")).text(),"Einsatztagebuch.csv");
    expect(endRows.map(r=>r[0])).toEqual(["1","2","3","4"]);
    expect(endRows.at(-1)[6]).toBe("Stabsarbeit beendet");
    expect(endRows.at(-1)[5]).toContain(user("LTSTB").displayName);
    expect(await (await ok(await admin.get("/api/protokolle/etb/access"),"ETB-Transfer nach Stabsende")).json()).toEqual({canEdit:false});
    const lifecycleDb=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
    await lifecycleDb.connect();
    try{expect((await lifecycleDb.query("SELECT count(*)::int AS n FROM public.einfo_etb WHERE scenario_id=$1",[started.scenarioId])).rows[0].n).toBe(4);}finally{await lifecycleDb.end();}
  } finally { await Promise.allSettled(contexts.map(api=>api.dispose())); }
});

