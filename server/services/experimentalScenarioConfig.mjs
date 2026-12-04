const bad=message=>Object.assign(Error(message),{status:400});
const object=value=>!!value&&typeof value==="object"&&!Array.isArray(value);
const text=(value,max=40000)=>typeof value==="string"&&value.length<=max&&!value.includes("\0");
const integer=(value,max=10000)=>Number.isInteger(value)&&value>=0&&value<=max;
const strings=value=>Array.isArray(value)&&value.length<=250&&value.every(v=>text(v,200));
function regex(value){
  if(!object(value)||!text(value.pattern,300)||!value.pattern||!["","i","m","im","mi","u","iu","ui"].includes(value.flags??""))throw bad("Ungültiger Regex");
  try{new RegExp(value.pattern,value.flags);}catch{throw bad("Ungültiger Regex");}
}
export const validPackKey=key=>typeof key==="string"&&/^szenariopakete\/[A-Za-z0-9_-]{1,100}\.json$/.test(key);
export function validateExperimentalConfig(value){
  const n=value?.nlu,h=n?.heuristic,llm=n?.llm,o=value?.ops;
  if(!object(value)||typeof value.enabled!=="boolean"||!object(n)||!object(h)||!object(llm)||!object(llm.options)||
     !text(llm.system_prompt)||!llm.system_prompt.trim()||!["start","operations","chat","analysis","situation-question","summarization","default"].includes(llm.options.taskType)||
     typeof llm.options.stream!=="boolean"||typeof llm.options.requireJson!=="boolean"||
     !integer(llm.options.maxTokens,1000000)||llm.options.maxTokens===0||typeof llm.options.temperature!=="number"||
     llm.options.temperature<0||llm.options.temperature>2||!strings(h.yes_words)||!strings(h.no_words)||
     !object(h.keywords)||!["weather","logistics","command"].every(k=>strings(h.keywords[k]))||
     !object(h.resource)||!text(h.resource.default_label,200)||!object(h.regex)||!object(o)||!object(o.budgets))
    throw bad("Ungültige ScenarioPack-Einstellungen");
  regex(h.resource.regex);
  for(const k of ["number","minutes","pegel_condition","pegel_extract","action_after_then","action_after_minutes"])regex(h.regex[k]);
  for(const k of ["protokollCreateMax","tasksCreateMax","incidentsCreateMax","updatesMax"])if(!integer(o.budgets[k],1000))throw bad("Ungültiges Simulationsbudget");
  for(const k of ["dedupeWindow","fallbackCooldownTicks","fallbackTaskCooldownTicks"])if(!integer(o[k]))throw bad("Ungültiges Simulationsintervall");
  const parsers=value.npc_triggers?.parsers;
  if(!Array.isArray(parsers)||parsers.length>100)throw bad("Ungültige NPC-Regeln");
  const ids=new Set();
  for(const p of parsers){
    if(!object(p)||!text(p.id,100)||!p.id||ids.has(p.id)||!text(p.field,100)||!p.field||
      !["gte","lte","gt","lt","eq"].includes(p.operator)||(p.value_index!==undefined&&!integer(p.value_index,32)))throw bad("Ungültiger NPC-Parser");
    ids.add(p.id);regex(p.regex);
  }
  return value;
}
export function validateScenarioPacks(value,current={}){
  if(!object(value)||!Object.keys(value).length||Object.keys(value).length>50)throw bad("Ungültige ScenarioPacks");
  // Existing logical keys may be referenced by scenario templates. Keep them stable.
  for(const key of Object.keys(current))if(!Object.hasOwn(value,key))throw bad("Vorhandener Pack-Schlüssel darf nicht entfernt werden: "+key);
  for(const [key,p] of Object.entries(value)){
    if(!validPackKey(key)||!object(p)||!["metadaten","zeit","standard","akteure","welt","ressourcen","umwelt","verlauf","regeln","startzustand"].every(k=>object(p[k]))||
       !Array.isArray(p.npc_agenten)||!Array.isArray(p.fragen_init)||!text(p.metadaten.id,100)||!p.metadaten.id||
       !text(p.metadaten.titel,200)||!p.metadaten.titel||!integer(p.zeit.schritt_minuten,1440)||p.zeit.schritt_minuten===0||
       !integer(p.zeit.takte,100000)||p.zeit.takte===0||typeof p.zeit.dauer_stunden!=="number"||p.zeit.dauer_stunden<=0||p.zeit.dauer_stunden>10000)
      throw bad("Ungültiges Szenariopack: "+key);
  }
  return value;
}
