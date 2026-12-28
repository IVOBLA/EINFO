// Übungssimulation nach Drehbuch: verbindet das Regelwerk mit Core. Liest Aktionen des Stabes, lässt sie erkennen und schreibt
// Stand, Einsatzstellen, Einheiten, Aufgaben und Meldungen in EINER Transaktion. Bricht etwas ab, bleibt der bisherige Stand.
import {createHash,randomUUID} from "node:crypto";
import {AUFGABENSTATUS,ergaenzeAnforderung,initialState,scenarioStep} from "../utils/scenarioEngine.mjs";
import {exerciseErrors} from "../utils/scenarioScript.mjs";
import {recognize,refine,sinngleich,verifyRecognition,recognitionPrompt} from "../utils/scenarioRecognition.mjs";
import {validateSimulationResponse} from "../utils/simulationContract.mjs";
import {calculateRoles,normalizeRole,STABSSTELLEN} from "../utils/simulationRolePolicy.mjs";
import {needsProtocolConfirmation} from "../utils/protocolConfirmation.mjs";
import {isDiscarded} from "../utils/protocolDiscard.mjs";
import {subjectFromInformation} from "../utils/geschaeftsbuch.mjs";
import {haversineKm} from "../utils/geoDistance.mjs";
import {projectOperationalProtocolRow} from "./operationalProtocolProjection.mjs";
import {protocolInputFromRow} from "./operationalProtocolCommands.mjs";
import {taskInputFromRow} from "./operationalTaskCommands.mjs";

const fail=(message,status=409)=>Object.assign(Error(message),{status});
const actor={id:"system:simulation",label:"Simulation"};
const KANAL="CHATBOT",LEITUNG=["LTSTB","LTSTBSTV"];
const uuid=seed=>{const h=createHash("sha256").update(seed).digest("hex");return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;};

/** Geht die Meldung nur an besetzte Stabsstellen? Dann entscheidet dort ein Mensch, sie veranlasst außen noch nichts. */
function nurAnBesetzte(row,rolle,active){
  const an=[...(row.recipients??[]).map(r=>[r.id,r.label].map(normalizeRole).find(x=>STABSSTELLEN.has(x))),
    ...(row.details?.ergehtAnText?.trim()?[undefined]:[])];
  const gegenstelle=normalizeRole(String(row.sender??"").replace(/^(an|von):\s*/i,""));
  if(gegenstelle&&gegenstelle!==rolle)an.push(gegenstelle);
  return an.length>0&&an.every(x=>active.has(x));
}
/** Von welcher Stabsstelle kommt die Meldung? Erfasst die Meldestelle einen Ausgang vom Papier, steht die Stelle im Absenderfeld.
 * Fehlt sie dort, gilt der LtStb, der jeden Ausgang bestätigt. */
function herkunft(row){
  const erfasst=normalizeRole(row.details?.meta?.createdByRole);
  if(!["MS","MELDESTELLE"].includes(erfasst))return erfasst;
  const absender=normalizeRole(String(row.sender??"").replace(/^(an|von):\s*/i,""));
  return STABSSTELLEN.has(absender)?absender:row.direction==="aus"?"LTSTB":null;
}
/** Ausgänge des Stabes, die bei der Gegenstelle angekommen sind. LtStb bestätigt vor der Weiterleitung (Vorgabe 26.12.2026). */
export function releasedMessages(rows,state,{online,done,abNr=0,lauf=null}){
  const active=new Set(online),leitung=LEITUNG.some(r=>active.has(r)),result=[];
  for(const row of rows){
    const nr=Number(row.gz),rolle=herkunft(row);
    // Von der Simulation geschriebene Aufträge gehen denselben Weg, aber nur die dieser Übung.
    const sim=row.details?.meta?.simulation,massnahme=lauf&&sim?.lauf===lauf?sim.massnahme:null;
    if(row.channel===KANAL&&!massnahme||!["aus","both"].includes(row.direction)||isDiscarded(row)||!STABSSTELLEN.has(rolle)||done.has(nr)||nr<=abNr||nurAnBesetzte(row,rolle,active))continue;
    const entry=projectOperationalProtocolRow(row,state);
    const offen=needsProtocolConfirmation(entry)&&!entry.otherRecipientConfirmation?.confirmed&&!entry.msManualLtStbConfirmation?.confirmed;
    if(offen&&leitung)continue;
    result.push({nr,rolle,massnahme,text:row.content,revision:row.revision,bestaetigen:offen,wartet:active.has("MS")&&row.completed_at==null&&!entry.directCommunication});
  }
  return result.sort((a,b)=>a.nr-b.nr);
}

/** Nächstgelegene freie Einheit: Position des Fahrzeugs, sonst Standort der Feuerwehr. Gleich weit: größere Mannschaft zuerst. */
export function nearestUnit(units,locations,site){
  const punkt=(lat,lng)=>lat!=null&&lng!=null&&Number.isFinite(Number(lat))&&Number.isFinite(Number(lng))?{lat:Number(lat),lng:Number(lng)}:null;
  const ziel=punkt(site.latitude,site.longitude);
  if(!ziel)return null;
  return units.filter(u=>u.effective_available&&u.incident_id==null&&u.origin!=="clone").flatMap(u=>{
    const g=locations[u.organization_label],p=punkt(u.latitude,u.longitude)??punkt(g?.lat,g?.lon??g?.lng);
    return p?[{unit:u,km:haversineKm(ziel,p)}]:[];
  }).sort((a,b)=>a.km-b.km||(b.unit.crew??0)-(a.unit.crew??0)||String(a.unit.unit_id).localeCompare(String(b.unit.unit_id)))[0]?.unit??null;
}

export function createOperationalScenarioRun({domain,getOnlineRoles,loadGroupLocations=async()=>({}),clock=()=>new Date()}){
  const rollen=async()=>calculateRoles(await getOnlineRoles());
  async function start({scope,template}){
    if(!template?.drehbuch)throw fail("Dieses Szenario hat kein Drehbuch und kann nicht gestartet werden",400);
    const errors=exerciseErrors(template);
    if(errors.length)throw fail("Szenario ungültig: "+errors.join("; "),400);
    const id=randomUUID();
    await domain.atomic({scope,board:true},async tx=>{
      const run=await tx.simulation.load();
      if(run&&!run.state.beendet&&!run.state.angehalten)throw fail("In diesem Arbeitsbereich läuft bereits eine Übung");
      // Meldungen von vor dem Start gehören nicht zu dieser Übung, auch nicht die einer früheren im selben Arbeitsbereich.
      const abNr=(await tx.protocol.list()).reduce((max,row)=>Math.max(max,Number(row.gz)),0);
      await tx.simulation.start({id,snapshot:{abNr,template:{id:template.id,title:template.title,description:template.description??""},script:template.drehbuch,
        minuten:template.simulation?.minutes_per_step??5,dauer:template.duration_minutes,taktMinuten:template.simulation?.llm_interval_minutes??null,
        begonnen_um:clock().toISOString(),state:initialState(template.drehbuch)}});
    });
    return {id};
  }
  /** Anhalten und Fortsetzen durch den Admin. Der Stand liegt in Core und übersteht Neustarts. */
  async function halt({scope,angehalten,beenden=false}){
    return domain.atomic({scope,board:true},async tx=>{
      const run=await tx.simulation.load();
      if(!run||run.state.beendet)throw fail("Keine laufende Übung",404);
      const state=beenden?{...run.state,beendet:true,verlauf:[...run.state.verlauf,{minute:run.state.minute,text:"Übung vom Administrator beendet"}]}:{...run.state,angehalten};
      if(beenden||run.state.angehalten!==angehalten)await tx.simulation.step({id:run.id,snapshot:{step:run.step,state,rollen:[],erkennung:[]}});
      return {angehalten:state.angehalten,beendet:state.beendet};
    });
  }
  // Der Reihe nach: Kommen Anforderung und Ergänzung („200 Stück“) im selben Schritt an, kennt die zweite Meldung schon die erste.
  const judge=(run,meldungen)=>{
    let alle=run.state.offen;
    return meldungen.map(m=>{
      const offen=alle.filter(o=>o.rolle===m.rolle);
      // Hat der LtStb den Auftrag einer unbesetzten Stelle geändert, gilt sein Text und nicht mehr die Maßnahme des Drehbuchs.
      const vorlage=m.massnahme&&run.script.gefahren.flatMap(g=>g.massnahmen).find(x=>x.id===m.massnahme)?.auftrag,simuliert=!!vorlage&&sinngleich(run.script,vorlage,m.text);
      const urteil=simuliert?{erkannt:[{ziel:"f:"+m.massnahme,ort:"",menge:0}],unklar:false}:recognize(run.script,m.text,{offen});
      for(const e of urteil.erkannt)if(e.ziel.startsWith("r:"))alle=ergaenzeAnforderung(alle,m.rolle,e).offen;
      return {m,offen,simuliert,...urteil};
    });
  };
  const pending=async(state,read,run,online)=>releasedMessages(await read.protocol.list(),state,{online,done:new Set(run.state.verarbeitet),abNr:run.abNr,lauf:run.id}).filter(m=>!m.wartet);
  // In einer HTTP-Route ist die Sicht {state,read} schon offen. Eine zweite würde auf eine weitere Core-Verbindung warten.
  const lesen=(sicht,fn)=>sicht?fn(sicht.state,sicht.read):domain.snapshot(fn,{readOnly:true});
  /** Meldungen, zu denen kein Stichwort passt: Nur sie gehen an das Sprachmodell. Schreibt nichts. */
  async function unclear(sicht=null){
    const online=[...await getOnlineRoles()];
    if(!calculateRoles(online).active.length)return [];
    return lesen(sicht,async(state,read)=>{
      const run=await read?.simulationRun();
      if(!run||run.state.beendet||run.state.angehalten)return [];
      return judge(run,await pending(state,read,run,online)).filter(u=>u.unklar).slice(0,5)
        .map(({m,offen})=>({nr:m.nr,revision:m.revision,...recognitionPrompt(run.script,{text:m.text,offen})}));
    });
  }
  // Doppelte Auslösung darf die Übungszeit nicht zweimal vorrücken. Zwischen Prozessen schützt zusätzlich der Schrittzähler.
  let laeuft=false;
  async function step(options){
    if(laeuft)throw fail("Ein Übungsschritt läuft bereits");
    laeuft=true;
    try{return await runStep(options);}finally{laeuft=false;}
  }
  /** @param urteile [{nr,revision,antwort}] Rohantworten des Sprachmodells; antwort null = Modell nicht verfügbar, es gelten die Regeln */
  async function runStep({scope,urteile=[]}){
    const online=[...await getOnlineRoles()],aktiv=calculateRoles(online).active;
    // Ohne angemeldete Stabsstelle: kein Schritt, kein Schreibzugriff, die Übungszeit steht.
    if(!aktiv.length)return {pausiert:true};
    const standorte=await loadGroupLocations(),answers=new Map(urteile.map(u=>[u.nr,u]));
    return domain.atomic({scope,board:true,roleIds:[...STABSSTELLEN]},async(tx,state)=>{
      const run=await tx.simulation.load();
      if(!run)throw fail("Keine Übung gestartet",404);
      if(run.state.beendet)return {beendet:true};
      if(run.state.angehalten)return {angehalten:true};
      const rows=await tx.protocol.list(),cards=new Map((await tx.incidents.list()).map(c=>[c.id,c])),at=clock(),verworfen=[];
      // Was gerade jemand bearbeitet, kommt nach dem Schließen dran: Der Text kann sich noch ändern.
      const geoeffnet=new Set(await tx.protocolLocks.lockedNumbers());
      const released=releasedMessages(rows,state,{online,done:new Set(run.state.verarbeitet),abNr:run.abNr,lauf:run.id}).filter(m=>!geoeffnet.has(m.nr));
      const erkennung=[];
      for(const {m,simuliert,erkannt,unklar} of judge(run,released.filter(m=>!m.wartet))){
        if(!unklar){erkennung.push({nr:m.nr,rolle:m.rolle,quelle:simuliert?"Simulation":"Regeln",urteil:null,erkannt});continue;}
        const answer=answers.get(m.nr);
        // Noch nicht oder in einer anderen Fassung beurteilt: im nächsten Schritt.
        if(!answer||answer.revision!==m.revision)continue;
        const urteil=answer.antwort==null?null:verifyRecognition(run.script,answer.antwort);
        if(answer.antwort!=null&&!urteil)verworfen.push({nr:m.nr,antwort:String(answer.antwort).slice(0,500)});
        erkennung.push({nr:m.nr,rolle:m.rolle,quelle:urteil?"KI":"Regeln",urteil,erkannt:refine(erkannt,urteil)});
      }
      for(const m of released.filter(m=>m.bestaetigen)){
        const row=await tx.protocol.getLocked({nr:m.nr}),input=protocolInputFromRow(row);
        await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:{...input,details:{...input.details,otherRecipientConfirmation:{confirmed:true,by:"Simulation",byRole:"LTSTB",at:at.getTime()}}}});
      }
      const site=key=>cards.get(run.state.einsatzstellen[key]),keys=Object.keys(run.state.einsatzstellen).filter(site);
      const result=scenarioStep(run.script,run.state,{angemeldet:aktiv,minuten:run.minuten,dauer:run.dauer,
        einheiten:Object.fromEntries(keys.map(key=>[key,site(key).assigned_unit_ids?.length??0])),
        spalten:Object.fromEntries(keys.map(key=>[key,site(key).column_id])),
        meldungen:erkennung.map(({nr,rolle,erkannt})=>({nr,rolle,erkannt}))});
      const operations={board:{createIncidentSites:result.einsatzstellen.map(e=>({content:e.titel,status:"open",ort:e.ort,typ:e.typ,description:e.beschreibung,
        ...(e.latitude===undefined?{}:{latitude:e.latitude,longitude:e.longitude})})),updateIncidentSites:[]},protokoll:{create:result.meldungen}};
      // Was den strengen Vertrag verletzt, wird nie geschrieben.
      const checked=validateSimulationResponse(JSON.stringify({operations}),"operations",{activeRoles:aktiv,protocolNumbers:new Set(rows.map(r=>Number(r.gz)))});
      if(!checked.valid)throw fail("Übungsschritt verletzt den Simulationsvertrag: "+checked.error,500);
      const key=`${run.id}:${run.step+1}`,aktionen=[];
      for(const e of result.einsatzstellen){
        const id=uuid(key+":"+e.key);
        await tx.incidents.create({id,actor,input:{title:e.titel,columnId:"neu",sortOrder:2147483647,incidentType:e.typ,description:e.beschreibung,
          latitude:e.latitude??null,longitude:e.longitude??null,details:{ort:e.ort,timestamp:at.toISOString(),updated:at.toISOString()}}});
        result.state.einsatzstellen[e.key]=id;
        aktionen.push({type:"create",category:"einsatz",relatedId:id,data:{content:e.titel,ort:e.ort,description:e.beschreibung}});
      }
      // Einheiten vor dem Statuswechsel: Die Zuteilung selbst setzt eine neue Einsatzstelle auf „In Bearbeitung“.
      for(const siteKey of result.zuteilen){
        const id=run.state.einsatzstellen[siteKey],einsatz=new Map((await tx.units.list()).map(u=>[u.unit_id,u.incident_id]));
        const unit=nearestUnit((await tx.resources.list()).map(u=>({...u,incident_id:einsatz.get(u.unit_id)??null})),standorte,cards.get(id));
        if(!unit){result.state.verlauf.push({minute:result.state.minute,text:`Keine freie Einheit mit bekanntem Standort für ${cards.get(id).title}`});continue;}
        await tx.units.transfer({actor,unitIds:[unit.unit_id],targetId:id,expectedSources:{[unit.unit_id]:null}});
        aktionen.push({type:"update",category:"einsatz",relatedId:id,data:{incidentId:id,changes:{einheit:`${unit.unit_label} ${unit.organization_label}`}}});
      }
      for(const {key:siteKey,nach} of result.statuswechsel){
        const id=run.state.einsatzstellen[siteKey],row=await tx.incidents.get({id});
        if(row.column_id===nach)continue;
        await tx.incidents.move({id,actor,expectedRevision:row.revision,fromColumnId:row.column_id,toColumnId:nach,toIndex:2147483647});
        aktionen.push({type:"update",category:"einsatz",relatedId:id,data:{incidentId:id,changes:{status:nach}}});
      }
      for(const a of result.aufgaben){
        const taskId=uuid(run.id+":aufgabe:"+a.massnahme),vorhanden=run.state.aufgaben[a.massnahme]&&await tx.tasks.exists({roleId:a.rolle,taskId});
        if(!run.state.aufgaben[a.massnahme])await tx.tasks.create({roleId:a.rolle,taskId,actor,input:{roleLabel:a.rolle,title:a.titel,description:a.beschreibung,
          responsibleId:a.rolle,responsibleLabel:a.rolle,status:a.status,dueAt:null,incidentId:null,protocolIds:[],details:{type:"Auftrag",clientId:null,meta:{simulation:a.massnahme}}}});
        else{
          // Vom Stab gelöscht oder schon weiter: nicht zurücksetzen.
          if(!vorhanden)continue;
          const row=await tx.tasks.get({roleId:a.rolle,taskId});
          if(AUFGABENSTATUS.indexOf(row.status)>=AUFGABENSTATUS.indexOf(a.status))continue;
          await tx.tasks.revise({roleId:a.rolle,taskId,actor,expectedRevision:row.revision,input:{...taskInputFromRow(row),status:a.status}});
        }
        aktionen.push({type:run.state.aufgaben[a.massnahme]?"update":"create",category:"aufgabe",relatedId:taskId,
          data:run.state.aufgaben[a.massnahme]?{taskId,changes:{status:a.status}}:{title:a.titel,type:"Auftrag",responsible:a.rolle,desc:a.beschreibung}});
      }
      const auftrag=new Map(result.auftraege.map(a=>[a.index,a.massnahme]));
      for(const [i,m] of result.meldungen.entries()){
        await tx.protocol.create({actor,requestKey:"sim:"+createHash("sha256").update(key+":m:"+i).digest("hex"),input:{eventAt:at.toISOString(),direction:m.richtung,channel:KANAL,
          messageType:m.infoTyp,sender:m.richtung==="aus"?m.ergehtAn[0]:m.anvon,content:m.information,status:"open",recipients:m.ergehtAn.map(r=>({id:r,label:r})),
          actions:Array.from({length:5},(_,k)=>({action:"",responsibility:k===0&&m.richtung==="ein"?m.ergehtAn[0]:null,status:"open"})),
          details:{betreff:subjectFromInformation(m.information),ergehtAnText:"",rueckmeldung1:"",meta:{createdByRole:m.richtung==="aus"?m.anvon:"LTSTB",...(m.bezugNr?{bezugNr:m.bezugNr}:{}),...(auftrag.has(i)?{simulation:{lauf:run.id,massnahme:auftrag.get(i)}}:{})},
            ...(m.richtung==="aus"?{otherRecipientConfirmation:LEITUNG.some(r=>aktiv.includes(r))?{confirmed:false,by:null,byRole:null,at:null}:{confirmed:true,by:"Simulation",byRole:"LTSTB",at:at.getTime()}}:{})}}});
        aktionen.push({type:"create",category:"protokoll",relatedId:null,data:{information:m.information,infoTyp:m.infoTyp,anvon:m.anvon,ergehtAn:m.ergehtAn}});
      }
      for(const nr of new Set(result.meldungen.filter(m=>m.bezugNr&&m.infoTyp==="Rueckmeldung").map(m=>m.bezugNr))){
        const row=await tx.protocol.getLocked({nr}),input=protocolInputFromRow(row);
        if(!input.details.rueckmeldung1)await tx.protocol.revise({id:row.id,expectedRevision:row.revision,actor,input:{...input,details:{...input.details,rueckmeldung1:"answered"}}});
      }
      await tx.simulation.step({id:run.id,snapshot:{step:run.step+1,state:result.state,rollen:aktiv,erkennung}});
      return {beendet:result.state.beendet,schritt:run.step+1,minute:result.state.minute,einsatzstellen:result.einsatzstellen.map(e=>e.key),
        meldungen:result.meldungen.length,aktionen,verworfen};
    });
  }
  const read=(sicht=null)=>lesen(sicht,async(_state,r)=>r?.simulationRun()??null);
  /** Kurzfassung für Anzeige und Takt, ohne Drehbuch. */
  async function status(sicht=null){
    const [run,{active,missing}]=await Promise.all([read(sicht),rollen()]);
    if(!run)return {vorhanden:false,active,missing};
    const {state}=run;
    return {vorhanden:true,id:run.id,szenario:run.template,begonnenUm:run.begonnen_um,schritt:run.step,minute:state.minute,dauer:run.dauer??null,taktMinuten:run.taktMinuten??null,
      laeuft:!state.beendet&&!state.angehalten,angehalten:state.angehalten,beendet:state.beendet,wartetAufRollen:!state.beendet&&!state.angehalten&&!active.length,active,missing,
      gefahren:run.script.gefahren.filter(g=>state.gefahren[g.id].status!=="wartet").map(g=>({titel:g.titel,status:state.gefahren[g.id].status,stufe:state.gefahren[g.id].stufe})),
      verlauf:state.verlauf.slice(-50)};
  }
  return Object.freeze({start,halt,unclear,step,read,status});
}
