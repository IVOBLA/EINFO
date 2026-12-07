import {randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";

const moduleName="mailRules";
const fields=new Set(["subject","body","from"]);
const fail=(message,status=400)=>Object.assign(Error(message),{status});

export function validateMailRules(input){
  const {minScore,rules}=input??{};
  if(!Number.isInteger(minScore)||minScore<1||minScore>100)
    throw fail("Mindestpunktzahl muss eine ganze Zahl zwischen 1 und 100 sein");
  if(!Array.isArray(rules)||rules.length>50)throw fail("Höchstens 50 Regeln sind zulässig");
  const names=new Set();
  return {minScore,rules:rules.map((rule,index)=>{
    const name=typeof rule?.name==="string"?rule.name.trim():"";
    if(!name||name.length>100||name.includes("\0"))throw fail(`Regel ${index+1}: Name muss 1 bis 100 Zeichen haben`);
    const key=name.toLowerCase();
    if(names.has(key))throw fail(`Regelname „${name}“ ist bereits vergeben`);
    names.add(key);
    if(!Array.isArray(rule.patterns)||rule.patterns.length<1||rule.patterns.length>50)
      throw fail(`Regel „${name}“ benötigt 1 bis 50 Muster`);
    const patterns=rule.patterns.map(pattern=>{
      if(typeof pattern!=="string"||!pattern.trim()||pattern.length>200||pattern.includes("\0"))
        throw fail(`Muster der Regel „${name}“ muss 1 bis 200 Zeichen haben`);
      try{new RegExp(pattern,"i");}
      catch{throw fail(`Regel „${name}“: Ungültiger regulärer Ausdruck „${pattern}“`);}
      return pattern;
    });
    if(!Array.isArray(rule.fields)||!rule.fields.length||rule.fields.some(field=>!fields.has(field)))
      throw fail(`Regel „${name}“ benötigt Betreff, Inhalt oder Absender als Feld`);
    if(!Number.isInteger(rule.weight)||rule.weight< -10||rule.weight>10)
      throw fail(`Gewicht der Regel „${name}“ muss eine ganze Zahl zwischen −10 und 10 sein`);
    return {name,patterns,fields:[...new Set(rule.fields)],weight:rule.weight};
  })};
}

export function createConfigMailRulesStore({read=withConfigDbClient,transaction=configTransaction}={}){
  async function load(client){
    const row=(await client.query(`SELECT COALESCE(s.settings,d.settings) AS settings,s.revision
      FROM public.module_defaults d LEFT JOIN public.module_settings s USING(module) WHERE d.module=$1`,[moduleName])).rows[0];
    if(!row)throw fail("Mail-Auswerteregeln nicht verfügbar",503);
    const settings=Array.isArray(row.settings)?{minScore:1,rules:row.settings}:row.settings;
    try{return {...validateMailRules(settings),revision:Number(row.revision??0),isDefault:row.revision===null};}
    catch(error){throw fail("Gespeicherte Auswerteregeln sind ungültig: "+error.message,503);}
  }
  async function get(){return read(load);}
  async function save(input,actor,expectedRevision){
    const settings=validateMailRules(input);
    actor=String(actor??"");
    if(!actor.trim()||actor.length>200||actor.includes("\0"))throw fail("Benutzer-ID fehlt",401);
    if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)throw fail("Ungültige Regelrevision");
    return transaction(async client=>{
      await client.query("SELECT pg_advisory_xact_lock(71363,hashtext($1))",[moduleName]);
      const current=await load(client);
      if(current.revision!==expectedRevision)throw fail("Auswerteregeln wurden geändert. Bitte neu laden.",409);
      const {rows:[row]}=await client.query(`INSERT INTO public.module_settings(module,revision,settings,changed_by)
        VALUES($1,1,$2::jsonb,$3) ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,
        revision=module_settings.revision+1,changed_by=EXCLUDED.changed_by,changed_at=clock_timestamp()
        RETURNING revision`,[moduleName,JSON.stringify(settings),actor]);
      const revision=Number(row.revision);
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'mailRules.update','config','completed',$2,$3::jsonb)`,[actor,randomUUID(),JSON.stringify({revision})]);
      return {...settings,revision,isDefault:false};
    });
  }
  return {get,save};
}
const store=createConfigMailRulesStore();
export const loadMailRules=store.get;
export const saveMailRules=store.save;
