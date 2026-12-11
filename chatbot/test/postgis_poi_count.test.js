import {describe, it, expect, vi} from "vitest";
import {listPoi} from "../server/geo/postgis_geo.js";
const {query} = vi.hoisted(() => ({query:vi.fn()}));
vi.mock("../../server/db/registry.mjs", () => ({readDatabaseBootstrap:vi.fn()}));
vi.mock("../server/database_registry.js", () => ({chatbotDatabaseRegistry:{geoPool:{query},configPool:{query:vi.fn(async()=>({rows:[{settings:{}}]}))}}}));
vi.mock("../server/logger.js", () => ({logDebug:vi.fn(),logError:vi.fn(),logInfo:vi.fn()}));

describe("PostGIS POI-Anzahl", () => {
  it("zählt alle Treffer vor LIMIT und verwendet Radius, Zentrum und Kategorie", async () => {
    query.mockResolvedValueOnce({rows:[{ok:false}]}).mockResolvedValueOnce({rows:[{osm_id:1,osm_type:"node",name:"Klinik",category_norm:"amenity:hospital",lat:46.62,lon:14.31,total_count:"17"}]});
    const result = await listPoi({categoryNorms:["amenity:hospital"],center:{lat:46.62,lon:14.31},radiusM:5000,limit:5,includeTotal:true});
    const [sql,args] = query.mock.lastCall;
    expect(sql).toContain("count(*) OVER() AS total_count");
    expect(sql).toContain("ST_DWithin");
    expect(sql).toContain("LIMIT $5 OFFSET $6");
    expect(args).toEqual([["amenity:hospital"],14.31,46.62,5000,5,0]);
    expect(result.total).toBe(17);
    expect(result.rows).toHaveLength(1);
  });
  it("behält das bisherige Array-Format für normale Listen", async () => {
    query.mockResolvedValueOnce({rows:[]});
    expect(await listPoi({categoryNorms:["amenity:hospital"]})).toEqual([]);
    expect(query.mock.lastCall[0]).not.toContain("total_count");
  });
});
