import * as base from "../../sim_loop.js";
import * as experimental from "./sim_loop_szenariopack.js";

import {getExperimentalConfig,setExperimentalExecution} from "../config/config_loader.js";
let source=base;

export const identifyOpenFollowUps = base.identifyOpenFollowUps;
export const buildMemoryQueryFromState = base.buildMemoryQueryFromState;
export const compressBoard = base.compressBoard;
export const compressAufgaben = base.compressAufgaben;
export const compressProtokoll = base.compressProtokoll;
export const toComparableProtokoll = base.toComparableProtokoll;
export const buildDelta = base.buildDelta;
export const isSimulationRunning = (...args)=>source.isSimulationRunning(...args);
export async function startSimulation(scenario=null,{resume=false,operationalScope}={}){
  if(resume)return source.startSimulation(null,{resume:true,operationalScope});
  const config=await getExperimentalConfig();
  const next=config.enabled===true?experimental:base;
  if(next!==source&&source.isSimulationRunning())throw Error("ScenarioPack-Modus erst nach Beenden der laufenden Simulation wechseln");
  const old=source;
  source=next;
  setExperimentalExecution(source===experimental);
  try{return await source.startSimulation(scenario,{operationalScope});}
  catch(err){source=old;setExperimentalExecution(source===experimental);throw err;}
}
export const pauseSimulation = (...args)=>source.pauseSimulation(...args);
export const stepSimulation = (...args)=>source.stepSimulation(...args);
export const getActiveScenario = (...args)=>source.getActiveScenario(...args);

export const handleUserFreitext = async (...args)=>source===experimental
  ? experimental.handleUserFreitext(...args)
  : ({ replyText: "", operationsDelta: { operations: { board: { createIncidentSites: [], updateIncidentSites: [], transitionIncidentSites: [] }, aufgaben: { create: [], update: [] }, protokoll: { create: [] } } } });
