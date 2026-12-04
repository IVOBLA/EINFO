// Request/job-local data only: never carry SQL results to another request.
// An active scope is closed on response or job completion, including timers
// spawned by handlers. Concurrent loaders share a promise; values are isolated.
import {AsyncLocalStorage} from "node:async_hooks";
const storage=new AsyncLocalStorage();
const active=new Set();
export function openRequestDataCache(fn){
  const scope={entries:new Map(),closed:false};
  active.add(scope);
  const close=()=>{scope.closed=true;scope.entries.clear();active.delete(scope);};
  try{return storage.run(scope,()=>fn(close));}
  catch(e){close();throw e;}
}
export async function runRequestDataCache(fn){
  return openRequestDataCache(async close=>{try{return await fn();}finally{close();}});
}
export async function cachedRequestDataMany(keys,load){
  const unique=[...new Set(keys)],scope=storage.getStore();
  if(!unique.length)return {};
  if(!scope||scope.closed)return load(unique);
  const missing=unique.filter(key=>!scope.entries.has(key));
  if(missing.length){
    const pending=Promise.resolve().then(()=>load(missing));
    for(const key of missing)scope.entries.set(key,pending.then(values=>values[key]));
  }
  return Object.fromEntries(await Promise.all(unique.map(async key=>{
    const pending=scope.entries.get(key);
    try{
      const value=await pending;
      // A commit or restore may have invalidated this key while the query was
      // being awaited. Do not return the superseded in-flight value.
      if(!scope.closed&&scope.entries.get(key)!==pending){
        const fresh=await cachedRequestDataMany([key],load);
        return [key,fresh[key]];
      }
      return [key,structuredClone(value)];
    }
    catch(error){if(scope.entries.get(key)===pending)scope.entries.delete(key);throw error;}
  })));
}
export async function cachedRequestData(key,load){
  const values=await cachedRequestDataMany([key],async()=>({[key]:await load()}));
  return values[key];
}
// Invalidate every active request in this process after committed writes.
// Other processes never retain results past their own request/job boundary.
export function invalidateRequestData(...keys){
  for(const scope of active){
    if(!keys.length)scope.entries.clear();
    else for(const key of keys)scope.entries.delete(key);
  }
}
