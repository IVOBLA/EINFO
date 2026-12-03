// Only Geo console options are mutable here. DB connection bootstrap is
// installer-owned and never read from this former legacy configuration.
import fs from "node:fs/promises";
import path from "node:path";
import {readDatabaseBootstrap,publicDatabaseTarget} from "../db/registry.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
const DEFAULT_AVAILABILITY=Object.freeze({okTtlMs:300000,failTtlMs:15000,queryTimeoutMs:2000});
const DEFAULT_CONFIG=Object.freeze({schema:"public",statementTimeoutMs:5000,maxRows:200,logSql:false,logResponse:false,
  logErrors:true,persistLogs:true,maskSensitive:true,availability:DEFAULT_AVAILABILITY});
let configFilePath="";
export function initConfigStore(dataDir){configFilePath=path.join(dataDir,"conf","postgis-options.json");}
const bounded=(value,defaultValue,min,max)=>{
  const num=Number(value);
  return Number.isSafeInteger(num)?Math.min(max,Math.max(min,num)):defaultValue;
};
function clean(value={}){
  const flags={};
  for(const key of ["logSql","logResponse","logErrors","persistLogs","maskSensitive"])
    flags[key]=typeof value[key]==="boolean"?value[key]:DEFAULT_CONFIG[key];
  return {schema:["public","einfo","einfo_local"].includes(value.schema)?value.schema:"public",
    statementTimeoutMs:bounded(value.statementTimeoutMs,5000,100,60000),maxRows:bounded(value.maxRows,200,1,10000),...flags,
    availability:{okTtlMs:bounded(value.availability?.okTtlMs,300000,1000,3600000),
      failTtlMs:bounded(value.availability?.failTtlMs,15000,1000,3600000),
      queryTimeoutMs:bounded(value.availability?.queryTimeoutMs,2000,500,60000)}};
}
export async function loadConfig(){
  try{return clean(JSON.parse(await fs.readFile(configFilePath,"utf8")));}
  catch(error){if(error.code==="ENOENT")return clean();throw Error("Geo-Konsolenkonfiguration nicht lesbar");}
}
export async function saveConfig(partial){
  const existing=await loadConfig();
  const merged=clean({...existing,...partial,availability:{...existing.availability,...partial.availability}});
  await fs.mkdir(path.dirname(configFilePath),{recursive:true});
  await writeFileAtomic(configFilePath,JSON.stringify(merged,null,2),"utf8",{mode:0o600});
  return merged;
}
export function sanitizeForFrontend(config){
  let target;
  try{target=publicDatabaseTarget(readDatabaseBootstrap(process.env,["geo"]).geo);}catch{target={role:"geo",database:"einfo_geo",host:null,port:null};}
  return {...clean(config),...target,connectionManaged:true};
}
export {DEFAULT_CONFIG,DEFAULT_AVAILABILITY};
