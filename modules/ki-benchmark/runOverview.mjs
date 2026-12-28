// Which stored runs still match the installed test cases? Standard cases carry
// the catalog version, the Hochwasserübung its own one.
// Custom cases and scan references are verified against their own revision.
import {FAILURES,isFailureCode} from "./failureCatalog.mjs";
import {CATALOG_VERSION} from "./catalog.mjs";
import {loadExerciseCases} from "./longExercise.mjs";

export const CATALOG_OUTDATED="Lauf stammt aus einem älteren Katalog. Bitte neu planen.";
// Text and scan runs that the run list may start or continue. Every kind that
// can be planned must be listed, otherwise its run has no start button.
const modes=(task,...names)=>names.map(name=>task+"/"+name);
export const STARTABLE_TEXT_RUNS=Object.freeze([
  ...["chat","summarization","situation-question","analysis","start","operations","rag"].flatMap(task=>modes(task,"quick","full","custom")),
  ...["chat","situation-question"].flatMap(task=>modes(task,"knowledge-quick","knowledge-full")),
  ...modes("situation-question","operational-quick","operational-full"),"scan/scan"
]);
const EXERCISE_VERSION=loadExerciseCases()[0].version;
const kindOf=(task,textMode,sequence)=>task?task+"/"+(textMode??(sequence?"long":"")):"";
function outdated({kind,fixtureVersion,retryOf,catalogVersion}){
  if(retryOf&&catalogVersion!==CATALOG_VERSION)return true;
  if(!kind||kind.endsWith("/custom")||kind==="scan/scan")return false;
  // ScenarioPack was removed on 28.12.2026; stored runs stay readable.
  if(["operations/experimental","operations/pack-course"].includes(kind))return true;
  return fixtureVersion!==(kind==="operations/long"?EXERCISE_VERSION:CATALOG_VERSION);
}
// Runs from before Core revision 5 have no recorded reason.
const runFailure=(code,hint)=>isFailureCode(code)?{code,text:FAILURES[code].text,hint:hint??FAILURES[code].hint}:
  {code:null,text:"Grund nicht erfasst",hint:null};
// Row of the run list: selected plan fields only, never the whole plan.
export function describeRun({task,textMode,sequence,fixtureVersion,failureCode,failureHint,...row}){
  const kind=kindOf(task,textMode,sequence);
  return {...row,kind,outdated:outdated({kind,fixtureVersion,retryOf:row.retryOf,catalogVersion:row.catalog_version}),
    retryable:!row.retryOf&&row.catalog_version===CATALOG_VERSION,
    ...(["failed","aborted","recovery"].includes(row.status)||isFailureCode(failureCode)?{failure:runFailure(failureCode,failureHint)}:{})};
}
export function runKind(run){
  const item=run?.plan?.[0];
  return kindOf(item?.fixture?.task,item?.textMode,item?.sequence);
}
export function isOutdatedRun(run){
  const item=run?.plan?.[0];
  return !!item?.fixture&&outdated({kind:kindOf(item.fixture.task,item.textMode,item.sequence),
    fixtureVersion:item.fixture.version,retryOf:item.retryOf,catalogVersion:run.catalog_version});
}
