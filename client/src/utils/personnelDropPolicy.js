import {personnelAssignmentTarget} from "../../../server/utils/personnelAreas.mjs";

// UI admission for the personnel-only context; the operational command
// independently checks source/target and permission before committing.
export function personnelDropAllowed({activeId,overId,getCard}){
  if(!overId.startsWith("card:")||!personnelAssignmentTarget(getCard(overId.slice(5))))return false;
  if(activeId.startsWith("ass:"))return !!personnelAssignmentTarget(getCard(activeId.split(":")[1]));
  return activeId.startsWith("veh:")||activeId.startsWith("brigade:");
}
