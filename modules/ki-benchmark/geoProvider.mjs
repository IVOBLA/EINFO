// Geo-Suche (catalog task "rag"): production query router and formatting, but
// the Geo database is replaced by the fictional corpus of the case. Neither
// PostGIS nor the knowledge index is read; no real addresses are involved.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {detectContextualIntent,getEnhancedContext} from "../../chatbot/server/rag/query_router.js";
import {haversineDistance} from "../../chatbot/server/rag/geo_search.js";
import {retrievalMetrics} from "./metrics.mjs";

const invalid=message=>new BenchmarkFailure("PLAN_INVALID",message,{status:409});
const same=(a,b)=>String(a??"").toLocaleLowerCase("de-AT")===String(b??"").toLocaleLowerCase("de-AT");
function corpusOf(fixture){
  const data=fixture?.fixture;
  if(!Array.isArray(data?.corpus)||!data.corpus.length||data.corpus.some(row=>typeof row?.id!=="string"||!row.id||
    typeof row.category!=="string"||!Number.isFinite(row.lat)||!Number.isFinite(row.lon)||typeof row.text!=="string"))
    throw invalid("Fiktiver Geo-Bestand des Falls fehlt");
  return data;
}
// Same filter semantics as listPoi/nearestPoi in postgis_geo.js: category,
// municipality, district, BBOX and radius combined, nearest first.
export function fictionalGeoSource(data){
  const select=({categoryNorms,center,bbox,radiusM,municipalityName,districtName}={})=>data.corpus.filter(row=>
    (!categoryNorms?.length||categoryNorms.includes(row.category))&&
    (!municipalityName||same(row.municipality,municipalityName))&&(!districtName||same(row.district,districtName))&&
    (!bbox||row.lon>=bbox[0]&&row.lat>=bbox[1]&&row.lon<=bbox[2]&&row.lat<=bbox[3]))
    .map(row=>({osm_id:row.id,name:row.text,category_norm:row.category,municipality:row.municipality??null,lat:row.lat,lon:row.lon,
      distance_m:center?Math.round(haversineDistance(center.lat,center.lon,row.lat,row.lon)*1000):null}))
    .filter(row=>!radiusM||row.distance_m<=radiusM)
    .sort((a,b)=>(a.distance_m??0)-(b.distance_m??0)||a.osm_id.localeCompare(b.osm_id));
  const names=key=>[...new Set(data.corpus.map(row=>row[key]).filter(Boolean))];
  return Object.freeze({
    // Eigener Bezirk nur aus dem Testfall, nie aus den Einstellungen des Betriebs.
    ownDistrict:data.ownDistrict||"",
    async listDistricts(){return names("district");},
    async listMunicipalities(){return names("municipality");},
    async listPoi({limit=50,offset=0,includeTotal=false,...filter}={}){
      const all=select(filter),rows=all.slice(offset,offset+limit);
      return includeTotal?{rows,total:all.length}:rows;
    },
    async nearestPoi({limit=10,...filter}={}){return select(filter).slice(0,limit);},
    async listByMunicipality({limit=50,...filter}={}){return select(filter).slice(0,limit);},
    async findMunicipality(name){
      const rows=data.corpus.filter(row=>same(row.municipality,name));
      if(!rows.length)return null;
      const lat=rows.map(r=>r.lat),lon=rows.map(r=>r.lon),bbox=[Math.min(...lon),Math.min(...lat),Math.max(...lon),Math.max(...lat)];
      return {name:rows[0].municipality,bbox,center:{lat:(bbox[1]+bbox[3])/2,lon:(bbox[0]+bbox[2])/2}};
    }
  });
}
export async function retrieveGeo({fixture,taskConfig}){
  const data=corpusOf(fixture),question=fixture.prompt;
  // Anything but a Geo intent would search the real knowledge index.
  if(!detectContextualIntent(question).type.startsWith("geo_"))throw invalid("Geo-Fall wird vom Suchrouter nicht als Geo-Abfrage erkannt");
  const {context,intent,data:found}=await getEnhancedContext(question,{scopeQuestions:[question],taskType:"chat",bbox:data.bbox,
    maxChars:taskConfig.rag?.totalMaxChars??3000,rag:taskConfig.rag,isolated:{taskConfig,geo:fictionalGeoSource(data)}});
  const rankedIds=(found.locations??[]).map(row=>row.osm_id);
  return {context,geo:{intent:intent.type,rankedIds,
    retrieval:{k:fixture.k??10,...retrievalMetrics(fixture.expectedIds??[],rankedIds,fixture.k??10)}}};
}
