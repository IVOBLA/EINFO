// Export und Import aller Einstellungen des Adminbereichs „KI & Chatbot“ als eine JSON-Datei.
// Jeder Abschnitt verwendet dieselben Prüfungen wie das Speichern im jeweiligen Panel. Der Import läuft in EINER
// Config-Transaktion: Entweder werden alle gewählten Abschnitte übernommen oder keiner.
// Nicht enthalten: Zugangsdaten und API-Schlüssel (liegen in der Dienstumgebung), Wissensbasis samt Index,
// KI-Gedächtnis, Rückmeldungen, gelernte Filtergewichte und Daten des Benchmark-Moduls.
import {createHash,randomUUID} from "node:crypto";
import {withConfigDbClient,configTransaction} from "../db/runtime.mjs";
import {loadConfigModules,lockConfigModule,writeConfigModule,invalidateConfigModules} from "./configModuleStore.mjs";
import {readKeywords,lockKeywords,writeKeywords,validateKeywords} from "./postgisKeywordsStore.js";
import {listScenarioTemplates,saveScenarioTemplate,validateScenarioTemplate} from "./scenarioTemplateStore.mjs";
import {validateExperimentalConfig,validateScenarioPacks} from "./experimentalScenarioConfig.mjs";
import {configRoles} from "./configRoles.mjs";
import {AI_ACTIONS} from "./aiActionCommands.mjs";
import {validateAiActionPolicy} from "../routes/aiActionRoutes.mjs";
import {updatePromptTemplate,promptTemplateHints} from "../routes/promptTemplateRoutes.mjs";
import {cleanWorkerConfig} from "../utils/workerConfig.mjs";
import {cleanAiAnalysisConfig} from "../utils/aiAnalysisConfig.mjs";
import {validateChatbotBehavior} from "../utils/chatbotBehaviorConfig.mjs";
import {validateFilteringRules} from "../utils/filteringRulesConfig.mjs";
import {cleanWebSearchConfig} from "../utils/webSearchConfig.mjs";
import {normalizeTaskConfig,applyTaskUpdates,applyGlobalModelOverride,applyEmbeddingModel,applyLlmServers} from "../utils/llmTaskConfig.mjs";

export const AI_SETTINGS_FORMAT="esas-ki-einstellungen";
export const AI_SETTINGS_VERSION=1;
const MAX_CHANGES=50;
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const plain=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
const roleKey=r=>String(r?.id??"").trim().toUpperCase();
const need=(value,label)=>{if(!plain(value))throw fail(label+": Abschnitt ist ungültig");return value;};
const TASK_FIELDS=["model","temperature","maxTokens","timeout","numGpu","numCtx","topP","topK","repeatPenalty","think","geo","rag"];
const pick=(value,keys)=>Object.fromEntries(keys.filter(key=>value[key]!==undefined).map(key=>[key,value[key]]));

// Abschnitt, der genau ein Config-Modul vollständig ersetzt.
const whole=(id,label,module,clean,extra={})=>({id,label,modules:[module],
  read:state=>state.modules[module],
  apply(state,value){state.modules[module]=clean(value);},...extra});

// Reihenfolge = Reihenfolge der Anwendung: Server vor den Aufgaben, Szenariopakete vor den Vorlagen, die sie verwenden.
// manual: wird im Adminpanel nicht vorausgewählt (abhängig von der Installation bzw. Rechtevergabe).
const SECTIONS=[
  {id:"llmServers",label:"Ollama-Server und Zuordnung je Aufgabe",modules:["llmTasks"],manual:true,
    note:"Nur übernehmen, wenn die Adressen auch von diesem Server aus erreichbar sind.",
    read(state){
      const config=normalizeTaskConfig(state.modules.llmTasks);
      return {servers:config.servers,embeddingServer:config.embedding.server,
        taskServers:Object.fromEntries(Object.entries(config.tasks).map(([key,task])=>[key,task.server]))};
    },
    apply(state,value,ctx){
      need(value,this.label);
      const known=normalizeTaskConfig(state.modules.llmTasks).tasks,taskServers={};
      for(const [key,server] of Object.entries(need(value.taskServers,this.label)))
        if(Object.hasOwn(known,key))taskServers[key]=server;else ctx.warn(`Unbekannte KI-Aufgabe „${key}“ wird ausgelassen.`);
      state.modules.llmTasks=applyLlmServers(state.modules.llmTasks,{servers:value.servers,embeddingServer:value.embeddingServer,taskServers});
    }},
  {id:"llm",label:"KI-Modelle und Parameter je Aufgabe",modules:["llmTasks"],
    note:"Die Modelle müssen auf dem Ollama-Server der jeweiligen Aufgabe installiert sein.",
    read(state){
      const config=normalizeTaskConfig(state.modules.llmTasks);
      return {globalModelOverride:config.globalModelOverride,embeddingModel:config.embedding.model,
        tasks:Object.fromEntries(Object.entries(config.tasks).map(([key,task])=>[key,pick(task,TASK_FIELDS)]))};
    },
    apply(state,value,ctx){
      need(value,this.label);
      let config=normalizeTaskConfig(state.modules.llmTasks);
      const embeddingBefore=config.embedding.model;
      for(const [key,task] of Object.entries(need(value.tasks,this.label))){
        if(!Object.hasOwn(config.tasks,key)){ctx.warn(`Unbekannte KI-Aufgabe „${key}“ wird ausgelassen.`);continue;}
        // Nur Felder dieses Abschnitts: Eine Serverzuordnung darf nicht ungeprüft über die Modelle mitkommen.
        const ignored=Object.keys(need(task,key)).filter(field=>!TASK_FIELDS.includes(field));
        if(ignored.length)ctx.warn(`${key}: Diese Felder gehören nicht zu diesem Abschnitt und werden ausgelassen: ${ignored.join(", ")}`);
        try{config=applyTaskUpdates(config,key,pick(task,TASK_FIELDS));}
        catch(err){throw Object.assign(fail(`${key}: ${err.message}`),{cause:err});}
      }
      config=applyGlobalModelOverride(config,value.globalModelOverride??null);
      config=applyEmbeddingModel(config,{model:value.embeddingModel??null});
      if(config.embedding.model!==embeddingBefore)
        ctx.warn("Das Embedding-Modell ändert sich. Danach unter „Wissensbasis (RAG)“ die Indexierung starten.");
      state.modules.llmTasks=config;
    }},
  whole("chatbotBehavior","KI-Kontextparameter","chatbotBehavior",validateChatbotBehavior),
  {id:"promptTemplates",label:"Prompt-Vorlagen",modules:["promptTemplates"],
    read:state=>state.modules.promptTemplates,
    apply(state,value,ctx){
      let templates=state.modules.promptTemplates;
      for(const [name,content] of Object.entries(need(value,this.label))){
        if(!Object.hasOwn(templates,name)){ctx.warn(`Unbekannte Prompt-Vorlage „${name}“ wird ausgelassen.`);continue;}
        try{templates=updatePromptTemplate(templates,name,content);}
        catch{throw fail(`Prompt-Vorlage „${name}“ ist ungültig`);}
      }
      for(const hint of promptTemplateHints(templates))ctx.warn(`${hint.name}: Der Vorlage fehlt die aktuelle Quellenregel. Details stehen nach dem Import in der Modellverwaltung.`);
      state.modules.promptTemplates=templates;
    }},
  whole("worker","Worker-Intervall","worker",cleanWorkerConfig),
  whole("aiAnalysis","KI-Analyse","aiAnalysis",cleanAiAnalysisConfig),
  {id:"aiActions",label:"KI-Aktionen (Freigaben je Rolle)",modules:["aiActions"],manual:true,
    note:"Legt fest, welche Rollen Änderungen durch die KI vorbereiten lassen dürfen.",
    read:state=>state.modules.aiActions,
    apply(state,value,ctx){
      const roles={},valid=new Set(ctx.roles.map(roleKey));
      for(const [role,actions] of Object.entries(need(need(value,this.label).roles,this.label))){
        if(!valid.has(role)){ctx.warn(`Rolle „${role}“ gibt es hier nicht. Ihre Freigaben werden ausgelassen.`);continue;}
        if(!Array.isArray(actions))throw fail("Ungültige Rollenfreigabe");
        const unknown=actions.filter(action=>!AI_ACTIONS.includes(action));
        if(unknown.length)ctx.warn(`Unbekannte KI-Aktionen für „${role}“ werden ausgelassen: ${unknown.join(", ")}`);
        roles[role]=actions.filter(action=>AI_ACTIONS.includes(action));
      }
      state.modules.aiActions=validateAiActionPolicy({enabled:value.enabled,roles},ctx.roles);
    }},
  whole("aiMemoryLearning","Lernen aus Rückmeldungen (Schalter)","aiMemoryLearning",value=>{
    if(typeof value?.enabled!=="boolean")throw fail("Lernkonfiguration ungültig");
    return {enabled:value.enabled};
  }),
  whole("filteringRules","Hybrid-Filter (Regeln)","filteringRules",validateFilteringRules),
  whole("webSearch","Websuche","webSearch",cleanWebSearchConfig),
  {id:"geoKeywords",label:"Geo-Schlüsselwörter und kritische Infrastruktur",modules:[],
    note:"Steuert, welche Fragen als Geo-Frage gelten und welche Einrichtungen als kritische Infrastruktur zählen.",
    read:state=>state.keywords,
    apply(state,value){state.keywords=validateKeywords(need(value,this.label));}},
  whole("experimentalScenarioConfig","Experimentelle Szenarioeinstellungen","experimentalScenarioConfig",validateExperimentalConfig),
  {id:"scenarioPacks",label:"Szenariopakete",modules:["scenarioPacks"],
    note:"Gleichnamige Pakete werden ersetzt, alle anderen bleiben erhalten.",
    read:state=>state.modules.scenarioPacks,
    apply(state,value){
      const current=state.modules.scenarioPacks;
      state.modules.scenarioPacks=validateScenarioPacks({...current,...need(value,this.label)},current);
    }},
  {id:"scenarioTemplates",label:"Szenariovorlagen",modules:[],
    note:"Gleichnamige Vorlagen werden ersetzt, alle anderen bleiben erhalten.",
    read:state=>state.templates,
    apply(state,value,ctx){
      const templates={...state.templates};
      for(const [id,template] of Object.entries(need(value,this.label))){
        try{validateScenarioTemplate(template);}
        catch{throw fail(`Szenariovorlage „${id}“ ist ungültig`);}
        if(template.id!==id)throw fail(`Szenariovorlage „${id}“: Kennung stimmt nicht überein`);
        const pack=template.experimental_szenariopack?.packFile;
        if(pack&&!Object.hasOwn(state.modules.scenarioPacks,pack))ctx.warn(`Vorlage „${id}“ braucht das Szenariopaket ${pack}. Den Abschnitt „Szenariopakete“ mit übernehmen.`);
        templates[id]=template;
      }
      state.templates=templates;
    }},
];
const MODULES=[...new Set(SECTIONS.flatMap(section=>section.modules))].sort();

// Schlüsselreihenfolge ist ohne Bedeutung (jsonb sortiert um).
const stable=value=>JSON.stringify(value,(_key,v)=>plain(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const same=(a,b)=>stable(a)===stable(b);
const digest=state=>createHash("sha256").update(stable([state.modules,state.templates,state.keywords])).digest("hex");

const short=value=>{
  if(value===undefined||value===null)return "–";
  const text=typeof value==="string"?value:JSON.stringify(value);
  return text.length>120?text.slice(0,117)+"…":text;
};
function differences(before,after,path=""){
  if(same(before,after))return [];
  // Listen und lange Texte gelten als ein Wert.
  if(!plain(before)||!plain(after))return [{path,before:short(before),after:short(after)}];
  return [...new Set([...Object.keys(before),...Object.keys(after)])].sort()
    .flatMap(key=>differences(before[key],after[key],path?path+" › "+key:key));
}

// Liefert den neuen Stand. Ohne fachlichen Unterschied bleibt der bisherige Stand, damit keine leere Revision entsteht.
function applySection(section,state,value,ctx){
  const next=structuredClone(state);
  section.apply(next,value,ctx);
  return same(section.read(state),section.read(next))?state:next;
}

function parse(file){
  if(!plain(file)||file.format!==AI_SETTINGS_FORMAT||!plain(file.sections))throw fail("Die Datei ist kein Export der KI-Einstellungen aus ESAS");
  if(!Number.isInteger(file.formatVersion)||file.formatVersion<1)throw fail("Die Formatversion der Datei ist ungültig");
  if(file.formatVersion>AI_SETTINGS_VERSION)throw fail("Die Datei stammt aus einer neueren ESAS-Version. Zuerst dieses System aktualisieren.");
  return file.sections;
}

export function createAiSettingsTransfer({read=withConfigDbClient,transaction=configTransaction,loadRoles=configRoles.get}={}){
  async function load(client){
    const modules=await loadConfigModules(client,MODULES),rows=await listScenarioTemplates(client),keywords=await readKeywords(client);
    return {state:{modules,keywords,templates:Object.fromEntries(rows.map(row=>[row.template.id,row.template]))},
      revisions:new Map(rows.map(row=>[row.template.id,row.revision]))};
  }
  async function exportSettings({source=null}={}){
    const {state}=await read(load);
    return {format:AI_SETTINGS_FORMAT,formatVersion:AI_SETTINGS_VERSION,exportedAt:new Date().toISOString(),source,
      sections:Object.fromEntries(SECTIONS.map(section=>[section.id,section.read(state)]))};
  }
  // Vergleicht jeden Abschnitt für sich mit dem aktuellen Stand. Ein fehlerhafter Abschnitt sperrt nur sich selbst.
  async function preview(file){
    const input=parse(file),roles=await loadRoles(),{state}=await read(load);
    const sections=SECTIONS.filter(section=>Object.hasOwn(input,section.id)).map(section=>{
      const warnings=[];
      const result={id:section.id,label:section.label,manual:section.manual===true,note:section.note??null,warnings,changes:[],changeCount:0,error:null};
      try{
        const next=applySection(section,state,input[section.id],{roles,warn:text=>warnings.push(text)});
        const changes=differences(section.read(state),section.read(next));
        result.changeCount=changes.length;result.changes=changes.slice(0,MAX_CHANGES);
      }catch(err){
        if(err?.status!==400)throw err;
        result.error=err.message;
      }
      return result;
    });
    const known=new Set(SECTIONS.map(section=>section.id));
    return {exportedAt:typeof file.exportedAt==="string"?file.exportedAt:null,source:typeof file.source==="string"?file.source.slice(0,200):null,
      token:digest(state),sections,unknown:Object.keys(input).filter(id=>!known.has(id)),
      missing:SECTIONS.filter(section=>!Object.hasOwn(input,section.id)).map(section=>section.label)};
  }
  async function importSettings({file,sections:selected,token},actor){
    const input=parse(file);
    if(!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||
      selected.some(id=>!SECTIONS.some(section=>section.id===id)||!Object.hasOwn(input,id)))throw fail("Keine gültigen Abschnitte ausgewählt");
    if(typeof token!=="string"||!token)throw fail("Zuerst die Datei prüfen");
    const roles=await loadRoles(),chosen=SECTIONS.filter(section=>selected.includes(section.id));
    const changed=await transaction(async client=>{
      // Feste Reihenfolge aller Sperren: kein Verklemmen, kein paralleles Speichern zwischen Vergleich und Übernahme.
      for(const module of MODULES)await lockConfigModule(client,module);
      await lockKeywords(client);
      const {state,revisions}=await load(client);
      if(digest(state)!==token)throw fail("Die KI-Einstellungen wurden seit der Prüfung geändert. Die Datei bitte neu prüfen.",409);
      let next=state;
      for(const section of chosen){
        try{next=applySection(section,next,input[section.id],{roles,warn(){}});}
        catch(err){throw err?.status===400?fail(`${section.label}: ${err.message}`):err;}
      }
      const modules=MODULES.filter(module=>!same(state.modules[module],next.modules[module]));
      for(const module of modules)await writeConfigModule(client,module,()=>next.modules[module],actor);
      if(!same(state.keywords,next.keywords))await writeKeywords(client,next.keywords);
      const templates=Object.keys(next.templates).sort().filter(id=>!same(state.templates[id],next.templates[id]));
      for(const id of templates){
        try{await saveScenarioTemplate(client,next.templates[id],revisions.get(id)??0,actor);}
        catch(err){throw err?.status?fail(`Szenariovorlage „${id}“: ${err.message}`,err.status):err;}
      }
      await client.query(`INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
        VALUES($1,'aiSettings.import','config','completed',$2,$3::jsonb)`,[String(actor),randomUUID(),
        JSON.stringify({sections:chosen.map(section=>section.id),modules,templates})]);
      return {modules,templates};
    });
    invalidateConfigModules(changed.modules);
    return {...changed,sections:chosen.map(section=>section.label)};
  }
  return Object.freeze({exportSettings,preview,importSettings});
}
