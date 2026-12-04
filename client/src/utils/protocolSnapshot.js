import { attachOperationalScope } from "./operationalScope.js";
import { acquireLiveSocket } from "./liveSocket.js";
// Browser-tab-local protocol store, shared by every mounted overview and badge.
export const EMPTY_PROTOCOL = Object.freeze({items:Object.freeze([]),loaded:false,loading:true,error:false});
export function createProtocolLiveStore({
  fetchImpl = (...args) => fetch(...args),
  connect = acquireLiveSocket,
  doc = typeof document === "undefined" ? null : document,
  clock = globalThis,
} = {}) {
  let current = null;
  const alive = slot => current === slot && !slot.closed;
  const publish = (slot,patch) => {
    if(!alive(slot))return;
    slot.snapshot={...slot.snapshot,...patch};
    for(const entry of [...slot.listeners])entry.listener();
  };
  function close(slot) {
    if(!slot || slot.closed)return;
    slot.closed=true;
    if(slot.timer!=null)clock.clearInterval(slot.timer);
    if(slot.timeout!=null)clock.clearTimeout(slot.timeout);
    slot.controller?.abort();
    slot.socket?.disconnect();
    doc?.removeEventListener("visibilitychange",slot.visibility);
    if(current===slot)current=null;
    for(const entry of [...slot.listeners])entry.listener();
    slot.listeners.clear();
  }
  function refresh(slot, trailing=true) {
    if(!alive(slot))return;
    if(slot.pending) {
      if(trailing)slot.again=true;
      return slot.pending;
    }
    const controller=new AbortController();
    slot.controller=controller;
    slot.timeout=clock.setTimeout(()=>controller.abort(),20000);
    slot.pending=(async()=>{
      try {
        const headers=slot.etag&&slot.snapshot.loaded?{"If-None-Match":slot.etag}:{};
        const response=await fetchImpl("/api/protocol",{credentials:"include",cache:"no-store",headers,signal:controller.signal});
        if(!alive(slot))return;
        if(response.status===304&&slot.snapshot.loaded){
          if(slot.snapshot.error||slot.snapshot.loading)publish(slot,{error:false,loading:false});
          return;
        }
        if(!response.ok){
          if(response.status===401||response.status===403){
            slot.etag=null;
            publish(slot,{items:EMPTY_PROTOCOL.items,loaded:false,loading:false,error:true});
            return;
          }
          throw new Error("HTTP "+response.status);
        }
        const payload=attachOperationalScope(await response.json(),response.headers);
        if(!alive(slot))return;
        if(!payload?.ok||!Array.isArray(payload.items))throw new Error("Ungültige Antwort");
        slot.etag=response.headers.get("etag");
        publish(slot,{items:payload.items,loaded:true,loading:false,error:false});
      }catch{
        if(alive(slot))publish(slot,{error:true,loading:false});
      }
    })().finally(()=>{
      if(slot.timeout!=null)clock.clearTimeout(slot.timeout);
      slot.timeout=null;slot.pending=null;slot.controller=null;
      if(alive(slot)&&slot.again){slot.again=false;refresh(slot,false);}
    });
    return slot.pending;
  }
  function schedule(slot) {
    if(!alive(slot))return;
    const visible=!doc||doc.visibilityState==="visible";
    const overview=visible&&[...slot.listeners].some(e=>e.mode==="overview");
    const badge=[...slot.listeners].some(e=>e.mode==="badge");
    const period=overview?5000:badge?30000:0;
    if(slot.period===period)return;
    if(slot.timer!=null)clock.clearInterval(slot.timer);
    slot.period=period;
    slot.timer=period?clock.setInterval(()=>refresh(slot,false),period):null;
  }
  function start(slot) {
    slot.visibility=()=>{
      schedule(slot);
      if(!doc||doc.visibilityState==="visible")refresh(slot);
    };
    doc?.addEventListener("visibilitychange",slot.visibility);
    Promise.resolve().then(connect).then(socket=>{
      if(!alive(slot)){socket.disconnect();return;}
      slot.socket=socket;
      socket.on("protocol:changed",()=>refresh(slot));
      socket.on("connect",()=>refresh(slot));
      socket.connect();
    }).catch(()=>{/* polling remains available */});
    refresh(slot,false);
  }
  return {
    getSnapshot(scope){return scope&&current?.scope===scope?current.snapshot:EMPTY_PROTOCOL;},
    subscribe(scope,listener,mode="badge"){
      if(!scope)return ()=>{};
      if(current&&current.scope!==scope)close(current);
      const fresh=!current;
      const slot=current??(current={scope,snapshot:EMPTY_PROTOCOL,etag:null,listeners:new Set(),closed:false,period:0});
      const entry={listener,mode};
      slot.listeners.add(entry);
      schedule(slot);
      if(fresh)start(slot);
      return ()=>{
        slot.listeners.delete(entry);
        if(!alive(slot))return;
        if(!slot.listeners.size)close(slot);else schedule(slot);
      };
    },
    refresh(scope){if(scope&&current?.scope===scope)return refresh(current);},
    reset(){close(current);},
  };
}
export const protocolLiveStore = createProtocolLiveStore();
export const resetProtocolLiveStore = () => protocolLiveStore.reset();
