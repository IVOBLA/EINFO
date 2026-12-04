// One registry for all in-process SQL consumers. No old postgis.json fallback.
import pg from "pg";
import {invalidateRequestData} from "../utils/requestDataCache.mjs";
import { createDatabaseRegistry } from "./registry.mjs";

export const databaseRegistry = createDatabaseRegistry({ Pool: pg.Pool, onConfigCacheInvalidation: invalidateRequestData });
export const {
  corePool, geoPool, configPool,
  withCoreDbClient, withGeoDbClient, withConfigDbClient,
  coreTransaction, geoTransaction, configTransaction,
} = databaseRegistry;
