// One Config-policy snapshot per HTTP operation/analysis cycle. No long-lived
// cached policy crosses requests or processes; a DB outage fails closed.
import {AsyncLocalStorage} from "node:async_hooks";
import {chatbotDatabaseRegistry} from "./database_registry.js";
import {validateChatbotBehavior} from "../../server/utils/chatbotBehaviorConfig.mjs";
const storage=new AsyncLocalStorage();
export async function readChatbotBehavior(read=()=>chatbotDatabaseRegistry.configPool.query("SELECT settings FROM public.chatbot_behavior_config")){
  try{
    const row=(await read()).rows[0];
    return validateChatbotBehavior(row?.settings);
  }catch(cause){throw Object.assign(Error("KI-Kontextparameter nicht verfügbar",{cause}),{status:503});}
}
export function currentChatbotBehavior(){
  const scope=storage.getStore();
  return scope&&!scope.closed?scope.settings:null;
}
export function openChatbotBehavior(settings,fn){
  const scope={settings:Object.freeze(validateChatbotBehavior(settings)),closed:false};
  const close=()=>{scope.closed=true;};
  try{return storage.run(scope,()=>fn(close));}catch(error){close();throw error;}
}
export async function runWithChatbotBehavior(fn,read){
  const settings=await readChatbotBehavior(read);
  return openChatbotBehavior(settings,async close=>{try{return await fn();}finally{close();}});
}
export function chatbotBehaviorMiddleware(req,res,next){
  // These endpoints perform AI work or construct its context. Pure status,
  // metrics, lifecycle observation and SSE must remain lightweight.
  const p=req.path;
  if(!(p==="/api/chat"||/^\/api\/sim\/(start|step)$/.test(p)||
    /^\/api\/llm\/test(?:-|$)/.test(p)||
    /^\/api\/situation\/(analysis$|question(?:\/|$))/.test(p)||
    /^\/api\/feedback(?:\/|$)/.test(p)||/^\/api\/disaster\/(init|update)$/.test(p)))return next();
  readChatbotBehavior().then(settings=>openChatbotBehavior(settings,close=>{
    res.once("finish",close);res.once("close",close);next();
  })).catch(()=>res.status(503).json({ok:false,error:"KI-Kontextparameter nicht verfügbar"}));
}
