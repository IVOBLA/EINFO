// AP4 SQL persistence boundary for normalized, authorized incident commands.
// The existing board, simulation and all readers must be cut over together.
import {isDeepStrictEqual} from "node:util";
import {lockOperationalBoard} from "./operationalBoardLock.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function text(value,label,{optional=false,max=1000,empty=false}={}){
  if(optional&&value==null)return null;
  if(typeof value!=="string"||value.includes("\0")||value.length>max||(!empty&&!value.trim()))throw fail(label+" ungültig");
  return value;
}
function json(value){
  if(value===null||typeof value==="boolean"||typeof value==="string"||typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(json);
  if(value&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(Object.keys(value).sort().map(k=>[k,json(value[k])]));
  throw fail("Einsatzstellenmetadaten ungültig");
}
function normalize(input){
  if(!input||typeof input!=="object")throw fail("Einsatzstelle ungültig");
  const {latitude=null,longitude=null,sortOrder}=input;
  if((latitude===null)!==(longitude===null)||latitude!==null&&(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180))throw fail("Koordinaten ungültig");
  if(!Number.isInteger(sortOrder)||sortOrder<0||sortOrder>2147483647)throw fail("Reihenfolge ungültig");
  const columnId=text(input.columnId,"Spalte",{max:200});
  const details=json(input.details??{});
  if(!details||Array.isArray(details)||typeof details!=="object"||JSON.stringify(details).length>500000)throw fail("Einsatzstellenmetadaten ungültig");
  return {title:text(input.title,"Titel"),column_id:columnId,sort_order:sortOrder,
    incident_type:text(input.incidentType,"Einsatzart",{optional:true}),address:text(input.address,"Adresse",{optional:true,max:2000}),
    latitude,longitude,description:text(input.description??"","Beschreibung",{empty:true,max:128000}),
    notes:text(input.notes??"","Bemerkungen",{empty:true,max:128000}),details};
}
const values=d=>[d.title,d.column_id,d.sort_order,d.incident_type,d.address,d.latitude,d.longitude,d.description,d.notes,JSON.stringify(d.details)];
const identity=a=>[text(a?.id,"Benutzer-ID",{max:200}),text(a?.label,"Benutzername",{max:200})];
const checkId=id=>{if(typeof id!=="string"||!uuid.test(id))throw fail("Einsatzstellen-ID ungültig");};
function rowValue(row){return {...row,human_id:Number(row.human_id),revision:Number(row.revision)};}
async function column(client,id){
  if(!(await client.query("SELECT 1 FROM public.board_columns WHERE id=$1",[id])).rowCount)throw fail("Spalte nicht vorhanden",400);
}
export async function recordIncidentHistoryInTransaction(client,row,actor,action){
  const assigned=(await client.query("SELECT unit_id FROM public.unit_assignments WHERE scenario_id=$1 AND incident_id=$2 AND released_at IS NULL ORDER BY unit_id",[row.scenario_id,row.id])).rows.map(r=>r.unit_id);
  row={...row,human_id:Number(row.human_id),revision:Number(row.revision),assigned_unit_ids:assigned};
  await client.query(`INSERT INTO public.incident_history(incident_id,revision,action,actor_id,actor_label,snapshot)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[row.id,row.revision,action,...actor,JSON.stringify(row)]);
}
export function createOperationalIncidents({scenarios,transaction}){
  if(typeof scenarios?.withOperational!=="function"||typeof transaction!=="function")throw new TypeError("Core lifecycle/transaction required");
  async function create({scope,id,input,actor}){
    checkId(id);const d=normalize(input),by=identity(actor);
    return scenarios.withOperational(scope,async({client,next})=>{
      await lockOperationalBoard(client,scope.id);
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,71360))",[id]);
      const old=(await client.query("SELECT * FROM public.incidents WHERE id=$1",[id])).rows[0];
      if(old){
        if(old.scenario_id!==scope.id)throw fail("Einsatzstellen-ID bereits vergeben",409);
        const initial=(await client.query("SELECT actor_id,snapshot FROM public.incident_history WHERE incident_id=$1 AND revision=0",[id])).rows[0];
        if(!initial)throw fail("Einsatzstellenhistorie fehlt",503);
        if(initial.actor_id!==by[0])throw fail("Anfrage gehört anderem Benutzer",403);
        if(!Object.keys(d).every(k=>isDeepStrictEqual(d[k],initial.snapshot[k])))throw fail("Abweichende Einsatzstellendaten",409);
        return {incident:rowValue(old),replayed:true};
      }
      await column(client,d.column_id);
      const humanId=await next("incident");
      const q=await client.query(`INSERT INTO public.incidents(id,scenario_id,human_id,title,column_id,sort_order,incident_type,address,latitude,longitude,description,notes,details,closed_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,CASE WHEN $5='erledigt' THEN clock_timestamp() ELSE NULL END) RETURNING *`,[id,scope.id,humanId,...values(d)]);
      const row=rowValue(q.rows[0]);await recordIncidentHistoryInTransaction(client,row,by,"create");
      return {incident:row,replayed:false};
    });
  }
  async function revise({scope,id,expectedRevision,input,actor}){
    checkId(id); const d=normalize(input),by=identity(actor);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0||expectedRevision>=Number.MAX_SAFE_INTEGER)throw fail("Einsatzstellenrevision ungültig");
    return scenarios.withOperational(scope,async({client})=>{
      await lockOperationalBoard(client,scope.id);
      await column(client,d.column_id);
      const old=(await client.query("SELECT revision,column_id FROM public.incidents WHERE scenario_id=$1 AND id=$2 FOR UPDATE",[scope.id,id])).rows[0];
      if(!old)throw fail("Einsatzstelle nicht gefunden",404);
      if(Number(old.revision)!==expectedRevision)throw fail("Einsatzstelle wurde bereits geändert",409);
      const result=await client.query(`UPDATE public.incidents SET title=$3,column_id=$4,sort_order=$5,incident_type=$6,address=$7,latitude=$8,longitude=$9,description=$10,notes=$11,details=$12::jsonb,
        revision=revision+1,changed_at=clock_timestamp(),closed_at=CASE WHEN $4='erledigt' THEN COALESCE(closed_at,clock_timestamp()) ELSE NULL END
        WHERE scenario_id=$1 AND id=$2 RETURNING *`,[scope.id,id,...values(d)]);
      if(d.column_id==="erledigt"&&old.column_id!=="erledigt"){
        await client.query("UPDATE public.unit_assignments SET released_at=clock_timestamp() WHERE scenario_id=$1 AND incident_id=$2 AND released_at IS NULL",[scope.id,id]);
      }
      const row=rowValue(result.rows[0]);await recordIncidentHistoryInTransaction(client,row,by,old.column_id===d.column_id?"update":"status");
      return row;
    });
  }
  async function list({scenarioId}){
    text(scenarioId,"Ereignis-ID",{max:200});
    return transaction(async client=>(await client.query(`SELECT i.* FROM public.incidents i JOIN public.board_columns c ON c.id=i.column_id WHERE i.scenario_id=$1 ORDER BY c.sort_order,i.sort_order,i.human_id`,[scenarioId])).rows.map(rowValue));
  }
  async function history({scenarioId,id}){
    text(scenarioId,"Ereignis-ID",{max:200});checkId(id);
    return transaction(async client=>{
      const r=await client.query("SELECT h.* FROM public.incident_history h JOIN public.incidents i ON i.id=h.incident_id WHERE i.scenario_id=$1 AND i.id=$2 ORDER BY h.revision",[scenarioId,id]);
      if(!r.rowCount)throw fail("Einsatzstellenhistorie nicht gefunden",404);
      return r.rows.map(row=>({...row,revision:Number(row.revision)}));
    });
  }
  return Object.freeze({create,revise,list,history});
}
