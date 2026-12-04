import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {initConfigStore,saveConfig,loadConfig} from "../../server/services/postgisConfigStore.js";
import {getAvailabilityConfig,getLoggingConfig,getGeoPool} from "../server/geo/postgis_geo.js";

describe("Chatbot and Admin share non-credential PostGIS options",()=>{
  let dir,other;
  beforeEach(async()=>{
    dir=await fs.mkdtemp(path.join(os.tmpdir(),"chatbot-geo-options-"));
    other=await fs.mkdtemp(path.join(os.tmpdir(),"chatbot-other-options-"));
    await fs.mkdir(path.join(dir,"conf"));
    await fs.mkdir(path.join(other,"conf"));
    vi.stubEnv("DATA_DIR",dir);
    vi.stubEnv("EINFO_DATA_DIR",other);
    vi.stubEnv("EINFO_DB_INSTALLATION_ID","");
    initConfigStore(dir);
  });
  afterEach(async()=>{
    vi.unstubAllEnvs();
    await Promise.all([dir,other].map(p=>fs.rm(p,{recursive:true,force:true})));
  });
  it("uses Admin defaults and reloads saved settings from the actual data root",async()=>{
    const defaults=await loadConfig();
    expect(getLoggingConfig()).toMatchObject({persistLogs:defaults.persistLogs,logSql:false,maskSensitive:true});
    expect(getAvailabilityConfig()).toEqual(defaults.availability);
    await fs.writeFile(path.join(other,"conf","postgis-options.json"),JSON.stringify({persistLogs:false}));
    await saveConfig({persistLogs:true,logSql:true,logResponse:true,logErrors:false,maskSensitive:false,
      availability:{okTtlMs:1234,failTtlMs:2345,queryTimeoutMs:3456},password:"never",host:"wrong"});
    expect(getLoggingConfig()).toEqual({persistLogs:true,logSql:true,logResponse:true,logErrors:false,maskSensitive:false});
    expect(getAvailabilityConfig()).toEqual({okTtlMs:1234,failTtlMs:2345,queryTimeoutMs:3456});
    await saveConfig({persistLogs:false,availability:{okTtlMs:1,queryTimeoutMs:999999}});
    expect(getLoggingConfig().persistLogs).toBe(false);
    expect(getAvailabilityConfig()).toEqual({okTtlMs:1000,failTtlMs:2345,queryTimeoutMs:60000});
  });
  it("ignores legacy credential files and cannot establish DB connections from options",async()=>{
    await fs.writeFile(path.join(dir,"conf","postgis.json"),JSON.stringify({persistLogs:false,logSql:true,
      host:"wrong",database:"legacy",password:"legacy",availability:{okTtlMs:5000}}));
    expect(getLoggingConfig().logSql).toBe(false);
    expect(getAvailabilityConfig().okTtlMs).toBe(300000);
    await fs.writeFile(path.join(dir,"conf","postgis-options.json"),JSON.stringify({host:"wrong",database:"legacy",password:"legacy",
      persistLogs:true,logSql:"true",availability:{okTtlMs:99999999}}));
    expect(getLoggingConfig().logSql).toBe(false);
    expect(getAvailabilityConfig().okTtlMs).toBe(3600000);
    expect(getGeoPool()).toBeNull();
    await fs.writeFile(path.join(dir,"conf","postgis-options.json"),"{");
    expect(getLoggingConfig()).toMatchObject({persistLogs:false,maskSensitive:true});
    expect(getAvailabilityConfig().okTtlMs).toBe(300000);
  });
});
