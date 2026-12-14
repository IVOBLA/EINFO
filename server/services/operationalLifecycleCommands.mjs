// SQL command boundary for the existing status, scenario settings,
// initialsetup, Stabsstart and end endpoints. Authorization belongs to
// the HTTP caller; this layer never accepts an implicit/current mutation scope.
import {projectScenarioSettings,projectStabStatus} from "./operationalScenarioProjection.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function expected(scope,allowEmpty=false){
  if(!scope||!(typeof scope.id==="string"&&scope.id.trim()||allowEmpty&&scope.id===null)||
    !(scope.generation===null||uuid.test(scope.generation??""))||scope.id===null&&scope.generation!==null)
    throw fail("Erwarteter Arbeitsbereich fehlt");
  return {id:scope.id,generation:scope.generation};
}
function requestId(value){
  if(typeof value!=="string"||!uuid.test(value))throw fail("Auftrags-ID ungültig");
  return value;
}
export function createOperationalLifecycleCommands({domain,loadTemplates,loadEtbPolicy,loadDisasterCategories=async()=>[],checklist,defaultStab}){
  if(typeof loadTemplates!=="function"||typeof loadEtbPolicy!=="function")throw TypeError("Config lifecycle inputs required");
  async function status(){return projectStabStatus(await domain.lifecycle.read());}
  async function settings(){return projectScenarioSettings(await domain.lifecycle.read());}
  async function validateEventType(value){
    const types=await loadDisasterCategories();
    if(value==null||value===""){
      if(types.length)throw fail("Katastrophenkategorie auswählen");
      return null;
    }
    if(typeof value!=="string"||!types.includes(value))throw fail("Unbekannte Katastrophenkategorie");
    return value;
  }
  async function issueSafely(scope){
    if(!checklist)return {};
    try{return await checklist.issue({scope});}
    catch{console.warn("[checklist] Ausgabe unvollständig");return {checklistWarning:"Checkliste konnte nicht vollständig ausgegeben werden – erneut ausgeben"};}
  }
  async function reissue({scope}){return {ok:true,...await checklist.issue({scope:expected(scope)})};}
  async function updateSettings({scope,patch,actor}){
    let typeChanged=false;
    if(Object.hasOwn(patch??{},"artDesEreignisses")){
      // Unveränderte historische Freitextwerte dürfen bei anderen Änderungen erhalten bleiben.
      const current=await domain.lifecycle.read();
      if(patch.artDesEreignisses===current.event_type||patch.artDesEreignisses===(current.event_type??"Unbekannt")){
        // "Unbekannt" ist nur die Projektion eines fehlenden Wertes, kein Katalogeintrag.
        // Ein unverändert mitgesendetes Feld darf weder NULL noch historischen Freitext überschreiben.
        const {artDesEreignisses:unchanged,...rest}=patch;
        patch=rest;
      }else{
        patch={...patch,artDesEreignisses:await validateEventType(patch.artDesEreignisses)};typeChanged=true;
      }
    }
    const state=await domain.lifecycle.updateSettings({scope:expected(scope),patch,actor});
    return {success:true,message:"Szenario-Konfiguration aktualisiert",config:projectScenarioSettings(state),...(typeChanged&&state.active?await issueSafely(scope):{})};
  }
  async function start({scope,requestKey,payload={},actor}){
    const id=requestId(requestKey),expectedScope=expected(scope,true),scenarioId="scenario_"+id;
    if(!payload||Array.isArray(payload)||typeof payload!=="object")throw fail("Stabsstart-Auftrag ungültig");
    for(const key of ["einsatztitel","dienststelle","ausgangslage"]){
      if(payload[key]!=null&&typeof payload[key]!=="string")throw fail("Stabsstart-Auftrag ungültig");
    }
    const title=payload.einsatztitel?.trim()||"Stabsarbeit";
    const stab=payload.dienststelle?.trim()||defaultStab;
    const initialSituation=payload.ausgangslage??"";
    // Alt-API-Aufrufer ohne neues Feld bleiben kompatibel; die GUI sendet es immer.
    if(Object.hasOwn(payload,"katastrophenkategorie")&&Object.hasOwn(payload,"einsatzart")&&payload.katastrophenkategorie!==payload.einsatzart)throw fail("Widersprüchliche Katastrophenkategorie");
    const hasCategory=Object.hasOwn(payload,"katastrophenkategorie")||Object.hasOwn(payload,"einsatzart");
    const category=hasCategory?await validateEventType(Object.hasOwn(payload,"katastrophenkategorie")?payload.katastrophenkategorie:payload.einsatzart):null;
    const templates=await loadTemplates();
    const receipt=await domain.initialSetup.resetAndStart({
      requestId:id,expectedScope,newWorkspace:{id:scenarioId,title,stab},actor,templates,
      start:{generation:id,exercise:payload.exercise??false,eventType:category,initialSituation,weather:payload.wetter??null}
    });
    return {ok:true,scenarioId,active:receipt.active,generation:receipt.new_generation,message:`Stab hochgefahren. scenarioId=${scenarioId}`,...(receipt.active?await issueSafely({id:scenarioId,generation:receipt.new_generation}):{})};
  }
  async function reset({scope,requestKey,actor}){
    const id=requestId(requestKey),expectedScope=expected(scope,true),scenarioId="normal_"+id;
    const receipt=await domain.initialSetup.reset({requestId:id,expectedScope,newWorkspace:{id:scenarioId,title:"Normalbetrieb",stab:defaultStab},
      actor,templates:await loadTemplates()});
    return {ok:true,scenarioId,archive:receipt.archive_name,replayed:receipt.replayed};
  }
  async function end({scope,actor}){
    const verified=expected(scope);
    const etbPolicy=await loadEtbPolicy();
    const state=await domain.lifecycle.end({...verified,actor,etbPolicy});
    return {ok:true,...projectStabStatus(state)};
  }
  return Object.freeze({status,settings,updateSettings,start,reset,end,reissue});
}
