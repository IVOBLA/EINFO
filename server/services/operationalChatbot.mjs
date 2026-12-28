// Lesesicht des Chatbots auf den aktiven Arbeitsbereich. Geschrieben wird hier nichts: Die Übungssimulation schreibt über
// operationalScenarioRun.mjs, Vorschläge der KI übernimmt der Benutzer.
import {calculateRoles} from "../utils/simulationRolePolicy.mjs";
import {projectScenarioSettings} from "./operationalScenarioProjection.mjs";
import {isDiscarded} from "../utils/protocolDiscard.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export function createOperationalChatbot({domain,getOnlineRoles}){
  async function read(read,state){
    if(typeof getOnlineRoles!=="function")throw fail("Simulationsrollen nicht verfügbar",503);
    const roleState=calculateRoles(await getOnlineRoles());
    const [board,taskBoards,protocol]=await Promise.all([read.board(),read.taskBoards({roleIds:[...roleState.active,...roleState.missing]}),read.protocolEntries()]);
    return {roles:roleState,board,taskBoards,protocol:protocol.filter(entry=>!isDiscarded(entry)),scenario:projectScenarioSettings(state),scope:{id:state.scenario_id,generation:state.generation}};
  }
  return Object.freeze({read});
}
