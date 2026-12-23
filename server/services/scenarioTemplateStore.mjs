import {validPackKey} from "./experimentalScenarioConfig.mjs";
import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
const fail=(message,status)=>Object.assign(Error(message),{status});
const key=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(v);
const validActor=v=>Number.isSafeInteger(Number(v))&&Number(v)>0;
export function validateScenarioTemplate(template){
  if(!template||Array.isArray(template)||typeof template!=="object"||!key(template.id)||
    typeof template.title!=="string"||!template.title.trim()||template.title.length>200||
    (template.difficulty!==undefined&&!["easy","medium","hard"].includes(template.difficulty))||
    (template.mode!==undefined&&!["free","guided","realtime"].includes(template.mode))||
    (template.experimental_szenariopack?.packFile!==undefined&&!validPackKey(template.experimental_szenariopack.packFile))||
    Buffer.byteLength(JSON.stringify(template))>524288)throw fail("Ungültige Szenariovorlage",400);
  return template;
}
const normalize=row=>({template:row.template,revision:Number(row.revision)});
export const listScenarioTemplates=async c=>(await c.query("SELECT template,revision FROM public.scenario_templates WHERE exercise ORDER BY template_key")).rows.map(normalize);
async function audit(c,actor,action,id,revision){
  await c.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
    VALUES($1,$2,'config','completed',$3,$4::jsonb)`,[String(actor),action,randomUUID(),JSON.stringify({id,revision})]);
}
// Speichert eine Vorlage in einer bereits offenen Config-Transaktion.
export async function saveScenarioTemplate(c,template,revision,actor){
  validateScenarioTemplate(template);
  if(!validActor(actor))throw fail("Benutzer-ID fehlt",401);
  if(!Number.isSafeInteger(revision)||revision<0)throw fail("Revision fehlt",400);
  await c.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",["scenario-template:"+template.id]);
  const packKey=template.experimental_szenariopack?.packFile;
  if(packKey){
    const exists=(await c.query("SELECT COALESCE(s.settings,d.settings) ? $1 AS present FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module) WHERE d.module='scenarioPacks'",[packKey])).rows[0]?.present;
    if(!exists)throw fail("Szenariopack nicht gefunden",400);
  }
  const current=(await c.query("SELECT revision,exercise FROM public.scenario_templates WHERE template_key=$1 FOR UPDATE",[template.id])).rows[0];
  if((current&&!current.exercise)||Number(current?.revision||0)!==revision)throw fail("Vorlage wurde zwischenzeitlich geändert",409);
  const row=current
    ?(await c.query("UPDATE public.scenario_templates SET title=$2,template=$3::jsonb,revision=revision+1 WHERE template_key=$1 RETURNING template,revision",[template.id,template.title,JSON.stringify(template)])).rows[0]
    :(await c.query("INSERT INTO public.scenario_templates(title,exercise,template) VALUES($1,true,$2::jsonb) RETURNING template,revision",[template.title,JSON.stringify(template)])).rows[0];
  await audit(c,actor,"scenario-template.save",template.id,Number(row.revision));
  return normalize(row);
}
export function createScenarioTemplateStore({read=withConfigDbClient,transaction=configTransaction}={}){
  const list=()=>read(listScenarioTemplates);
  async function get(id){
    if(!key(id))throw fail("Ungültige Vorlagen-ID",400);
    return read(async c=>{const r=(await c.query("SELECT template,revision FROM public.scenario_templates WHERE exercise AND template_key=$1",[id])).rows[0];return r?normalize(r):null;});
  }
  const save=(template,revision,actor)=>transaction(c=>saveScenarioTemplate(c,template,revision,actor));
  async function remove(id,revision,actor){
    if(!key(id)||!Number.isSafeInteger(revision)||revision<1)throw fail("Ungültige Vorlagen-ID oder Revision",400);
    if(!validActor(actor))throw fail("Benutzer-ID fehlt",401);
    return transaction(async c=>{
      await c.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",["scenario-template:"+id]);
      const row=(await c.query("DELETE FROM public.scenario_templates WHERE exercise AND template_key=$1 AND revision=$2 RETURNING revision",[id,revision])).rows[0];
      if(!row)throw fail("Vorlage fehlt oder wurde geändert",409);
      await audit(c,actor,"scenario-template.delete",id,Number(row.revision));
      return true;
    });
  }
  return Object.freeze({list,get,save,remove});
}
