// Only Geo console options are mutable here. DB connection bootstrap is
// installer-owned and never read from this former legacy configuration.
import fs from "node:fs/promises";
import path from "node:path";
import {readDatabaseBootstrap,publicDatabaseTarget} from "../db/registry.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {cleanPostgisOptions as clean,DEFAULT_CONFIG,DEFAULT_AVAILABILITY} from "../utils/postgisOptions.mjs";
let configFilePath="";
export function initConfigStore(dataDir){configFilePath=path.join(dataDir,"conf","postgis-options.json");}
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
