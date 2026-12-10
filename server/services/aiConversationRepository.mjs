import {appendOperationalAudit} from "./operationalRepository.mjs";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=()=>Object.assign(Error("Ungültiger Chatverlauf"),{status:400});
export function createAiConversationRepository({transaction}){
  async function store({scope,input}){
    const {conversationId,turnId,actorId,actorLabel,role,question,answer}=input??{};
    if(!uuid.test(conversationId??"")||!uuid.test(turnId??"")||
       ![actorId,actorLabel,role].every(v=>typeof v==="string"&&v.trim()&&v.length<=200&&!v.includes("\0"))||
       typeof question!=="string"||!question.trim()||question.length>12000||question.includes("\0")||
       typeof answer!=="string"||!answer.trim()||answer.length>64000||answer.includes("\0"))throw invalid();
    return transaction(async c=>{
      const inserted=await c.query(`INSERT INTO ai_memory.conversations(scenario_id,conversation_id,turn_id,actor_id,role_id,question,answer)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING recorded_at`,
        [scope.id,conversationId,turnId,actorId,role,question,answer]);
      if(inserted.rowCount)await appendOperationalAudit(c,scope.id,"ai_conversation",[actorId,actorLabel],
        [{entity_id:turnId,action:"completed",snapshot:{conversationId,turnId,role,question,answer,generation:scope.generation}}]);
      return {ok:true,replayed:!inserted.rowCount};
    });
  }
  return Object.freeze({store});
}
