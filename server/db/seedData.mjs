// Authoritative repository defaults only. No live data or credential files.
// Source files are staged explicitly by the installer. The migration runs
// once within applyDatabaseMigrations' transaction, not at every service start.
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
const root=new URL("../data/",import.meta.url);
const sources=Object.freeze({
  units:"conf/vehicles.json",types:"conf/types.json",roles:"initial/User_roles.json",locations:"conf/group_locations.json",
  autoImport:"conf/auto-import.json",autoPrint:"conf/auto-print.json",mailRules:"conf/mail-rules.json",
  mailSchedule:"conf/mail-schedule.json",apiSchedule:"conf/api-schedule.json",aiAnalysis:"conf/ai-analysis.json",
  uiTheme:"conf/ui_theme.json",weatherCategories:"conf/weather-categories.json",worker:"conf/worker_config.json",
  filteringRules:"conf/filtering_rules.json",
});
export const seedSourceFiles=Object.freeze(Object.values(sources).map(p=>"server/data/"+p));
async function load(name){return JSON.parse((await readFile(new URL(sources[name],root),"utf8")).replace(/^\uFEFF/,""));}
export async function readRepositorySeeds(){
  return Object.fromEntries(await Promise.all(Object.keys(sources).map(async name=>[name,await load(name)])));
}
export async function seedConfigDefaults(client){
  const all=await readRepositorySeeds();
  const groups=[
    ["units","unit_templates",["id","label","organization","crew","sort_order"],all.units.map((v,i)=>[v.id,v.label,v.ort,v.mannschaft,i])],
    ["types","incident_types",["name","sort_order"],all.types.map((v,i)=>[v,i])],
    ["roles","roles",["id","label","sort_order"],all.roles.roles.map((v,i)=>[v.id,v.label,i])],
    ["roles","role_app_permissions",["role_id","app","permission"],all.roles.roles.flatMap(v=>Object.entries(v.apps).map(([app,permission])=>[v.id,app,permission]))],
    ["locations","group_locations",["name","lat","lon"],Object.entries(all.locations).map(([name,v])=>[name,v.lat,v.lon])],
  ];
  for(const [key,table,columns,rows] of groups){
    if(!rows.length||rows.some(r=>r.some(v=>v===undefined||v===null)))throw Error("Unvollständiger Seed: "+key);
    for(const row of rows){
      const result=await client.query("INSERT INTO public."+table+"("+columns.join(",")+") VALUES("+row.map((_,i)=>"$"+(i+1)).join(",")+") RETURNING "+columns.join(","),row);
      if(result.rows&&JSON.stringify(columns.map(c=>result.rows[0]?.[c]))!==JSON.stringify(row))throw Error("Seed-Prüfung fehlerhaft: "+key);
    }
    await manifest(client,key,table,rows);
  }
  // File-backed modules retain their current authority until the dedicated
  // AP5 cutover. Store only approved, inactive default templates in Config.
  for(const key of Object.keys(sources).filter(k=>!["units","types","roles","locations"].includes(k))){
    const content=all[key];
    if((key==="mailSchedule"||key==="apiSchedule")&&content.some(row=>row.enabled===true||row.lastRunAt||row.lastSentAt))
      throw Error("Aktive oder bereits ausgeführte externe Aufgaben sind kein Installations-Seed");
    await client.query("INSERT INTO public.module_defaults(module,settings) VALUES($1,$2::jsonb)",[key,JSON.stringify(content)]);
    await manifest(client,key,"module_defaults",[content]);
  }
}
async function manifest(client,key,table,rows){
  const sha=createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  await client.query("INSERT INTO einfo_meta.seed_manifest(source,target,seed_version,row_count,sha256) VALUES($1,$2,1,$3,$4)",
    [sources[key],table,rows.length,sha]);
}
