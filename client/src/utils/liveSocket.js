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
