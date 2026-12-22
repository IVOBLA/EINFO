// Profiles are test candidates only; never write production task settings.
import {BenchmarkFailure} from "./failureCatalog.mjs";
import {optionsForThinking} from "../../server/utils/llmTaskConfig.mjs";
import {createHash} from "node:crypto";
function canonical(value){
  if(value===null||typeof value==="string"||typeof value==="boolean")return value;
  if(typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==="object"&&Object.getPrototypeOf(value)===Object.prototype)
    return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,canonical(value[key])]));
  throw TypeError("Ungültiger Modellparameter");
}
export function profileFingerprint(task,options,think){
  if(typeof task!=="string"||!task||!options||typeof options!=="object"||Array.isArray(options))
    throw TypeError("Ungültiges Parameterprofil");
  const payload=canonical({task,options,think});
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
const dimensions={
  temperature:{key:"temperature",min:0,max:2},
  contexts:{key:"num_ctx",min:128,max:1000000,integer:true},
  gpuLayers:{key:"num_gpu",min:-1,max:10000,integer:true},
  maxTokens:{key:"num_predict",min:1,max:1000000,integer:true},
  topP:{key:"top_p",min:0,max:1},
  topK:{key:"top_k",min:0,max:10000,integer:true},
  repeatPenalty:{key:"repeat_penalty",min:0,max:10}
};
export function candidateProfiles(task,baseline,choices={}){
  const base=structuredClone(baseline);
  const think=choices.baselineThink;
  if(think!==undefined&&typeof think!=="boolean")throw TypeError("Ungültiger Thinking-Modus");
  const baselineId=profileFingerprint(task,optionsForThinking(base,think),think);
  const variants=[],seen=new Set();
  const add=(label,options,mode)=>{
    options=optionsForThinking(options,mode);
    const id=profileFingerprint(task,options,mode);
    if(seen.has(id))return;
    seen.add(id);
    variants.push({id,label,task,baselineId,options:structuredClone(options),
      ...(think!==undefined?{baselineThink:think}:{}),...(mode!==undefined?{think:mode}:{})});
  };
  add("baseline",base,think);
  const defaults={temperature:task==="operations"||task==="start"?[0,0.02,0.1,0.2]:[0,0.1,0.2],contexts:[4096,8192,12288,16384]};
  for(const [name,rule] of Object.entries(dimensions)){
    const values=choices[name]??defaults[name]??[];
    if(!Array.isArray(values)||values.length>20)throw RangeError("Zu viele oder ungültige Parametervarianten: "+name);
    for(const value of values){
      if(name==="gpuLayers"&&value===null){
        const automatic={...base};
        delete automatic.num_gpu;
        add("num_gpu-auto",automatic,think);
        continue;
      }
      if(!Number.isFinite(value)||value<rule.min||value>rule.max||rule.integer&&!Number.isSafeInteger(value))throw RangeError("Ungültige Parametervariante: "+name);
      if(value!==base[rule.key])add(rule.key+"-"+value,{...base,[rule.key]:value},think);
    }
  }
  const thinking=choices.thinking??[];
  if(!Array.isArray(thinking)||thinking.length>2||thinking.some(value=>typeof value!=="boolean"))throw RangeError("Ungültige Thinking-Varianten");
  for(const value of thinking)if(value!==think)add("thinking-"+value,base,value);
  return variants;
}

// Only generative production prompt tasks currently consume these profiles.
// Scan has a different execution contract; don't pretend that
// options intended for /api/chat are applied to them.
const profileTasks=new Set(["start","operations","chat","analysis","summarization","situation-question","rag"]);
// Geo-Suche answers with the production chat configuration.
export const configTask=task=>task==="rag"?"chat":task;
const digest=/^[a-f0-9]{64}$/;
export function validatePlannedProfile(task,profile){
  if(!profileTasks.has(task)||!profile||profile.task!==task||
    typeof profile.label!=="string"||!profile.label.trim()||profile.label.length>120||
    typeof profile.baselineId!=="string"||!digest.test(profile.baselineId)||
    (profile.baselineThink!==undefined&&typeof profile.baselineThink!=="boolean")||
    (profile.think!==undefined&&typeof profile.think!=="boolean")||
    profile.id!==profileFingerprint(task,profile.options,profile.think))
    throw new BenchmarkFailure("PROFILE_INVALID","Ungültiges oder nicht unterstütztes Benchmark-Parameterprofil");
  return profile;
}
export function resolvePlannedProfile(task,baseline,profile){
  validatePlannedProfile(task,profile);
  if(profileFingerprint(task,optionsForThinking(baseline,profile.baselineThink),profile.baselineThink)!==profile.baselineId)
    throw new BenchmarkFailure("BASE_PROFILE_CHANGED","Produktives Basisprofil wurde seit der Planung geändert");
  // Only an explicitly supported one-factor change is allowed. Seed, stop
  // sequences, batch size and any future production parameters stay fixed.
  // Removing the production stop word is a consequence of the mode.
  // Compare against the exact options for the requested mode, so any
  // additional stop word edits still fail the one-factor check.
  const source=canonical(optionsForThinking(baseline,profile.think)),target=canonical(profile.options);
  const keys=new Set([...Object.keys(source),...Object.keys(target)]);
  const changed=[...keys].filter(k=>JSON.stringify(source[k])!==JSON.stringify(target[k]));
  const thinkChanged=profile.think!==profile.baselineThink;
  if(changed.length+Number(thinkChanged)>1)
    throw new BenchmarkFailure("PROFILE_INVALID","Parameterprofil verändert mehr als eine Dimension");
  for(const key of changed){
    const rule=Object.values(dimensions).find(value=>value.key===key);
    const value=target[key];
    if(key==="num_gpu"&&!Object.hasOwn(target,key)&&Number.isSafeInteger(source[key]))continue;
    if(!rule||!Number.isFinite(value)||value<rule.min||value>rule.max||
      rule.integer&&!Number.isSafeInteger(value))
      throw new BenchmarkFailure("PROFILE_INVALID","Unzulässige Änderung im Benchmark-Parameterprofil");
  }
  if(thinkChanged&&typeof profile.think!=="boolean")
    throw new BenchmarkFailure("PROFILE_INVALID","Ungültige Thinking-Variante");
  return {options:structuredClone(profile.options),think:profile.think,label:profile.label};
}

// Include the full effective production task configuration, not just model
// options. Changes to RAG, Geo, timeout or baseline selection invalidate a
// previously queued plan rather than silently changing the tested inputs.
export function taskConfigurationFingerprint(task,config,overrides=null){
  return profileFingerprint("task-config:"+task,{config,overrides});
}
