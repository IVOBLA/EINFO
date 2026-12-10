import {geoMemoryContext} from "./aiGeoKnowledge.mjs";
import {readAiRegionalContext} from "./aiRegionalContext.mjs";
import {createAiMemoryRepository} from "./aiMemoryRepository.mjs";
import {coreTransaction} from "../db/runtime.mjs";
import {configRoles} from "./configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";
const memory=createAiMemoryRepository({transaction:coreTransaction});
export async function readAiMemoryContext({state,actor,role,query,sharedOnly=false,includeGeo=false,repository=memory,loadRoles=configRoles.get}){
  if(!sharedOnly){
    if(!actor?.roles?.includes(role))return [];
    const roles=await loadRoles();
    const apps=roleApps(roles.find(r=>String(r.id).toUpperCase()===role)??{});
    if(!["view","edit"].includes(apps.aufgabenboard))return [];
  }
  const scope={id:state?.scenario_id??null,generation:state?.generation??null};
  const rows=await repository.list({scope,actor,role,query,sharedOnly,limit:24});
  const entries=rows.map(({id,scope_kind,subject,content,source,verified,changed_at,valid_until,relevance})=>({id,scope:scope_kind,
    subject,content,source,verified,changedAt:changed_at,validUntil:valid_until,relevance}));
  if(!includeGeo)return entries;
  const area=await readAiRegionalContext(state,{scopeOnly:true});
  return [...entries,...await geoMemoryContext(area.bbox,query)];
}
