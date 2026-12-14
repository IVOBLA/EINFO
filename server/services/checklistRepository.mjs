import {createHash,randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {parseChecklist,exportChecklist} from "./checklistTransfer.mjs";
export const START_CHECKLIST="__stabsbeginn__";
export const CHECKLIST_ROLES=Object.freeze(["S1","S2","S3","S4","S5","S6","LTSTB","LTSTBSTV","EL"]);
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export function checklistRole(role){if(!CHECKLIST_ROLES.includes(role))throw fail("Ungültige Stabsrolle");return role;}
const columns="id::text,incident_type,role_id,title,description,task_type,due_minutes,repeat_minutes,sort_order,active";
const revision=items=>createHash("sha256").update(JSON.stringify(items)).digest("hex");
const key=i=>JSON.stringify([i.incident_type,i.title]);
function str(v,max,label,{required=false}={}){
  if(typeof v!=="string"||v.length>max||v.includes("\0")||required&&!v.trim())throw fail(label+" ungültig");
  return v.trim();
}
function minutes(v,min,max,label){
  if(v===null||v===""||v===undefined)return null;
  if(!Number.isInteger(v)||v<min||v>max)throw fail(label+" außerhalb "+min+"–"+max);
  return v;
}
export function normalizeChecklistItem(raw,types,{allowOrphan=false}={}){
  if(!raw||Array.isArray(raw)||typeof raw!=="object")throw fail("Ungültiger Eintrag");
  const incident_type=str(raw.incident_type??START_CHECKLIST,500,"Katastrophenkategorie",{required:true});
  if(incident_type!==START_CHECKLIST&&!types.includes(incident_type)&&!allowOrphan)throw fail("Katastrophenkategorie nicht im Katalog");
  const sort_order=raw.sort_order??0;
  if(!Number.isSafeInteger(sort_order)||sort_order<0||sort_order>2147483647)throw fail("Reihenfolge ungültig");
  if(raw.active!==undefined&&typeof raw.active!=="boolean")throw fail("Aktiv ungültig");
  return {incident_type,title:str(raw.title,200,"Titel",{required:true}),
    description:str(raw.description??"",4000,"Beschreibung"),task_type:str(raw.task_type||"Auftrag",200,"Typ",{required:true}),
    due_minutes:minutes(raw.due_minutes,1,10080,"Frist"),repeat_minutes:minutes(raw.repeat_minutes,15,1440,"Wiederholung"),
    sort_order,active:raw.active??true};
}
async function types(client){return (await client.query("SELECT name FROM public.disaster_categories ORDER BY sort_order,name")).rows.map(x=>x.name);}
async function roleRows(client,role){return (await client.query("SELECT "+columns+" FROM public.checklist_items WHERE role_id=$1 ORDER BY incident_type,sort_order,id",[role])).rows;}
function state(items,disasterCategories){return {items,disasterCategories,incidentTypes:disasterCategories,revision:revision(items)};}
const values=i=>[i.incident_type,i.title,i.description,i.task_type,i.due_minutes,i.repeat_minutes,i.sort_order,i.active];
async function writeRows(client,role,items,current){
  // Delete only explicitly removed rows; retain IDs for every edited row.
  const kept=new Set(items.map(i=>i.id).filter(Boolean));
  await client.query("DELETE FROM public.checklist_items WHERE role_id=$1 AND NOT(id::text=ANY($2::text[]))",[role,[...kept]]);
  // Temporarily free unique keys for renames/swaps, in the same transaction.
  const old=new Map(current.map(i=>[i.id,i]));
  for(const item of items)if(item.id&&key(item)!==key(old.get(item.id)))
    await client.query("UPDATE public.checklist_items SET title=$3 WHERE role_id=$1 AND id=$2",[role,item.id,randomUUID()]);
  for(const item of items){
    if(item.id)await client.query(`UPDATE public.checklist_items SET incident_type=$3,title=$4,description=$5,task_type=$6,
      due_minutes=$7,repeat_minutes=$8,sort_order=$9,active=$10,changed_at=clock_timestamp() WHERE role_id=$1 AND id=$2`,[role,item.id,...values(item)]);
    else await client.query(`INSERT INTO public.checklist_items(role_id,incident_type,title,description,task_type,due_minutes,repeat_minutes,sort_order,active)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[role,...values(item)]);
  }
}
export function planChecklistImport(parsed,current,catalog,mode){
  if(!["merge","replace"].includes(mode))throw fail("Importmodus ungültig");
  const old=new Map(current.map(i=>[key(i),i])),seen=new Set(),next=mode==="merge"?new Map(old):new Map();
  const rows=parsed.map(row=>{
    if(row.error)return {row:row.number,status:"Fehler",error:row.error};
    try{
      const item=normalizeChecklistItem(row.item,catalog),k=key(item);
      if(seen.has(k))throw fail("Doppelter Titel je Katastrophenkategorie in Datei");
      seen.add(k);
      const previous=old.get(k);
      const status=!previous?"neu":Object.keys(item).every(f=>item[f]===previous[f])?"unverändert":"ändert";
      next.set(k,{...item,id:previous?.id??null});
      return {row:row.number,title:item.title,incidentType:item.incident_type,status};
    }catch(error){return {row:row.number,status:"Fehler",error:error.message};}
  });
  const errors=rows.filter(r=>r.status==="Fehler").length;
  return {rows,errors,total:rows.length,result:[...next.values()],removed:mode==="replace"?current.filter(i=>!next.has(key(i))).length:0};
}
export function createChecklistRepository({read=withConfigDbClient,transaction=configTransaction}={}){
  async function get(role){checklistRole(role);return read(async client=>state(await roleRows(client,role),await types(client)));}
  async function update(role,input,actor){
    checklistRole(role);
    if(!Array.isArray(input?.items)||input.items.length>2000)throw fail("Maximal 2000 Checklisteneinträge");
    if(!actor)throw fail("Benutzer-ID fehlt",401);
    return transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(71362,3)");
      await client.query("SELECT pg_advisory_xact_lock(71365,hashtext($1))",[role]);
      const current=await roleRows(client,role),catalog=await types(client);
      if(input.revision!==revision(current))throw fail("Checkliste wurde bereits geändert. Bitte neu laden.",409);
      const old=new Map(current.map(i=>[i.id,i])),seen=new Set(),ids=new Set();
      const items=input.items.map(raw=>{
        const id=raw?.id==null?null:String(raw.id),previous=old.get(id);
        if(id&&(!previous||ids.has(id)))throw fail("Ungültige Eintrags-ID");
        const item=normalizeChecklistItem(raw,catalog,{allowOrphan:!!previous&&previous.incident_type===raw.incident_type});
        if(seen.has(key(item)))throw fail("Doppelter Titel je Katastrophenkategorie");
        seen.add(key(item));if(id)ids.add(id);
        return {...item,id};
      });
      await writeRows(client,role,items,current);
      const saved=await roleRows(client,role);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'checklist.update','config','completed',$2,$3::jsonb)`,[String(actor),randomUUID(),JSON.stringify({role,count:saved.length})]);
      return state(saved,catalog);
    });
  }
  async function exportRole(role,format){checklistRole(role);return {text:exportChecklist((await get(role)).items,format)};}
  function importInput(input){
    const mode=input?.mode??"merge";
    if(!["merge","replace"].includes(mode))throw fail("Importmodus ungültig");
    return {parsed:parseChecklist(input?.text,input?.format),mode};
  }
  function previewState(role,input,parsed,mode,current,catalog){
    const plan=planChecklistImport(parsed,current,catalog,mode);
    const token=createHash("sha256").update(JSON.stringify([role,mode,input.format,input.text,revision(current),catalog])).digest("hex");
    return {plan,token};
  }
  async function preview(role,input){
    checklistRole(role);const {parsed,mode}=importInput(input);
    return read(async client=>{
      const {plan,token}=previewState(role,input,parsed,mode,await roleRows(client,role),await types(client));
      const {result,...visible}=plan;
      return {...visible,token,tooMany:result.length>2000};
    });
  }
  async function importRole(role,input,actor){
    checklistRole(role);if(!actor)throw fail("Benutzer-ID fehlt",401);
    const {parsed,mode}=importInput(input);
    if(mode==="replace"&&input.confirmReplace!==true)throw fail("Ersetzen ausdrücklich bestätigen");
    return transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(71362,3)");
      await client.query("SELECT pg_advisory_xact_lock(71365,hashtext($1))",[role]);
      const current=await roleRows(client,role),catalog=await types(client);
      const {plan,token}=previewState(role,input,parsed,mode,current,catalog);
      if(input.token!==token)throw fail("Probelauf fehlt oder ist veraltet",409);
      if(plan.errors||plan.result.length>2000)throw fail("Import enthält Fehler oder zu viele Einträge");
      await writeRows(client,role,plan.result,current);
      const saved=await roleRows(client,role);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'checklist.import','config','completed',$2,$3::jsonb)`,[String(actor),randomUUID(),JSON.stringify({role,mode,count:plan.total,removed:plan.removed})]);
      return state(saved,catalog);
    });
  }
  async function activeFor(incidentType){
    return read(async client=>(await client.query(`SELECT ${columns} FROM public.checklist_items c
      WHERE active AND (incident_type=$1 OR (incident_type=$2 AND EXISTS(SELECT 1 FROM public.disaster_categories t WHERE t.name=c.incident_type)))
      ORDER BY sort_order,id`,[START_CHECKLIST,incidentType??null])).rows);
  }
  async function activeItem(id,role){
    checklistRole(role);
    return read(async client=>(await client.query(`SELECT ${columns} FROM public.checklist_items c WHERE id=$1 AND role_id=$2 AND active
      AND (incident_type=$3 OR EXISTS(SELECT 1 FROM public.disaster_categories t WHERE t.name=c.incident_type))`,[id,role,START_CHECKLIST])).rows[0]??null);
  }
  return Object.freeze({get,update,activeFor,activeItem,exportRole,preview,importRole});
}
export const checklistRepository=createChecklistRepository();
