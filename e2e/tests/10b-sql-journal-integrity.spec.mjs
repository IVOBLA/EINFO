// The normal SQL server, never an imported JSON/CSV fixture. Verify exported
// audit rows independently from API command inputs and database persistence.
import {test,expect} from "@playwright/test";
import pg from "pg";
import {asRole,cardOptions,operationalOptions,taskOptions,uniq} from "../support/helpers.mjs";
import {validateJournalCsv,checkUnchangedPrefix,taskRow} from "../support/journal-integrity.mjs";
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
