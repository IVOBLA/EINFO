// Verbindet das Regelwerk mit Core: liest Aktionen des Stabes, lässt sie erkennen und schreibt Stand, Einsatzstellen und
// Meldungen in EINER Transaktion. Bricht etwas ab, bleibt der bisherige Stand vollständig bestehen.
import {createHash,randomUUID} from "node:crypto";
import {initialState,scenarioStep} from "../utils/scenarioEngine.mjs";
import {scriptErrors} from "../utils/scenarioScript.mjs";
import {recognize as recognizeText,refine,verifyRecognition,recognitionPrompt} from "../utils/scenarioRecognition.mjs";
import {validateSimulationResponse} from "../utils/simulationContract.mjs";
import {calculateRoles,STABSSTELLEN} from "../utils/simulationRolePolicy.mjs";
import {needsProtocolConfirmation} from "../utils/protocolConfirmation.mjs";
import {isDiscarded} from "../utils/protocolDiscard.mjs";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {protocolInputFromRow} from "./operationalProtocolCommands.mjs";

const fail=(message,status=409)=>Object.assign(Error(message),{status});
const actor={id:"system:simulation",label:"Simulation"};
const KANAL="CHATBOT",LEITUNG=["LTSTB","LTSTBSTV"];
const uuid=seed=>{const h=createHash("sha256").update(seed).digest("hex");return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};

/** Ausgänge des Stabes, die bei der Gegenstelle angekommen sind. LtStb bestätigt vor der Weiterleitung (Vorgabe 26.12.2026). */
export function releasedMessages(rows,state,{online,done}){
  const active=new Set(online),leitung=LEITUNG.some(r=>active.has(r)),result=[];
  for(const row of rows){
    const nr=Number(row.gz),rolle=row.details?.meta?.createdByRole;
    if(row.channel===KANAL||!["aus","both"].includes(row.direction)||isDiscarded(row)||!STABSSTELLEN.has(rolle)||done.has(nr))continue;
    const entry=projectOperationalProtocolRow(row,state);
    const offen=needsProtocolConfirmation(entry)&&!entry.otherRecipientConfirmation?.confirmed&&!entry.msManualLtStbConfirmation?.confirmed;
    if(offen&&leitung)continue;
    result.push({nr,rolle,text:row.content,revision:row.revision,bestaetigen:offen,wartet:active.has("MS")&&row.completed_at==null&&!entry.directCommunication});
  }
  return result;
}

export function createOperationalScenarioRun({domain,getOnlineRoles,askModel=null,clock=()=>new Date(),log=()=>{}}){
  async function start({scope,template}){
    const errors=scriptErrors(template?.drehbuch,{durationMinutes:template?.duration_minutes});
    if(errors.length)throw fail("Drehbuch ungültig: "+errors.join("; "),400);
    const id=randomUUID();
    await domain.atomic({scope,board:true},async tx=>{
      const run=await tx.simulation.load();
      if(run&&!run.state.beendet)throw fail("In diesem Arbeitsbereich läuft bereits eine Übung");
      await tx.simulation.start({id,snapshot:{template:{id:template.id,title:template.title},script:template.drehbuch,
        minuten:template.simulation?.minutes_per_step??5,dauer:template.duration_minutes,state:initialState(template.drehbuch)}});
    });
    return {id};
  }
  async function recognize(script,message,offen){
    const own=offen.filter(o=>o.rolle===message.rolle);
    const {erkannt,unklar}=recognizeText(script,message.text,{offen:own});
    if(!unklar||!askModel)return {erkannt,quelle:"Regeln",urteil:null};
    let urteil=null;
    try{
      urteil=verifyRecognition(script,await askModel(recognitionPrompt(script,{text:message.text,offen:own})));
      if(!urteil)log("Modellantwort verworfen",{nr:message.nr});
    }catch(error){log("Sprachmodell nicht verfügbar",{nr:message.nr,error:error.message});}
    return {erkannt:refine(erkannt,urteil),quelle:urteil?"KI":"Regeln",urteil};
  }
  // Doppelte Auslösung darf die Übungszeit nicht zweimal vorrücken. Zwischen Prozessen schützt zusätzlich der Schrittzähler.
  let laeuft=false;
  async function step(options){
    if(laeuft)throw fail("Ein Übungsschritt läuft bereits");
    laeuft=true;
    try{return await runStep(options);}finally{laeuft=false;}
  }
  async function runStep({scope}){
    const online=[...await getOnlineRoles()],{active}=calculateRoles(online);
    // Ohne angemeldete Stabsstelle: kein Schritt, kein Modellaufruf, die Übungszeit steht.
    if(!active.length)return {pausiert:true};
    const {run,messages}=await domain.snapshot(async(state,read)=>{
      const run=await read?.simulationRun();
      if(!run)throw fail("Keine Übung gestartet",404);
      return {run,messages:releasedMessages(await read.protocol.list(),state,{online,done:new Set(run.state.verarbeitet)}).filter(m=>!m.wartet)};
    },{readOnly:true});
    if(run.state.beendet)return {beendet:true};
    const known=new Map();
    for(const m of messages)known.set(m.nr,{revision:m.revision,...await recognize(run.script,m,run.state.offen)});
    // Modellaufrufe dauern. Rollen, Meldungen und Stand werden deshalb in der Transaktion neu gelesen.
    const jetzt=[...await getOnlineRoles()],rollen=calculateRoles(jetzt).active;
    if(!rollen.length)return {pausiert:true};
    return domain.atomic({scope,board:true},async(tx,state)=>{
      const current=await tx.simulation.load();
      if(current?.id!==run.id||current.step!==run.step)throw fail("Übungsschritt wurde inzwischen ausgeführt");
      const rows=await tx.protocol.list(),cards=new Map((await tx.incidents.list()).map(c=>[c.id,c])),at=clock();
      const released=releasedMessages(rows,state,{online:jetzt,done:new Set(run.state.verarbeitet)});
      for(const m of released.filter(m=>m.bestaetigen)){
        const row=await tx.protocol.getLocked({nr:m.nr}),input=protocolInputFromRow(row);
        await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:{...input,details:{...input.details,otherRecipientConfirmation:{confirmed:true,by:"Simulation",byRole:"LTSTB",at:at.getTime()}}}});
      }
      const einheiten=Object.fromEntries(Object.entries(run.state.einsatzstellen).map(([key,id])=>[key,cards.get(id)?.assigned_unit_ids?.length??0]));
      const result=scenarioStep(run.script,run.state,{angemeldet:rollen,minuten:run.minuten,dauer:run.dauer,einheiten,
        meldungen:released.filter(m=>!m.wartet&&known.get(m.nr)?.revision===m.revision).map(m=>({nr:m.nr,rolle:m.rolle,erkannt:known.get(m.nr).erkannt}))});
      const operations={board:{createIncidentSites:result.einsatzstellen.map(e=>({content:e.titel,status:"open",ort:e.ort,typ:e.typ,description:e.beschreibung,
        ...(e.latitude===undefined?{}:{latitude:e.latitude,longitude:e.longitude})})),updateIncidentSites:[]},protokoll:{create:result.meldungen}};
      // Derselbe strenge Vertrag wie für Modellantworten: Was ihn verletzt, wird nie geschrieben.
      const checked=validateSimulationResponse(JSON.stringify({operations}),"operations",{activeRoles:rollen,protocolNumbers:new Set(rows.map(r=>Number(r.gz)))});
      if(!checked.valid)throw fail("Übungsschritt verletzt den Simulationsvertrag: "+checked.error,500);
      const key=`${run.id}:${run.step+1}`;
      for(const e of result.einsatzstellen){
        const id=uuid(key+":"+e.key);
        await tx.incidents.create({id,actor,input:{title:e.titel,columnId:"neu",sortOrder:2147483647,incidentType:e.typ,description:e.beschreibung,
          latitude:e.latitude??null,longitude:e.longitude??null,details:{ort:e.ort,timestamp:at.toISOString(),updated:at.toISOString()}}});
        result.state.einsatzstellen[e.key]=id;
      }
      for(const [i,m] of result.meldungen.entries()){
        await tx.protocol.create({actor,requestKey:"sim:"+createHash("sha256").update(key+":m:"+i).digest("hex"),input:{eventAt:at.toISOString(),direction:m.richtung,channel:KANAL,
          messageType:m.infoTyp,sender:m.richtung==="aus"?m.ergehtAn[0]:m.anvon,content:m.information,status:"open",recipients:m.ergehtAn.map(r=>({id:r,label:r})),
          actions:Array.from({length:5},(_,k)=>({action:"",responsibility:k===0&&m.richtung==="ein"?m.ergehtAn[0]:null,status:"open"})),
          details:{betreff:subjectFromInformation(m.information),ergehtAnText:"",rueckmeldung1:"",meta:{createdByRole:m.richtung==="aus"?m.anvon:"LTSTB",...(m.bezugNr?{bezugNr:m.bezugNr}:{})},
            ...(m.richtung==="aus"?{otherRecipientConfirmation:LEITUNG.some(r=>rollen.includes(r))?{confirmed:false,by:null,byRole:null,at:null}:{confirmed:true,by:"Simulation",byRole:"LTSTB",at:at.getTime()}}:{})}}});
      }
      for(const nr of new Set(result.meldungen.filter(m=>m.bezugNr&&m.infoTyp==="Rueckmeldung").map(m=>m.bezugNr))){
        const row=await tx.protocol.getLocked({nr}),input=protocolInputFromRow(row);
        if(!input.details.rueckmeldung1)await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:{...input,details:{...input.details,rueckmeldung1:"answered"}}});
      }
      await tx.simulation.step({id:run.id,snapshot:{step:run.step+1,state:result.state,rollen,
        erkennung:[...known].map(([nr,k])=>({nr,quelle:k.quelle,urteil:k.urteil,erkannt:k.erkannt}))}});
      return {pausiert:false,beendet:result.state.beendet,minute:result.state.minute,einsatzstellen:result.einsatzstellen.map(e=>e.key),meldungen:result.meldungen.length};
    });
  }
  const read=()=>domain.snapshot(async(_state,r)=>r?.simulationRun()??null,{readOnly:true});
  return Object.freeze({start,step,read});
}
