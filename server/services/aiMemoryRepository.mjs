import {appendOperationalAudit} from "./operationalRepository.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const fields="id,scope_kind,scope_key,scenario_id,subject,content,source,verified,created_by,changed_by,created_at,changed_at,valid_until,deleted_at,revision";
const kinds=new Set(["user","role","incident","system"]);
function keyFor(kind,actor,role,scope){
  if(!kinds.has(kind))throw fail("Wissensbereich ungültig");
  if(kind==="user")return actor.id;
  if(kind==="role")return role;
  if(kind==="system"){
    if(role!=="ADMIN"||!actor.roles.includes("ADMIN"))throw fail("Systemwissen ist Administratoren vorbehalten",403);
    return "system";
  }
  if(!scope?.id)throw fail("Einsatzbezug fehlt",409);
  return scope.id;
}
function editable(row,{scope,actor,role,administrative=false}){
  if(administrative&&actor.roles.includes("ADMIN")&&row&&!row.deleted_at&&(row.scope_kind!=="incident"||row.scope_key===scope?.id))return row;
  if(!row||row.deleted_at||row.scope_key!==keyFor(row.scope_kind,actor,role,scope))throw fail("Wissen nicht gefunden oder nicht bearbeitbar",404);
  return row;
}
const publicRow=row=>row&&Object.fromEntries(Object.entries(row).filter(([key])=>key!=="scope_key"&&key!=="deleted_at"));
const criteria=({scope,actor,role,sharedOnly=false})=>[scope?.id??null,sharedOnly?null:actor?.id??null,sharedOnly?null:role??null];
const scopeWhere=`((scope_kind='incident' AND scope_key=$1) OR (scope_kind='user' AND scope_key=$2)
  OR (scope_kind='role' AND scope_key=$3) OR scope_kind='system')`;
export function createAiMemoryRepository({transaction}){
  async function audit(client,row,action,{scope,actor}){
    await client.query(`INSERT INTO ai_memory.history(knowledge_id,revision,action,actor_id,snapshot)
      VALUES($1,$2,$3,$4,$5::jsonb)`,[row.id,row.revision,action,actor.id,JSON.stringify(row)]);
    // The existing archive captures every incident knowledge revision in its
    // immutable operational audit before scenario deletion cascades the rows.
    if(row.scope_kind==="incident")await appendOperationalAudit(client,scope.id,"ai_memory",[actor.id,actor.label],
      [{entity_id:row.id,action,snapshot:row}]);
  }
  async function list({scope,actor,role,query="",sharedOnly=false,limit=60}={}){
    const text=typeof query==="string"?query.slice(0,1000):"";
    const n=Math.max(1,Math.min(100,Number.isSafeInteger(limit)?limit:60));
    return transaction(async client=>(await client.query(`SELECT ${fields},ts_rank(to_tsvector('german',subject||' '||content),plainto_tsquery('german',$4)) AS relevance
      FROM ai_memory.knowledge WHERE ${scopeWhere}
      AND deleted_at IS NULL AND (valid_until IS NULL OR valid_until>clock_timestamp())
      ORDER BY ts_rank(to_tsvector('german',subject||' '||content),plainto_tsquery('german',$4)) DESC,changed_at DESC,id
      LIMIT $5`,[...criteria({scope,actor,role,sharedOnly}),text,n])).rows.map(publicRow));
  }
  async function forRoles({roles,query=""}){
    const keys=[...new Set(roles)].filter(r=>typeof r==="string"&&/^[A-Z0-9_-]{1,100}$/.test(r)).slice(0,20);
    if(!keys.length)return {};
    const rows=await transaction(async client=>(await client.query(`WITH ranked AS (
      SELECT id,scope_key,scope_kind,subject,content,source,verified,changed_at,valid_until,
      ts_rank(to_tsvector('german',subject||' '||content),plainto_tsquery('german',$2)) AS relevance,
      row_number() OVER(PARTITION BY scope_key ORDER BY ts_rank(to_tsvector('german',subject||' '||content),plainto_tsquery('german',$2)) DESC,changed_at DESC,id) AS pos
      FROM ai_memory.knowledge WHERE scope_kind='role' AND scope_key=ANY($1::text[]) AND deleted_at IS NULL AND (valid_until IS NULL OR valid_until>clock_timestamp()))
      SELECT id,scope_key,scope_kind,subject,content,source,verified,changed_at,valid_until,relevance FROM ranked WHERE pos<=8 ORDER BY scope_key,pos`,[keys,String(query).slice(0,1000)])).rows);
    const result=Object.fromEntries(keys.map(role=>[role,[]]));
    for(const row of rows)result[row.scope_key].push({id:row.id,scope:"role",subject:row.subject,content:row.content,
      source:row.source,verified:row.verified,changedAt:row.changed_at,validUntil:row.valid_until,relevance:row.relevance});
    return result;
  }
  async function sharedRevision({scope}){
    return transaction(async client=>{
      const row=(await client.query(`SELECT count(*)::int AS count,max(changed_at) AS latest FROM ai_memory.knowledge
        WHERE (scope_kind IN ('system','role') OR (scope_kind='incident' AND scope_key=$1))
        AND deleted_at IS NULL AND (valid_until IS NULL OR valid_until>clock_timestamp())`,[scope?.id??null])).rows[0];
      return [row.count,row.latest];
    });
  }
  async function get({id,scope,actor,role,administrative=false}){
    return transaction(async client=>{
      const row=(await client.query(`SELECT ${fields} FROM ai_memory.knowledge WHERE id=$1 FOR UPDATE`,[id])).rows[0];
      return publicRow(editable(row,{scope,actor,role,administrative}));
    });
  }
  async function create({scope,actor,role,parameters,administrative=false,targetKey}){
    if(administrative&&!actor.roles.includes("ADMIN"))throw fail("Keine Administratorrechte",403);
    const key=administrative&&["user","role"].includes(parameters.scope)?targetKey:keyFor(parameters.scope,actor,role,scope);
    if(typeof key!=="string"||!key.trim()||key.length>200)throw fail("Gültigkeitsbereich ungültig");
    return transaction(async client=>{
      const row=(await client.query(`INSERT INTO ai_memory.knowledge(scope_kind,scope_key,scenario_id,subject,content,source,created_by,changed_by,valid_until)
        VALUES($1,$2,$3,$4,$5,$8,$6,$6,$7)
        ON CONFLICT(scope_kind,scope_key,lower(btrim(subject))) WHERE deleted_at IS NULL DO NOTHING
        RETURNING ${fields}`,[parameters.scope,key,parameters.scope==="incident"?scope.id:null,
        parameters.subject.trim(),parameters.content.trim(),actor.id,parameters.validUntil??null,administrative?"admin-confirmed":"human-confirmed-chat"])).rows[0];
      if(!row){
        const existing=(await client.query(`SELECT ${fields} FROM ai_memory.knowledge
          WHERE scope_kind=$1 AND scope_key=$2 AND lower(btrim(subject))=lower(btrim($3)) AND deleted_at IS NULL`,
          [parameters.scope,key,parameters.subject])).rows[0];
        if(existing?.content===parameters.content.trim()&&
          (existing.valid_until===null?null:new Date(existing.valid_until).toISOString())===(parameters.validUntil==null?null:new Date(parameters.validUntil).toISOString()))
          return {knowledge:publicRow(existing),dedup:true};
        throw fail("Zu diesem Thema ist bereits anderes Wissen gespeichert. Bitte gezielt korrigieren.",409);
      }
      await audit(client,row,"create",{scope,actor});
      return {knowledge:publicRow(row)};
    });
  }
  async function revise({scope,actor,role,id,expectedRevision,parameters,forget=false,administrative=false,verify}){
    return transaction(async client=>{
      const previous=editable((await client.query(`SELECT ${fields} FROM ai_memory.knowledge WHERE id=$1 FOR UPDATE`,[id])).rows[0],{scope,actor,role,administrative});
      if(previous.revision!==expectedRevision)throw fail("Wissen wurde bereits geändert",409);
      const row=(await client.query(`UPDATE ai_memory.knowledge SET content=$2,valid_until=$3,verified=$6,
        changed_by=$4,changed_at=clock_timestamp(),revision=revision+1,deleted_at=CASE WHEN $5 THEN clock_timestamp() ELSE NULL END
        WHERE id=$1 RETURNING ${fields}`,[id,parameters.content?.trim()??previous.content,
        Object.hasOwn(parameters,"validUntil")?parameters.validUntil:previous.valid_until,actor.id,forget,administrative&&typeof verify==="boolean"?verify:false])).rows[0];
      await audit(client,row,forget?"forget":administrative&&typeof verify==="boolean"?"verify":"correct",{scope,actor});
      return {knowledge:publicRow(row),forgotten:forget};
    });
  }
  async function adminList({actor,kind=null,query=""}){
    if(!actor.roles.includes("ADMIN"))throw fail("Keine Administratorrechte",403);
    return transaction(async client=>(await client.query(`SELECT ${fields} FROM ai_memory.knowledge
      WHERE ($1::text IS NULL OR scope_kind=$1) AND deleted_at IS NULL
      AND ($2='' OR subject ILIKE '%'||$2||'%' OR content ILIKE '%'||$2||'%')
      ORDER BY changed_at DESC,id LIMIT 200`,[kind,query.slice(0,300)])).rows);
  }
  async function adminGet({actor,id}){
    if(!actor.roles.includes("ADMIN"))throw fail("Keine Administratorrechte",403);
    return transaction(async client=>(await client.query(`SELECT ${fields} FROM ai_memory.knowledge WHERE id=$1 AND deleted_at IS NULL`,[id])).rows[0]);
  }
  async function history({actor,id}){
    if(!actor.roles.includes("ADMIN"))throw fail("Keine Administratorrechte",403);
    return transaction(async client=>(await client.query(`SELECT knowledge_id,revision,action,actor_id,recorded_at,snapshot
      FROM ai_memory.history WHERE knowledge_id=$1 ORDER BY revision DESC LIMIT 100`,[id])).rows);
  }
  return Object.freeze({list,forRoles,sharedRevision,get,create,revise,adminList,adminGet,history});
}
