const fail=(message,status=400)=>Object.assign(Error(message),{status});
const valid=(v,max,required=false)=>typeof v==="string"&&v.length<=max&&!v.includes("\0")&&(!required||!!v.trim());
const fields="scenario_id,event_type,suggestion_id,analysis_id,actor_id,role_id,helpful,title,description,corrected_title,corrected_description,notes,created_at,changed_at,removed_at,removed_by";
export function validateFeedback(input){
  if(!input||typeof input.helpful!=="boolean")throw fail("Bewertung ungültig");
  for(const [key,max] of [["actorId",200],["role",100],["analysisId",200],["suggestionId",200],["title",500]])
    if(!valid(input[key],max,true))throw fail("Bewertung ungültig: "+key);
  for(const [key,max] of [["description",4000],["notes",1000],["correctedTitle",500],["correctedDescription",4000]])
    if(input[key]!=null&&!valid(input[key],max))throw fail("Bewertung ungültig: "+key);
  return input;
}
export function createAiFeedbackRepository({transaction}){
  async function store({scope,eventType,input}){
    const p=validateFeedback(input);
    return transaction(async client=>{const result=await client.query(`INSERT INTO ai_memory.feedback
      (scenario_id,event_type,suggestion_id,analysis_id,actor_id,role_id,helpful,title,description,corrected_title,corrected_description,notes)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(scenario_id,suggestion_id,actor_id) DO UPDATE SET helpful=EXCLUDED.helpful,
      corrected_title=EXCLUDED.corrected_title,corrected_description=EXCLUDED.corrected_description,notes=EXCLUDED.notes,
      changed_at=clock_timestamp()
      WHERE ai_memory.feedback.removed_at IS NULL
      RETURNING ${fields}`,[scope.id,eventType??null,p.suggestionId,p.analysisId,p.actorId,p.role,p.helpful,p.title,p.description??"",p.correctedTitle??null,p.correctedDescription??null,p.notes??""]);
      if(!result.rowCount)throw fail("Bewertung wurde administrativ entfernt",409);
      return result.rows[0];});
  }
  async function forAnalysis({scope,eventType,learning}){
    return transaction(async client=>(await client.query(`SELECT scenario_id,event_type,suggestion_id,role_id,helpful,title,description,corrected_title,corrected_description,notes,changed_at
      FROM ai_memory.feedback WHERE removed_at IS NULL AND (scenario_id=$1 OR ($3::boolean AND event_type=$2 AND changed_at>clock_timestamp()-interval '180 days'))
      ORDER BY (scenario_id=$1) DESC,changed_at DESC LIMIT 250`,[scope?.id??"",eventType??null,learning===true])).rows);
  }
  async function adminList({role="",query=""}={}){
    return transaction(async client=>(await client.query(`SELECT ${fields} FROM ai_memory.feedback WHERE removed_at IS NULL
      AND ($1='' OR role_id=$1) AND ($2='' OR title ILIKE '%'||$2||'%' OR notes ILIKE '%'||$2||'%')
      ORDER BY changed_at DESC LIMIT 200`,[role,query.slice(0,300)])).rows);
  }
  async function remove({scenarioId,suggestionId,actorId,adminId}){
    if(![scenarioId,suggestionId,actorId,adminId].every(v=>valid(v,200,true)))throw fail("Bewertung ungültig");
    return transaction(async client=>(await client.query(`UPDATE ai_memory.feedback SET removed_at=clock_timestamp(),changed_at=clock_timestamp(),removed_by=$4
      WHERE scenario_id=$1 AND suggestion_id=$2 AND actor_id=$3 AND removed_at IS NULL
      RETURNING suggestion_id`,[scenarioId,suggestionId,actorId,adminId])).rowCount===1);
  }
  async function statistics(){
    return transaction(async client=>(await client.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE helpful)::int AS positive,count(*) FILTER(WHERE NOT helpful)::int AS negative FROM ai_memory.feedback WHERE removed_at IS NULL")).rows[0]);
  }
  return Object.freeze({store,forAnalysis,adminList,remove,statistics});
}
