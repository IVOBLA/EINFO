// Einsatzdaten für den Lage-Chat: bei jeder Frage frisch, in EINER Lesetransaktion und nur mit den Leserechten der im
// Chat gewählten Rolle. Fehlende Rechte werden benannt, damit die KI nicht behauptet, es gebe dort nichts.
import {canReadForeignTaskBoards} from "../routes/operationalPermissions.mjs";
import {configRoles} from "./configRoles.mjs";
import {projectOperationalCard} from "./operationalBoardProjection.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {hasPersonnelViewPermission} from "../utils/boardPermissions.mjs";
import {hasJournalPermission} from "../utils/journalDownloads.mjs";
import {contextualChatQuestions} from "../utils/chatHistory.mjs";
import {createOperationalData} from "../utils/operationalContext.mjs";
import {asksForJournal} from "../utils/operationalQuestion.mjs";
import {roleApps} from "../utils/roleApps.mjs";

const COLUMN={neu:"Neu","in-bearbeitung":"In Bearbeitung",erledigt:"Erledigt"};
const roleKey=value=>String(value??"").trim().toUpperCase();
// Kräfte aus Core (active_direct_personnel), damit Chat und Oberfläche dieselbe Zahl zeigen.
export const operationalCards=rows=>rows.map(row=>({...projectOperationalCard(row),status:COLUMN[row.column_id],personnel:row.active_direct_personnel}));
const unitLabel=v=>[v.label,v.ort].filter(Boolean).join(" ");
const scenarioOf=state=>({title:state.title,exercise:state.exercise===true,active:state.active===true,ended:!!state.ended_at});
/** Aufgabenboards aller Stellen, die laut Rollenrichtlinie ein Aufgabenboard haben. */
const taskBoardRoles=roles=>[...new Set(roles.filter(r=>["view","edit"].includes(roleApps(r).aufgabenboard)).map(r=>roleKey(r.id)))].filter(id=>id!=="ADMIN");

export async function readAiOperationalData({domain,role,question,history,now=Date.now(),loadRoles=configRoles.get,isAnyRoleOnline}){
  const roles=await loadRoles(),getRoles=async()=>roles,user={role};
  const boards=[...new Set([...taskBoardRoles(roles),role])];
  const [includeDeployment,foreign,journalRight]=await Promise.all([hasPersonnelViewPermission(user,getRoles),
    canReadForeignTaskBoards(role,isAnyRoleOnline?{isAnyRoleOnline}:{}),hasJournalPermission(user,getRoles)]);
  const visible=foreign?boards:[role],wantsJournal=asksForJournal(contextualChatQuestions(question,history));
  return domain.snapshot(async(state,read)=>{
    if(!read)return {status:"empty"};
    const [incidents,taskBoards,messages,resources,journal]=[await read.incidents.list(),await read.taskBoards({roleIds:visible}),
      await read.protocol.list(),await read.resourceView({at:new Date(now),includeDeployment}),wantsJournal&&journalRight?await read.journalEntries():null];
    return createOperationalData({now,scenario:scenarioOf(state),cards:operationalCards(incidents),
      messages:messages.map(row=>projectOperationalProtocolRow(row,state)),taskBoards,
      units:resources.vehicles.map(v=>({...v,label:unitLabel(v)})),journal,
      hiddenTaskRoles:boards.filter(r=>!visible.includes(r)),journalHidden:wantsJournal&&!journalRight});
  },{readOnly:true});
}

/** Für die Lageanalyse (interner Dienst, kein Benutzer): alle Boards. Aufgabentexte verlassen den gemeinsamen Prompt nie. */
export async function readAnalysisOperationalData(read,state,{now=Date.now(),loadRoles=configRoles.get}={}){
  const taskBoards=await read.taskBoards({roleIds:taskBoardRoles(await loadRoles())});
  return createOperationalData({now,scenario:scenarioOf(state),cards:operationalCards(await read.incidents.list()),
    messages:(await read.protocol.list()).map(row=>projectOperationalProtocolRow(row,state)),taskBoards,
    units:(await read.resourceView({at:new Date(now),includeDeployment:true})).vehicles.map(v=>({...v,label:unitLabel(v)}))});
}
