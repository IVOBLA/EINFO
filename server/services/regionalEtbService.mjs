import {demoModeActive,operationalEtbAllowed,operationalEtbStart} from "./operationalDemo.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {pointInGeometry} from "./weather/weatherIncidents.js";
import {classifyPegelScope,pegelRuleScope,pegelScopeArea} from "./regionalPegelScope.mjs";
import {digest,evaluateRegionalChange,currentRegionalItems,regionalDescription} from "./regionalEtbEvaluation.mjs";

const fail=(message,status)=>Object.assign(Error(message),{status});
const inArea=(bbox,lon,lat)=>Array.isArray(bbox)&&lon>=bbox[0]&&lon<=bbox[2]&&lat>=bbox[1]&&lat<=bbox[3];

export function regionalIncidentLinks(change,board,input,policy) {
  const {before,after}=change;
  const item=after??before;
  const places=input.places;
  const area=new Set([...(before?.area||[]),...(after?.area||[])].map(p=>p.id));
  const stationPlace=item.point&&places.find(p=>pointInGeometry(p.geometry,...item.point));
  const cards=Object.values(board?.columns??{}).flatMap(column=>column.items||[]);
  const byId=new Map(cards.map(card=>[card.id,card]));
  const params=item.source==="warnings"?"warnings":item.source+"."+item.metric;
  return ["neu","in-bearbeitung"].flatMap(column => board?.columns?.[column]?.items||[])
    .filter(card=>{
      if(card.cardKind!=="incident"||!Number.isFinite(card.longitude)||!Number.isFinite(card.latitude))return false;
      const mapping=policy.incidentTypes.find(row=>row.type.toLowerCase()===card.typ?.toLowerCase());
      if(mapping && !mapping.parameters.includes(params))return false;
      if(item.source==="warnings")return places.some(place=>area.has(place.id)&&pointInGeometry(place.geometry,card.longitude,card.latitude));
      if(item.source==="pegel")return !!stationPlace&&pointInGeometry(stationPlace.geometry,card.longitude,card.latitude);
      return inArea(input.bbox,card.longitude,card.latitude);
    }).slice(0,30).map(card=>({id:card.id,label:card.humanId,title:String(card.content||"").slice(0,160),
      section:String(byId.get(card.areaCardId)?.content||"").slice(0,160)}));
}

function eventFor(change,scope,at,board,input,policy,key) {
  const item=change.after??change.before;
  const regional={...change,incidents:regionalIncidentLinks(change,board,input,policy)};
  return {key,scenarioId:scope.id,generation:scope.generation,eventTime:new Date(at).toISOString(),
    rule:"regional."+item.source,direction:"intern",address:"",sender:item.provider,
    information:regionalDescription(regional),regional};
}

export function createRegionalEtbService({dataDir,readState,readBoard,readWeather,readPegel,readRules,publish,readConfiguredArea=async()=>null,readUpstream=async()=>({available:false,keys:[]})}) {
  const file=path.join(dataDir,"weather","etb-comparison.json");
  let running;
  async function collect(state,{automatic=false}={}) {
    const [weather,pegel,policy]=await Promise.all([
      readWeather().catch(()=>({warnings:null,metrics:[],places:[],bbox:null,region:null})),
      readPegel().catch(()=>[]),
      readRules()
    ]);
    const input={...weather,metrics:[...weather.metrics,...pegel]};
    const modes=policy.rules.filter(rule=>rule.source==="pegel").map(pegelRuleScope);
    if(automatic&&modes.some(mode=>mode==="area"||mode==="upstream")){
      const area=pegelScopeArea(state,weather.bbox);
      const resolved=area.bbox?area:pegelScopeArea(state,await readConfiguredArea().catch(()=>null));
      input.pegelScope=await classifyPegelScope(pegel,resolved,readUpstream,{includeUpstream:modes.includes("upstream")});
    }
    return {input,policy};
  }
  async function boardFor(scope) {
    return await readBoard(scope);
  }
  async function cycle() {
    const state=await readState();
    if (!operationalEtbAllowed(state)) return 0;
    const scope={id:state.scenario_id,generation:state.generation};
    const {input,policy}=await collect(state,{automatic:true});
    let previous;
    try{previous=JSON.parse(await fs.readFile(file,"utf8"));}
    catch(error){if(error.code!=="ENOENT"&&!(error instanceof SyntaxError))throw error;}
    const demoStart=!state.active&&demoModeActive(state)?operationalEtbStart(state):null;
    const same=previous?.generation===scope.generation&&(previous?.scenarioId??scope.id)===scope.id&&(previous?.demoStart??null)===demoStart;
    const old=same ? previous.last : null;
    // A changed geographical configuration starts a new weather baseline.
    // Station observations are keyed independently and stay comparable.
    const last=old && input.region && previous.region!==input.region ? {
      warnings:{},metrics:Object.fromEntries(Object.entries(old.metrics).filter(([,entry])=>entry.item.source==="pegel"))
    } : old;
    const at=Date.now();
    const result=evaluateRegionalChange(input,policy,last,at);
    let count=0;
    if (result.changes.length) {
      const board=await boardFor(scope);
      const events=result.changes.map(change=>eventFor(change,scope,at,board,input,policy,
        "regional:"+digest([...(demoStart===null?[scope.generation]:[scope.generation,scope.id,demoStart]),change.key,change.kind,change.before??null,change.after??null,
          change.kind==="ended"?change.observation:null])));
      count=await publish(scope,events);
    }
    const next={generation:scope.generation,scenarioId:scope.id,demoStart,region:input.region??(same?previous.region:null),last:result.last};
    if(JSON.stringify(previous)!==JSON.stringify(next)){
      await fs.mkdir(path.dirname(file),{recursive:true});
      await writeFileAtomic(file,JSON.stringify(next),"utf8",{mode:0o600});
    }
    return count;
  }
  function sync(){
    if(!running)running=cycle().finally(()=>{running=null;});
    return running;
  }
  async function manualOptions(scope) {
    const state=await readState();
    if (!operationalEtbAllowed(state)||scope.id!==state.scenario_id||scope.generation!==state.generation)
      throw fail("Stab nicht aktiv oder Arbeitsbereich gewechselt",409);
    const {input,policy}=await collect(state);
    return {input,policy,items:currentRegionalItems(input,policy)};
  }
  async function list(scope) {
    const {items}=await manualOptions(scope);
    return items.map(item=>({key:digest(item),label:regionalDescription({kind:"manual",after:item})}));
  }
  async function selection(scope,key) {
    if(typeof key!=="string"||!/^[a-f0-9]{64}$/.test(key))throw fail("Ungültige Wetter- oder Pegelauswahl",400);
    const {input,policy,items}=await manualOptions(scope);
    const item=items.find(value=>digest(value)===key);
    if(!item)throw fail("Datenstand geändert. Bitte Wetter- und Pegeldaten neu laden.",409);
    return eventFor({kind:"manual",after:item},scope,Date.now(),await boardFor(scope),input,policy,"regional-manual:"+key);
  }
  return {sync,list,selection};
}
