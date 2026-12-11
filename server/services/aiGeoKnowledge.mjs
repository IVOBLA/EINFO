import {withGeoDbClient} from "../db/runtime.mjs";
import {validAiBbox} from "./aiGeographicScope.mjs";
const fields="id,subject,content,address,lat,lon,source,actor_id,changed_by,verified,revision,created_at,changed_at,valid_until,deleted_at";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export function createAiGeoKnowledge({withClient=withGeoDbClient}={}){
  const where="deleted_at IS NULL AND (valid_until IS NULL OR valid_until>clock_timestamp())";
  const spatial="geom && public.ST_MakeEnvelope($1,$2,$3,$4,4326)";
  async function list({bbox=null,query="",limit=24,editableBy=null,role="",includeExpired=false}={}){
    if(bbox&&!validAiBbox(bbox))return [];
    const keys=bbox??[-180,-90,180,90];
    return withClient(async c=>(await c.query(`SELECT ${fields},ts_rank(to_tsvector('german',subject||' '||content||' '||coalesce(address,'')),plainto_tsquery('german',$5)) AS relevance
      FROM einfo_local.ai_knowledge WHERE ${includeExpired?"deleted_at IS NULL":where} AND ${spatial}
      AND ($7::text IS NULL OR actor_id=$7 OR $8='ADMIN')
      ${includeExpired?"AND ($5='' OR subject ILIKE '%'||$5||'%' OR content ILIKE '%'||$5||'%' OR address ILIKE '%'||$5||'%')":""}
      ORDER BY ts_rank(to_tsvector('german',subject||' '||content||' '||coalesce(address,'')),plainto_tsquery('german',$5)) DESC,changed_at DESC,id
      LIMIT $6`,[...keys,String(query).slice(0,1000),Math.max(1,Math.min(100,limit)),editableBy,role])).rows);
  }
  async function placeCandidates(query){
    const tokens=[...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu)||[])].filter(x=>!["merke","dauerhaft","dass","kann","werden","information","speichere","bitte","verwendet","wissen"].includes(x)).slice(0,12);
    if(!tokens.length)return [];
    return withClient(async c=>{
      const tables=(await c.query("SELECT to_regclass('einfo.poi_mat') IS NOT NULL AS poi,to_regclass('einfo.poi_src') IS NOT NULL AS source")).rows[0];
      const source=tables.poi?"SELECT name,address_full,lat,lon FROM einfo.poi_mat UNION ALL ":tables.source?"SELECT name,address_full,lat,lon FROM einfo.poi_src UNION ALL ":"";
      return (await c.query(`SELECT name,address_full,lat,lon FROM (${source}SELECT name,address_full,lat,lon FROM einfo_local.web_places) p
      WHERE lat IS NOT NULL AND lon IS NOT NULL AND (lower(coalesce(name,'')||' '||coalesce(address_full,'')) LIKE ANY($1::text[]))
      ORDER BY (SELECT count(*) FROM unnest($1::text[]) AS word WHERE lower(coalesce(p.name,'')||' '||coalesce(p.address_full,'')) LIKE word) DESC,name LIMIT 15`,
      [tokens.map(t=>"%"+t+"%")])).rows;
    });
  }
  async function addressCandidates(address){
    const match=String(address).trim().match(/^(.+?)\s+(\d+[a-z]?)\s*,?\s*(?:(\d{4})(?:\s+|$))?([^,]+)?$/iu);
    if(!match)return [];
    const [,street,number,postcode,city]=match;
    return withClient(async c=>{
      const table=(await c.query("SELECT to_regclass('einfo.addr_src') IS NOT NULL AS available")).rows[0];
      if(!table.available)return [];
      return (await c.query(`SELECT DISTINCT address_full,lat,lon FROM einfo.addr_src
        WHERE lower(trim(street))=lower(trim($1)) AND lower(trim(housenumber))=lower(trim($2))
          AND ($3::text IS NULL OR postcode=$3)
          AND ($4::text IS NULL OR lower(trim(city))=lower(trim($4)) OR lower(trim(municipality))=lower(trim($4)))
          AND lat IS NOT NULL AND lon IS NOT NULL LIMIT 21`,[street,number,postcode??null,city?.trim()||null])).rows;
    });
  }
  async function get({id,actor,role}){
    const row=await withClient(async c=>(await c.query(`SELECT ${fields} FROM einfo_local.ai_knowledge WHERE id=$1 AND deleted_at IS NULL AND (actor_id=$2 OR $3='ADMIN')`,[id,actor.id,role])).rows[0]);
    if(!row)throw fail("Geo-Wissen nicht gefunden oder nicht bearbeitbar",404);
    return row;
  }
  async function history(id){
    return withClient(async c=>(await c.query("SELECT operation,actor_id,created_at,result FROM einfo_local.ai_knowledge_receipts WHERE target_id=$1 OR request_id=$1 ORDER BY created_at",[id])).rows);
  }
  async function revision(bbox){
    if(!validAiBbox(bbox))return null;
    return withClient(async c=>(await c.query(`SELECT count(*)::int AS count,max(changed_at) AS latest FROM einfo_local.ai_knowledge WHERE ${where} AND ${spatial}`,bbox)).rows[0]);
  }
  // Core and Geo are separate transactions. The immutable Geo receipt is
  // written atomically with the entry. A retry after any Core failure uses
  // the same proposal ID and returns the prior result, never another mutation.
  async function apply({requestId,action,targetId,actor,role,parameters,revision}){
    try{return {knowledge:await withClient(async c=>(await c.query(
      "SELECT einfo_local.write_ai_knowledge($1,$2,$3,$4,$5,$6::jsonb,$7) AS result",
      [requestId,action,targetId??null,actor.id,role,JSON.stringify(parameters),revision??null])).rows[0].result)};}
    catch(error){if(["22023","23505","22P02"].includes(error.code))throw fail("Geo-Wissen widersprüchlich, ungültig oder bereits vorhanden",409);throw error;}
  }
  return Object.freeze({list,placeCandidates,addressCandidates,get,history,revision,apply});
}
export const aiGeoKnowledge=createAiGeoKnowledge();
export async function geoMemoryContext(bbox,query="",repository=aiGeoKnowledge){
  if(!validAiBbox(bbox))return [];
  try{return (await repository.list({bbox,query})).map(r=>({id:r.id,scope:"geo",subject:r.subject,content:r.content,
    source:r.source,verified:r.verified,changedAt:r.changed_at,validUntil:r.valid_until,relevance:r.relevance,address:r.address,lat:r.lat,lon:r.lon}));}
  catch(e){console.warn("[AI Geo knowledge]",e.message);return [];}
}
