// Contact access/operation history belongs to Config SQL, not a parallel CSV.
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
const headers=["timestamp","user","roles","action","contact_id","result","detail"];
const cell=value=>{
  let v=String(value??"").replace(/\r?\n|\r/g," ").trim();
  if(/^[\x00-\x20]*[=+\-@]/.test(v)||/^[\t\r\n]/.test(v))v="'"+v;
  return /[;"]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;
};
export const projectContactJournal=rows=>[headers.join(";"),...rows.map(row=>[
  new Date(row.recorded_at).toISOString(),row.metadata.user,row.metadata.roles,row.action.slice("contact-journal.".length),
  row.metadata.contact_id,row.metadata.result,row.metadata.detail
].map(cell).join(";"))].join("\n")+"\n";
export function createContactJournal({read=withConfigDbClient,transaction=configTransaction}={}){
  async function append({actor,user,roles,action,contact_id="",result="ok",detail=""}){
    if(typeof actor!=="string"||!actor.trim()||!/^\w+$/.test(action))throw Error("Ungültiger Kontakt-Journalvorgang");
    // Do not persist unexpected database errors (which can contain secrets).
    const metadata={user,roles:roles.join(","),contact_id:String(contact_id),result,detail:result==="error"?"Kontaktvorgang fehlgeschlagen":String(detail)};
    await transaction(client=>client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
      VALUES($1,$2,'config',$3,$4,$5::jsonb)`,[actor,"contact-journal."+action,result==="ok"?"completed":"failed",randomUUID(),JSON.stringify(metadata)]));
  }
  async function csv(){
    const rows=await read(async client=>(await client.query(`SELECT recorded_at,action,metadata FROM public.system_audit
      WHERE action LIKE 'contact-journal.%' ORDER BY recorded_at,id`)).rows);
    return projectContactJournal(rows);
  }
  return Object.freeze({append,csv});
}
export const contactJournal=createContactJournal();
