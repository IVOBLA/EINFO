// Reference-counted Socket.IO leases; each consumer owns its listeners, not the physical socket.
export function createLiveSocketPool(createSocket=async()=>{
  const {io}=await import("socket.io-client");
  return io({path:"/socket.io",transports:["websocket","polling"],withCredentials:true,autoConnect:false});
}){
  let current=null;
  function close(slot){
    if(!slot||slot.closed)return;
    slot.closed=true;
    if(current===slot)current=null;
    for(const release of [...slot.releases])release();
    slot.socket?.disconnect();
  }
  async function acquire(){
    if(!current){
      const slot={closed:false,releases:new Set(),socket:null};
      current=slot;
      slot.pending=Promise.resolve().then(createSocket).then(socket=>{
        slot.socket=socket;
        if(slot.closed){socket.disconnect();throw new Error("Socket lease cancelled");}
        return socket;
      }).catch(e=>{close(slot);throw e;});
    }
    const slot=current;
    const socket=await slot.pending;
    if(slot.closed)throw new Error("Socket lease cancelled");
    const handlers=[];
    let released=false;
    const release=()=>{
      if(released)return;
      released=true;
      for(const [event,fn] of handlers)socket.off(event,fn);
      slot.releases.delete(release);
      if(!slot.releases.size&&!slot.closed)close(slot);
    };
    slot.releases.add(release);
    return {
      on(event,fn){if(!released){handlers.push([event,fn]);socket.on(event,fn);}},
      connect(){
        if(released)return;
        if(socket.connected){for(const [event,fn] of handlers)if(event==="connect")fn();}
        else socket.connect();
      },
      disconnect:release,
    };
  }
  return {acquire,reset:()=>close(current)};
}
const pool=createLiveSocketPool();
export const acquireLiveSocket=pool.acquire;
export const resetLiveSockets=pool.reset;

// Coalesce bursts of generic Core invalidations without losing an event
// arriving while a prior HTTP snapshot is being loaded. Polling callers may
// use the same scheduler; the event is never treated as authoritative data.
export function createLiveRefresh(refresh,{delay=200,defer=()=>0}={}){
  let timer=null,running=false,pending=false,closed=false;
  function schedule(){
    if(closed||running||timer!==null||!pending)return;
    timer=setTimeout(async()=>{
      timer=null;
      if(closed)return;
      const wait=defer();
      if(wait>0){timer=setTimeout(()=>{timer=null;schedule();},wait);return;}
      pending=false;running=true;
      try{await refresh();}catch{}finally{running=false;schedule();}
    },delay);
  }
  return {
    request(){if(!closed){pending=true;schedule();}},
    close(){closed=true;pending=false;clearTimeout(timer);timer=null;},
  };
}
// relevant: Filter auf den Inhalt des Hinweises (z. B. board:false bei reinen Meldungs- und Aufgabenänderungen).
export const changesBoard=event=>event?.board!==false;
export function subscribeOperationalRefresh(request,{relevant=()=>true,acquire=acquireLiveSocket}={}){
  let closed=false,socket=null;
  acquire().then(lease=>{
    if(closed){lease.disconnect();return;}
    socket=lease;
    socket.on("operational:changed",event=>{if(relevant(event))request();});
    socket.on("connect",request);
    socket.connect();
  }).catch(()=>{});
  return ()=>{closed=true;socket?.disconnect();};
}
