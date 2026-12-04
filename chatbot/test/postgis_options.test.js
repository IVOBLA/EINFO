import {describe,expect,it,vi} from "vitest";
import {createPostgisOptionsStore,DEFAULT_CONFIG} from "../../server/services/postgisConfigStore.js";
import {getAvailabilityConfig,getLoggingConfig,getGeoPool} from "../server/geo/postgis_geo.js";

describe("Chatbot and Admin share non-credential PostGIS options",()=>{
  it("uses the same sanitizer and loads current settings through a restricted DB projection",async()=>{
    let row=structuredClone(DEFAULT_CONFIG);
    const admin=createPostgisOptionsStore({
      get:async()=>structuredClone(row),
      update:async(fn)=>{row=fn(row);return row;},
    });
    const view=async()=>({rows:[{settings:structuredClone(row)}]});
    const defaults=await admin.get();
    expect(await getLoggingConfig(view)).toMatchObject({persistLogs:defaults.persistLogs,logSql:false,maskSensitive:true});
    expect(await getAvailabilityConfig(view)).toEqual(defaults.availability);
    await admin.save({persistLogs:true,logSql:true,logResponse:true,logErrors:false,maskSensitive:false,
      availability:{okTtlMs:1234,failTtlMs:2345,queryTimeoutMs:3456},password:"never",host:"wrong"},42);
    expect(await getLoggingConfig(view)).toEqual({persistLogs:true,logSql:true,logResponse:true,logErrors:false,maskSensitive:false});
    expect(await getAvailabilityConfig(view)).toEqual({okTtlMs:1234,failTtlMs:2345,queryTimeoutMs:3456});
    await admin.save({persistLogs:false,availability:{okTtlMs:1,queryTimeoutMs:999999}},42);
    expect((await getLoggingConfig(view)).persistLogs).toBe(false);
    expect(await getAvailabilityConfig(view)).toEqual({okTtlMs:1000,failTtlMs:2345,queryTimeoutMs:60000});
  });
  it("does not invent options when Config is unavailable",async()=>{
    await expect(getLoggingConfig(async()=>({rows:[]}))).rejects.toThrow("nicht verfügbar");
    await expect(getAvailabilityConfig(async()=>{throw Error("down");})).rejects.toThrow("down");
    vi.stubEnv("EINFO_DB_INSTALLATION_ID","");
    try{expect(getGeoPool()).toBeNull();}finally{vi.unstubAllEnvs();}
  });
});
