import { timingSafeEqual } from "node:crypto";

export function socketOriginAllowed(headers, allowedOrigins = new Set()) {
  const origin = headers?.origin;
  if (origin === undefined) return true; // nicht-browserbasierte Clients benötigen weiterhin eine Sitzung
  if (typeof origin !== "string" || origin === "null") return false;
  try {
    const url = new URL(origin);
    if (!["http:","https:"].includes(url.protocol) || url.origin !== origin) return false;
    return allowedOrigins.has(origin) || url.host.toLowerCase() === String(headers.host || "").toLowerCase();
  } catch { return false; }
}

export function emitAuthorized(sockets,event,data,authorization) {
  return emitAuthorizedEvents(sockets,[[event,data]],authorization);
}

export async function emitAuthorizedEvents(sockets,events,{getSession,allowed}) {
  const sessions=new Map();
  await Promise.all([...sockets].map(async socket=>{
    const token=socket.request?.sessionId;
    if(!socket.connected||!token)return;
    try{
      if(!sessions.has(token))sessions.set(token,Promise.resolve().then(()=>getSession(token)));
      const hit=await sessions.get(token);
      if(hit?.user&&await allowed(hit.user)&&socket.connected&&socket.request.sessionId===token){
        for(const [event,data] of events)socket.emit(event,data);
      }
    }catch{/* fail closed if session or permissions are unavailable */}
  }));
}

export function isInternalMapRequest(req,expected) {
  const remote = req?.socket?.remoteAddress;
  if (!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(remote)) return false;
  const token = req?.headers?.["x-einfo-map-token"];
  if (typeof token !== "string" || !expected) return false;
  const a=Buffer.from(token), b=Buffer.from(expected);
  return a.length===b.length && timingSafeEqual(a,b);
}
export function mapScheduleFetch(fetchImpl,baseUrl,token) {
  const own = new URL(baseUrl).origin;
  return (url,options={}) => {
    const parsed=new URL(url);
    if(parsed.origin===own && parsed.pathname==="/api/internal/feldkirchen-map" &&
      ["GET","DELETE","HEAD"].includes(String(options.method||"GET").toUpperCase())) {
      const headers = new Headers(options.headers);
      headers.set("x-einfo-map-token",token);
      return fetchImpl(url,{...options,headers,redirect:"error"});
    }
    return fetchImpl(url,options);
  };
}
