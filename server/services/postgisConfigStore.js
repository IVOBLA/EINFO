// Only Geo console options are mutable here. DB connection bootstrap is
// installer-owned and never read from this former legacy configuration.
import {readDatabaseBootstrap,publicDatabaseTarget} from "../db/registry.mjs";
import {cleanPostgisOptions as clean,DEFAULT_CONFIG,DEFAULT_AVAILABILITY} from "../utils/postgisOptions.mjs";
import {createConfigModuleStore} from "./configModuleStore.mjs";
export function createPostgisOptionsStore(store=createConfigModuleStore("postgisOptions")){
  return Object.freeze({
    async get(){return clean(await store.get());},
    async save(partial,actor){
      return store.update(current=>clean({...current,...partial,region:current.region,
        availability:{...current.availability,...partial?.availability}}),actor);
    },
  });
}
const store=createPostgisOptionsStore();
export const loadConfig=store.get;
export const saveConfig=store.save;
export function sanitizeForFrontend(config){
  let target;
  try{target=publicDatabaseTarget(readDatabaseBootstrap(process.env,["geo"]).geo);}catch{target={role:"geo",database:"einfo_geo",host:null,port:null};}
  return {...clean(config),...target,connectionManaged:true};
}
export {DEFAULT_CONFIG,DEFAULT_AVAILABILITY};
