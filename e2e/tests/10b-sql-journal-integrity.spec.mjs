// The normal SQL server, never an imported JSON/CSV fixture. Verify exported
// audit rows independently from API command inputs and database persistence.
import {test,expect} from "@playwright/test";
import pg from "pg";
import {asRole,cardOptions,operationalOptions,taskOptions,protocolOptions,createProtocolApi,listProtocols,uniq} from "../support/helpers.mjs";
import {validateJournalCsv,checkUnchangedPrefix,taskRow,verifyBusinessCsv,assertJournalWorkbook} from "../support/journal-integrity.mjs";
import {user} from "../support/credentials.mjs";

test("SQL Journale: Einsatz- und Aufgabenrevisionen, Upload-Nachweis, unveränderlicher Verlauf",async({browser})=>{
  test.skip(process.env.E2E_CORE_SQL!=="1"||process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.GITHUB_ACTIONS!=="true",
    "Nur regulärer Core mit privater CI-Datenbank");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const ok=async r=>{expect(r.ok(),r.status()+": "+await r.text()).toBe(true);return r;};
  const rows=async(id,name,optional=false)=>{
    const response=await admin.api.get("/api/protokolle/"+encodeURIComponent(id)+"/download");
    if(optional&&response.status()===404)return [];
    return validateJournalCsv(await (await ok(response)).text(),name);
  };
  const delta=(before,after,expected,label)=>{
    expect(checkUnchangedPrefix(label,before,after)).toEqual([]);
    expect(after.slice(before.length).map(row=>row.slice(1))).toEqual(expected);
  };
  const label=uniq("SQL-Journal"),actor=user("S2").displayName;
  const db=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
  try{
    await db.connect();
    const before=await rows("lage","Lage_log.csv");
    const {card}=await (await ok(await s2.api.post("/api/cards",await operationalOptions(s2.api,{title:label,columnId:"neu",ort:"Feldkirchen",typ:"Sonstiges"})))).json();
    const moved=await ok(await s2.api.post("/api/cards/"+card.id+"/move",await cardOptions(s2.api,card.id,{from:"neu",to:"in-bearbeitung",toIndex:0})));
    expect((await moved.json()).ok).toBe(true);
    // A move may reorder other cards; compare only this stable identity while
    // still checking that every prior history row remains unchanged.
    const after=await rows("lage","Lage_log.csv");
    expect(checkUnchangedPrefix("Lage_log.csv",before,after)).toEqual([]);
    expect(after.filter(row=>row[9]===card.id).map(row=>row.slice(1))).toEqual([
      [actor,card.humanId,label,"Einsatz erstellt","Neu","","","Feldkirchen",card.id],
      [actor,card.humanId,label,"Status gewechselt","Neu","In Bearbeitung","","",card.id]]);
    const history=(await db.query("SELECT revision,action,snapshot FROM public.incident_history WHERE incident_id=$1 ORDER BY revision",[card.id])).rows;
    expect(history.map(r=>[Number(r.revision),r.action,r.snapshot.title,r.snapshot.column_id])).toEqual([[0,"create",label,"neu"],[1,"status",label,"in-bearbeitung"]]);
    const taskName="Aufg_log_S2.csv",taskBefore=await rows(taskName,taskName,true);
    const data={title:label+" Aufgabe",desc:'Notiz; "Test"',type:"Auftrag",responsible:"S2",status:"Neu",clientId:label};
    const options=await operationalOptions(s2.api,data);
    const {item}=await(await ok(await s2.api.post("/api/aufgaben?role=S2",options))).json();
    const replay=await(await ok(await s2.api.post("/api/aufgaben?role=S2",options))).json();
    expect(replay.item.id).toBe(item.id);
    expect(replay.dedup).toBe(true);
    const updated={...item,title:data.title+" geändert",desc:"Neue Notiz"};
    await ok(await s2.api.post("/api/aufgaben/"+item.id+"/edit?role=S2",await taskOptions(s2.api,"S2",item.id,{title:updated.title,desc:updated.desc})));
    await ok(await s2.api.post("/api/aufgaben/"+item.id+"/status?role=S2",await taskOptions(s2.api,"S2",item.id,{status:"In Bearbeitung"})));
    const taskAfter=await rows(taskName,taskName);
    delta(taskBefore,taskAfter,[
      taskRow("S2",actor,"Angelegt",item,"","Neu"),
      taskRow("S2",actor,"Bearbeitet",updated,"","Neu"),
      taskRow("S2",actor,"Status geändert",updated,"Neu","In Bearbeitung")],taskName);
    const tasks=(await db.query("SELECT revision,action,snapshot FROM public.task_history WHERE task_id=$1 ORDER BY revision",[item.id])).rows;
    expect(tasks.map(r=>[Number(r.revision),r.action,r.snapshot.status])).toEqual([[0,"create","Neu"],[1,"update","Neu"],[2,"status","In Bearbeitung"]]);
    const uploadsBefore=await rows("einsatzimport","Einsatz_upload_log.csv",true);
    const invite=await(await ok(await s2.api.post("/api/incidents/"+card.id+"/upload-invite",await cardOptions(s2.api,card.id,{ttlMinutes:30})))).json();
    const token=new URL(invite.uploadUrl).searchParams.get("t"),content=Buffer.from("SQL Journal Upload");
    const upload=await(await ok(await s2.api.post("/api/incident-upload?t="+encodeURIComponent(token),{multipart:{files:{name:"journal.txt",mimeType:"text/plain",buffer:content}}}))).json();
    expect(upload.files).toHaveLength(1);
    const uploaded=upload.files[0];
    const refs=(await db.query("SELECT original_name,byte_count,state FROM public.attachment_references WHERE id=$1",[uploaded.id])).rows;
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({original_name:"journal.txt",state:"published"});
    expect(Number(refs[0].byte_count)).toBe(content.length);
    const uploads=await rows("einsatzimport","Einsatz_upload_log.csv");
    delta(uploadsBefore,uploads,[
      [actor,"incident_upload_invite_created",invite.incidentId,"expiresAt="+new Date(invite.expiresAt).toISOString()],
      ["Mobiler Einsatzupload","incident_upload_file_uploaded",invite.incidentId,"filename=journal.txt; size="+content.length]],"Einsatz_upload_log.csv");
  }finally{await db.end().catch(()=>{});await Promise.allSettled([admin.close(),s2.close()]);}
});

test("SQL Geschäftsbuch und Meldungshistorie: Ein/Aus/Intern, Bestätigung, Aufgabenfolge und PDF",async({browser})=>{
  test.skip(process.env.E2E_CORE_SQL!=="1"||process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.GITHUB_ACTIONS!=="true",
    "Nur regulärer Core mit privater CI-Datenbank");
  test.setTimeout(120000);
  const admin=await asRole(browser,"ADMIN"),ms=await asRole(browser,"MS"),s2=await asRole(browser,"S2"),lt=await asRole(browser,"LTSTB");
  const db=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_core",user:"einfo_ci",password:"einfo_ci_only"});
  const ok=async r=>{expect(r.ok(),r.status()+": "+await r.text()).toBe(true);return r;};
  const download=async id=>await(await ok(await admin.api.get("/api/protokolle/"+id+"/download"))).text();
  const history=async()=>validateJournalCsv(await download("meldungsverlauf"),"protocol.csv");
  const label=uniq("SQL-GZ"),entries=[];
  try{
    await db.connect();
    const before=await history();
    for(const [richtung,anvon,ergehtAnText] of [["ein","FF Poitschach",""],["aus","Stab","Gemeinde"],["intern","",""]]){
      const information=label+" "+richtung;
      const result=await createProtocolApi(ms.api,{richtung,anvon,ergehtAnText,information,
        infoTyp:richtung==="ein"?"Lagemeldung":"Information",ergehtAn:richtung==="ein"?["S2"]:[],
        ...(richtung==="intern"?{extra:{uebermittlungsart:{ein:false,aus:false,intern:true,kanalNr:""}}}:{}),
      });
      expect(result.ok,JSON.stringify(result)).toBe(true);
      entries.push({...result,richtung,information,anvon,ergehtAnText});
    }
    const [incoming,outgoing,internal]=entries;
    const changed=label+'; Korrektur "Österreich"';
    const edit=async(api,entry,data)=>ok(await api.put("/api/protocol/"+entry.nr,await protocolOptions(api,entry.nr,data)));
    const finalize=async(entry)=>ok(await ms.api.post("/api/protocol/"+entry.nr+"/finalize",await protocolOptions(ms.api,entry.nr,{})));
    await edit(ms.api,incoming,{information:changed,betreff:changed,anmerkungen:"Neue Auszeichnung"});
    await edit(ms.api,incoming,{prioritaet:true});
    const unchanged=await history();
    await edit(ms.api,incoming,{prioritaet:true});
    expect(await history()).toEqual(unchanged);
    await edit(lt.api,outgoing,{otherRecipientConfirmation:{confirmed:true}});
    // Match the real editor closing: the next actor must not take over a
    // still-live LTSTB edit lease.
    await ok(await lt.api.delete("/api/protocol/"+outgoing.nr+"/lock",await protocolOptions(lt.api,outgoing.nr,{})));
    await finalize(outgoing);
    await finalize(incoming);
    const tasks=(await(await ok(await s2.api.get("/api/aufgaben?role=S2"))).json()).items;
    const associated=tasks.find(t=>Number(t.meta?.protoNr)===incoming.nr);
    expect(associated).toBeTruthy();
    const complete=()=>taskOptions(s2.api,"S2",associated.id,{status:"Erledigt"}).then(options=>s2.api.post("/api/aufgaben/"+associated.id+"/status?role=S2",options));
    await ok(await complete());
    const completed=await history();
    await ok(await complete());
    expect(await history()).toEqual(completed);
    const print=await(await ok(await ms.api.post("/api/protocol/"+incoming.nr+"/print",await protocolOptions(ms.api,incoming.nr,{recipients:["S2"]})))).json();
    expect(print.file).toMatch(/\.pdf$/);
    expect(print.pages).toBeGreaterThan(0);
    const final=await history();
    expect(checkUnchangedPrefix("protocol.csv",before,final)).toEqual([]);
    const mine=entry=>final.filter(row=>row[36]===entry.id);
    expect(mine(incoming).map(r=>[r[1],r[7],r[13],r[19],r[22],r[4]])).toEqual([
      ["create",user("MS").displayName,incoming.information,"","",""],
      ["update",user("MS").displayName,changed,"","",""],
      ["update",user("MS").displayName,changed,"","",""],
      ["ms_done",user("MS").displayName,changed,"x","",""],
      ["update",user("S2").displayName,changed,"x","x",""],
      ["print",user("MS").displayName,changed,"x","x","x"]]);
    expect(mine(outgoing).map(r=>r[1])).toEqual(["create","update","ms_done"]);
    expect(mine(outgoing)[1][35]).toBe(user("LTSTB").displayName);
    expect(mine(internal).map(r=>[r[1],r[8],r[9]])).toEqual([["create","",""]]);
    const persisted=(await db.query("SELECT entry_id,revision,action,snapshot FROM public.protocol_history WHERE entry_id=ANY($1::uuid[]) ORDER BY entry_id,revision",[entries.map(e=>e.id)])).rows;
    const incomingHistory=persisted.filter(r=>r.entry_id===incoming.id);
    expect(incomingHistory.map(r=>[Number(r.revision),r.action,r.snapshot.content])).toEqual([
      [0,"create",incoming.information],[1,"edit",changed],[2,"edit",changed],[3,"ms_done",changed],[4,"task-completed",changed]]);
    const receipts=(await db.query("SELECT printed_revision,success,page_count,file_name FROM public.protocol_print_history WHERE entry_id=$1 AND print_mode='bundle'",[incoming.id])).rows;
    expect(receipts).toEqual([expect.objectContaining({printed_revision:"4",success:true,page_count:print.pages,file_name:print.file})]);
    const business=await download("geschaeftsbuch");
    expect(verifyBusinessCsv(business,await listProtocols(ms.api))).toEqual([]);
    const rows=validateJournalCsv(business,"Geschaeftsbuch.csv");
    expect(rows.find(r=>r[0]===String(incoming.nr)).slice(3,7)).toEqual(["x","",incoming.anvon,changed]);
    expect(rows.find(r=>r[0]===String(outgoing.nr)).slice(3,7)).toEqual(["","x",outgoing.ergehtAnText,outgoing.information]);
    expect(rows.find(r=>r[0]===String(internal.nr)).slice(3,7)).toEqual(["","","",internal.information]);
    for(const [id,name] of [["geschaeftsbuch","Geschaeftsbuch.csv"],["meldungsverlauf","protocol.csv"],["lage","Lage_log.csv"]]){
      const xlsx=await ok(await admin.api.get("/api/protokolle/"+id+"/download?format=xlsx"));
      expect(xlsx.headers()["content-disposition"]).toContain(name.replace(/\.csv$/,".xlsx"));
      assertJournalWorkbook(await xlsx.body(),await download(id),name);
    }
  }finally{await db.end().catch(()=>{});await Promise.allSettled([admin.close(),ms.close(),s2.close(),lt.close()]);}
});

test("SQL Kontaktjournal: Operationen und unveränderliche Config-Audit-Zeilen",async({browser})=>{
  test.skip(process.env.E2E_CORE_SQL!=="1"||process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.GITHUB_ACTIONS!=="true",
    "Nur regulärer Core mit privater CI-Datenbank");
  const admin=await asRole(browser,"ADMIN");
  const db=new pg.Client({host:"127.0.0.1",port:5432,database:"einfo_config",user:"einfo_ci",password:"einfo_ci_only"});
  const ok=async r=>{expect(r.ok(),r.status()+": "+await r.text()).toBe(true);return r;};
  const rows=async()=>validateJournalCsv(await(await ok(await admin.api.get("/api/protokolle/kontakte/download"))).text(),"contacts_audit.csv");
  try{
    await db.connect();
    const before=await rows(),label=uniq("SQL Kontakt");
    const contact=await(await ok(await admin.api.post("/api/contacts",{data:{display_name:label}}))).json();
    const url="/api/contacts/"+contact.id;
    await ok(await admin.api.post(url,{data:{display_name:label+" geändert"}}));
    expect((await(await ok(await admin.api.get(url))).json()).item.display_name).toBe(label+" geändert");
    await ok(await admin.api.post(url+"/active",{data:{is_active:false}}));
    await ok(await admin.api.delete(url));
    expect((await admin.api.get(url)).status()).toBe(404);
    const after=await rows();
    expect(checkUnchangedPrefix("contacts_audit.csv",before,after)).toEqual([]);
    const expected=[["create","ok",""],["update","ok",""],["read_detail","ok","visibility=full"],
      ["set_active","ok","is_active=false"],["delete","ok",""],["read_detail","forbidden_or_not_found",""]];
    const id=String(contact.id);
    expect(after.slice(before.length).map(r=>r.slice(1))).toEqual(expected.map(([action,result,detail])=>["Administrator","ADMIN",action,id,result,detail]));
    const stored=(await db.query("SELECT action,metadata FROM public.system_audit WHERE action LIKE 'contact-journal.%' AND metadata->>'contact_id'=$1 ORDER BY recorded_at,id",[id])).rows;
    expect(stored.map(r=>[r.action.slice("contact-journal.".length),r.metadata.result,r.metadata.detail])).toEqual(expected);
  }finally{await db.end().catch(()=>{});await admin.close();}
});
