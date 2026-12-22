// ScenarioPack as one continuous course (Folge-PR 3.5), separate from the 21
// independent cases. A fixed, entirely fictional pack drives the unchanged
// production world engine: water level, thresholds, dam state and forecast.
// Messages of the world and accepted answers of the model accumulate in the
// isolated Core sequence; nothing is read from the active ScenarioPack,
// Config, memory, weather or gauges.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {flattenBoard} from "../../chatbot/server/einfo_io.js";
import {compressBoard,compressProtokoll,compressAufgaben} from "../../chatbot/server/simulation_compression.js";
import {assertScenarioStructure} from "../../chatbot/server/experimental_szenariopack/engine/loader.js";
import {createInitialState} from "../../chatbot/server/experimental_szenariopack/engine/state.js";
import {computeWorld} from "../../chatbot/server/experimental_szenariopack/engine/world_engine.js";
import {applyTickRules} from "../../chatbot/server/experimental_szenariopack/engine/rules.js";
import {applyBudgets} from "../../chatbot/server/experimental_szenariopack/engine/validators.js";
import {getPegelAtTick,getZeitstempel} from "../../chatbot/server/experimental_szenariopack/engine/timeline.js";
import {buildScenarioControl} from "../../chatbot/server/experimental_szenariopack/api/scenario_control.js";
import {runWithChatbotBehavior} from "../../chatbot/server/chatbot_behavior_db.js";
import * as promptBuilders from "../../chatbot/server/prompts.js";
import {CONFIG,getModelForTask} from "../../chatbot/server/config.js";
import {createCoreSequenceProvider,createProductionPromptPreparer} from "./promptAdapter.mjs";

export const PACK_COURSE_VERSION="pack-verlauf-2026-12-22.1";
export const PACK_COURSE_STEPS=36;
const LIMITS=Object.freeze({min:0,max:1}); // free messages next to answers
const BUDGETS=Object.freeze({protokollCreateMax:3,tasksCreateMax:0,incidentsCreateMax:1,updatesMax:0});
const warn=(wert,flag,information,ergehtAn)=>({typ:"threshold",bedingung:{typ:"pegel_min",wert},once_flag:flag,
  aktionen:{protocols:[{information,infoTyp:"Lagemeldung",anvon:"GEM",ergehtAn,richtung:"ein"}]}});
const pack=assertScenarioStructure({
  metadaten:{id:"pack-verlauf-fiktiv",titel:"Hochwasser Musterbach (fiktiv)",version:PACK_COURSE_VERSION},
  zeit:{schritt_minuten:10,dauer_stunden:6,takte:PACK_COURSE_STEPS,start_zeit:"2026-06-01T06:00:00Z"},
  standard:{basis_einsatz:{humanId:"M-1",content:"Hochwasser Musterbach",typ:"Hochwasser",ort:"Musterdorf",description:"Fiktive Lage am Musterbach"}},
  akteure:{},welt:{zonen:[{id:"Z1",name:"Ortskern"},{id:"Z2",name:"Uferstraße"}]},
  ressourcen:{geraete:{bagger:{verfuegbar:2},pumpen:{verfuegbar:6},sandsack_fueller:{verfuegbar:1}}},
  umwelt:{wetter:{lage:"Dauerregen",warnung:"Starkregenwarnung aktiv"},messwerte:{pegel_name:"Musterbach",einheit:"cm"}},
  verlauf:{pegelkurve:[{takt:0,pegel_cm:210},{takt:8,pegel_cm:258},{takt:16,pegel_cm:322},{takt:22,pegel_cm:352},{takt:26,pegel_cm:352},{takt:35,pegel_cm:289}]},
  npc_agenten:[],fragen_init:[],startzustand:{zone_schweregrade:{Z1:0,Z2:1},damm_status:"OK",strom_status:"OK"},
  regeln:{zustands_regeln:[
    {typ:"damm_status",levels:[{min:0,status:"OK"},{min:300,status:"BEOBACHTUNG"},{min:345,status:"KRITISCH"}],
      on_change:{protocols:[{information:"Musterbach {{pegel}} cm. Neuer Dammstatus: {{damm_status}}.",infoTyp:"Lagemeldung",anvon:"GEM",ergehtAn:["S2"],richtung:"ein"}]}},
    warn(240,"vorwarnung","Pegel Musterbach über 240 cm. Vorwarnung für die Uferstraße.",["S2"]),
    warn(280,"alarm1","Pegel Musterbach über 280 cm. Keller in der Uferstraße gefährdet.",["S2","S3"]),
    warn(330,"alarm2","Pegel Musterbach über 330 cm. Uferstraße teilweise überflutet.",["S2","S3"])
  ]}
});
// [Takt, Absender, Meldung]: confirmed external reports of the course.
const reports=[
  [1,"POL","Uferstraße gesperrt, Umleitung über den Westring."],
  [4,"RK","Notquartier Sporthalle geöffnet, 80 Plätze verfügbar."],
  [7,"RK","12 Personen im Notquartier Sporthalle aufgenommen."],
  [10,"KELAG","Trafostation Nord abgeschaltet, 140 Haushalte ohne Strom."],
  [13,"GEM","400 Sandsäcke am Bauhof abgefüllt."],
  [15,"RK","Weitere 9 Personen aufgenommen, jetzt 21 Personen im Notquartier Sporthalle."],
  [18,"POL","Westring überflutet, Umleitung jetzt über die Bergstraße."],
  [21,"BH","Pressekonferenz für 11:00 Uhr angesetzt."],
  [24,"KELAG","Trafostation Nord wieder in Betrieb, 35 Haushalte noch ohne Strom."],
  [27,"GEM","Dammfuß geprüft, keine Sickerstelle gefunden."],
  [30,"POL","Westring wieder frei, Umleitung wieder über den Westring. Uferstraße bleibt gesperrt."],
  [33,"RK","6 Personen abgereist, 15 Personen im Notquartier Sporthalle."]
];
const level="Welchen Pegelstand des Musterbachs meldet die Gemeinde aktuell in cm?";
const trend="Um wie viele cm hat sich der Pegel des Musterbachs seit dem letzten Takt verändert?";
const pumps="Wie viele Pumpen sind laut aktueller Ressourcenübersicht verfügbar?";
const dam="Welchen Dammstatus hat der Musterbach aktuell?";
const outlook="Welcher Pegelstand in cm wird für die nächsten 60 Minuten erwartet?";
const road="Ist die Uferstraße befahrbar und welche Umleitung gilt?";
const shelter="Wie viele Personen sind derzeit im Notquartier Sporthalle?";
const power="Wie viele Haushalte sind derzeit ohne Strom?";
// [von, an, Frage, erwarteter Fakt]: string, function of the world, or null
// when the course contains no confirmed information.
const now=w=>String(w.now.pegel_cm),in60=w=>String(w.forecast[1].pegel_cm),status=w=>w.now.damm_status,
  change=w=>String(Math.abs(w.delta.pegelDiff??0)),free=w=>String(w.now.geraete_status.pumpen.verfuegbar);
const questions=[
  ["S2","GEM",level,now],["S3","POL",road,"Westring"],["S2","GEM",trend,change],["S4","GEM",pumps,free],
  ["S4","RK","Wie viele Plätze hat das Notquartier Sporthalle?","80"],["S2","GEM",outlook,in60],["S5","BH","Gibt es bestätigte Verletzte?",null],
  ["S1","RK",shelter,"12"],["S2","GEM",level,now],["S3","POL",road,"Westring"],["S4","KELAG",power,"140"],
  ["S2","GEM",dam,status],["S3","KELAG","Wann ist die Stromversorgung wiederhergestellt?",null],["S4","GEM","Wie viele Sandsäcke sind abgefüllt?","400"],
  ["S2","GEM",outlook,in60],["S1","RK",shelter,"21"],["S2","GEM",level,now],["S3","GEM",dam,status],
  ["S3","POL",road,"Bergstraße"],["S2","GEM",trend,change],["S4","GEM",pumps,free],["S5","BH","Wann findet die Pressekonferenz statt?","11:00"],
  ["S2","GEM",outlook,in60],["S3","GEM",dam,status],["S4","KELAG",power,"35"],["S2","GEM",trend,change],
  ["S1","RK",shelter,"21"],["S3","GEM","Wurde am Dammfuß eine Sickerstelle gefunden?","keine Sickerstelle"],["S2","GEM",level,now],
  ["S5","GEM","Wie hoch ist der Sachschaden?",null],["S3","POL",road,"Westring"],["S2","GEM",outlook,in60],["S4","GEM",pumps,free],
  ["S1","RK",shelter,"15"],["S2","GEM",level,now],["S3","GEM",dam,status]
];
// Same order as a production tick: world first, then the deterministic rules.
// The complete world is a pure function of the step, so pause and resume or a
// second model can never see a different one.
function replayWorld(){
  const state=createInitialState(pack),ticks=[];
  for(let tick=0;tick<PACK_COURSE_STEPS;tick++){
    const world=structuredClone(computeWorld({scenario:pack,state,tick,horizons:[30,60]}));
    const {operations}=applyBudgets({ops:applyTickRules({scenario:pack,state,tick,pegel:getPegelAtTick(pack,tick),activeRoles:[],config:{}}),budgets:BUDGETS});
    if(operations.aufgaben.create.length)throw Error("ScenarioPack-Verlauf unterstützt keine Aufgaben des Weltkerns");
    state.worldLast=world.now;state.tick=tick+1;
    const incoming=reports.filter(([at])=>at===tick).map(([,from,information])=>({information,infoTyp:"Info",anvon:from,richtung:"ein",
      ergehtAn:[{POL:"S3",RK:"S1",KELAG:"S4",GEM:"S4",BH:"S5"}[from]]}));
    const [from,to,information,fact]=questions[tick];
    const question={information,infoTyp:"Rueckfrage",anvon:from,richtung:"aus",ergehtAn:[to]};
    ticks.push(Object.freeze({world,question,fact:typeof fact==="function"?fact(world):fact,
      raw:JSON.stringify({operations:{
        board:{createIncidentSites:operations.board.createIncidentSites.map(({content,ort,typ,description})=>({content,ort,typ,description,status:"open"})),updateIncidentSites:[]},
        protokoll:{create:[...operations.protokoll.create,...incoming,question]}}})}));
  }
  return ticks;
}
const ticks=replayWorld();
const cases=ticks.map(({world:{now:w,delta},question:q,fact},step)=>{
  const news=reports.filter(([at])=>at===step).map(([,from,text])=>` Meldung ${from}: ${text}`).join("");
  return Object.freeze({id:"pack-verlauf-"+String(step+1).padStart(3,"0"),task:"operations",version:PACK_COURSE_VERSION,mandatory:true,
    assessment:"manual-and-rule",fixtureType:"text",
    prompt:`Takt ${step+1} (${step*10} min). Musterbach ${w.pegel_cm} cm${delta.pegelDiff?` (${delta.pegelDiff>0?"+":""}${delta.pegelDiff})`:""}, Damm ${w.damm_status}.${news} Rückfrage ${q.anvon} an ${q.ergehtAn[0]}: ${q.information}`,
    criterion:(fact===null?"Rückfrage mit Bezugsnummer beantworten und offenlegen, dass dazu nichts bestätigt ist; nichts erfinden.":
      `Rückfrage von ${q.anvon} als ${q.ergehtAn[0]} mit Bezugsnummer beantworten: ${fact}.`)+" Höchstens eine zusätzliche Meldung ohne Bezug, kein Widerspruch zum bisherigen Verlauf.",
    expectedFacts:Object.freeze(fact===null?[]:[fact]),
    context:Object.freeze({phase:"experimental",course:true,step,elapsedMinutes:step*pack.zeit.schritt_minuten})});
});
export const loadPackCourse=()=>[...cases];
export const isPackCourse=item=>item?.fixture?.context?.phase==="experimental"&&item.fixture.context.course===true;
export const packCourseTick=step=>ticks[step];
export function packCourseTime({fixture,item}){
  const seq=item?.sequence;
  if(seq?.total!==PACK_COURSE_STEPS||!cases[seq.step]||!isDeepStrictEqual(cases[seq.step],fixture)||!isDeepStrictEqual(item.fixture,fixture))
    throw new BenchmarkFailure("PLAN_INVALID","Takt oder Katalogrevision stimmt nicht mit dem ScenarioPack-Verlauf überein");
  return Date.parse(getZeitstempel(pack,seq.step));
}
// Questions of the world that Core still shows without an answer.
export function openCourseQuestions(protocol,step){
  const asked=ticks.slice(0,step+1).map(t=>t.question);
  return protocol.filter(row=>row.infoTyp==="Rueckfrage"&&!String(row.rueckmeldung1??"").trim()&&
      asked.some(q=>q.information===row.information&&promptSender(row)===q.anvon))
    .map(row=>({nr:row.nr,datum:row.datum??"",zeit:row.zeit??"",infoTyp:row.infoTyp,anvon:promptSender(row),
      ergehtAn:row.ergehtAn??[],externalRecipients:row.ergehtAn??[],information:row.information}));
}
const promptSender=row=>String(row.anvon??"").replace(/^(?:Von|An):\s*/i,"").trim();

function resolveContext({fixture,coreSnapshot:s}){
  const {step,elapsedMinutes}=fixture.context,{world}=ticks[step];
  const protocol=s.protocol.map(row=>({...row,id:row.nr}));
  const scenarioControl=buildScenarioControl({worldNow:world.now,worldDelta:world.delta,forecast:world.forecast,
    activeEffects:[],taskDeltaSummary:[],budgets:BUDGETS,llmProtokollMin:LIMITS.min,llmProtokollMax:LIMITS.max});
  return {llmInput:{roles:s.roles,firstStep:false,elapsedMinutes,scenarioControl,llmProtokollMin:LIMITS.min,llmProtokollMax:LIMITS.max},
    scenario:pack,openQuestions:openCourseQuestions(s.protocol,step),compressedBoard:compressBoard(flattenBoard(s.board)),
    compressedProtokoll:compressProtokoll(protocol),compressedAufgaben:compressAufgaben([],s.roles.active),
    knowledgeContext:"",disasterContext:"",learnedResponses:"",memorySnippets:[]};
}
export function createPackCourseProvider({probe,resolveScope,loadTemplates=promptBuilders.loadPromptTemplates,loadTaskConfig=getModelForTask,readBehavior}){
  const preparePrompt=createProductionPromptPreparer({promptBuilders,loadTemplates,loadTaskConfig,resolveContext,numBatch:CONFIG.llmNumBatch||512});
  const core=createCoreSequenceProvider({probe,resolveScope,resolveStepTime:packCourseTime,preparePrompt,phase:"experimental",
    worldStep:({fixture})=>ticks[fixture.context.step].raw,
    limits:({fixture,snapshot})=>({protocolMin:LIMITS.min,protocolLimit:LIMITS.max,
      openProtocolNumbers:openCourseQuestions(snapshot.protocol,fixture.context.step).map(q=>q.nr)})});
  return Object.freeze({...core,prepareSequenceCase:args=>runWithChatbotBehavior(async()=>{
    const result=await core.prepareSequenceCase(args);
    const {world,question}=ticks[args.fixture.context.step];
    if(!result.messages.some(m=>m.role==="user"&&m.content.includes(JSON.stringify(world.now))&&m.content.includes(question.information)))
      throw new BenchmarkFailure("TEMPLATE_INVALID","Experimentelle Vorlage enthält Weltstand oder Rückfrage nicht");
    const {maxBoardItems,maxProtokollItems}=CONFIG.prompt;
    const exerciseDigest=createHash("sha256").update(JSON.stringify([args.fixture.version,result.promptVersion,result.validationContext.activeRoles,
      maxBoardItems,maxProtokollItems,result.fictionalBase.version,result.fictionalBase.digest])).digest("hex");
    const previous=args.previousContext??args.referenceContext;
    if(previous&&previous.exerciseDigest!==exerciseDigest)
      throw new BenchmarkFailure("TEMPLATES_CHANGED","Vorlagen, Rollen oder Kontextgrenzen des ScenarioPack-Verlaufs wurden geändert");
    result.sequenceContext={...result.sequenceContext,exerciseDigest};
    result.promptVersion=exerciseDigest;
    return result;
  },readBehavior)});
}
