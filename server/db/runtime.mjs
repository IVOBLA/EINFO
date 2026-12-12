// One registry for all in-process SQL consumers. No old postgis.json fallback.
import pg from "pg";
import {invalidateRequestData} from "../utils/requestDataCache.mjs";
import { createDatabaseRegistry } from "./registry.mjs";

const configChangeListeners=new Set();
export function onConfigTableChanged(listener){
  configChangeListeners.add(listener);return ()=>configChangeListeners.delete(listener);
}
function configInvalidated(table){
  invalidateRequestData();
  if(typeof table==="string")for(const listener of configChangeListeners){
    try{listener(table);}catch{/* notification failures never break the pool */}
  }
}
export const databaseRegistry = createDatabaseRegistry({ Pool: pg.Pool, onConfigCacheInvalidation: configInvalidated });
export const {
  corePool, geoPool, configPool,
  withCoreDbClient, withGeoDbClient, withConfigDbClient,
  coreTransaction, coreRollbackTransaction, geoTransaction, configTransaction,
} = databaseRegistry;
