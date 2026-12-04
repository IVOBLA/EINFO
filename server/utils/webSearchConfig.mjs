import {readFileSync} from "node:fs";
export const WEB_SEARCH_DEFAULTS=JSON.parse(readFileSync(new URL("../db/seeds/web-search.json",import.meta.url),"utf8"));
const bad=()=>Object.assign(Error("Ungültige Websuch-Konfiguration"),{status:400});
const object=x=>x&&typeof x==="object"&&!Array.isArray(x);
const text=(x,max=200)=>typeof x==="string"&&x.length<=max&&!/[\r\n\0]/.test(x);
const list=(x,max=500)=>Array.isArray(x)&&x.length<=max&&x.every(v=>text(v,100)&&v.trim());
const integer=(x,min,max)=>Number.isInteger(x)&&x>=min&&x<=max;
function httpUrl(value){
  if(!text(value,1000))return false;
  try{const u=new URL(value);return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password&&!u.hash;}
  catch{return false;}
}
function keysMatch(value,fields){
  return object(value)&&Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k));
}
export function cleanWebSearchConfig(value){
  const defaults=WEB_SEARCH_DEFAULTS;
  if(!keysMatch(value,Object.keys(defaults))||
    typeof value.enabled!=="boolean"||!["ollama","searxng"].includes(value.provider)||
    !["llm","always","sources_only"].includes(value.decision)||!httpUrl(value.searxngUrl)||!text(value.searchRegion,100)||
    !integer(value.maxResults,1,20)||!integer(value.maxFetchChars,100,20000)||!integer(value.maxContextChars,100,20000)||
    !integer(value.timeoutMs,100,60000)||!list(value.zeitgebundenKeywords)||!list(value.allowedQueryTerms)||!list(value.allowedPlaces)||
    !keysMatch(value.geocoding,Object.keys(defaults.geocoding))||typeof value.geocoding.nominatimEnabled!=="boolean"||
    !httpUrl(value.geocoding.nominatimUrl)||!text(value.geocoding.countryCodes,100)||!text(value.geocoding.userAgent,200)||
    !Array.isArray(value.sources)||value.sources.length>50)throw bad();
  const ids=new Set();
  for(const source of value.sources){
    if(!object(source)||!["site","fetch"].includes(source.type))throw bad();
    const destination=source.type==="site"?"domain":"url";
    const fields=["id","name","enabled","priority","type",destination,"keywords","zeitgebunden"];
    if(!keysMatch(source,fields)||!text(source.id,80)||!source.id||ids.has(source.id)||!text(source.name)||
      typeof source.enabled!=="boolean"||!integer(source.priority,0,1000)||!list(source.keywords,100)||typeof source.zeitgebunden!=="boolean"||
      (source.type==="site"?!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(source.domain||""):!httpUrl(source.url)))throw bad();
    ids.add(source.id);
  }
  // Strict allowlist on keys excludes API tokens and arbitrary properties.
  return structuredClone(value);
}
