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

const active = (socket,idleMs) => {
  const s = socket.request?.session;
  return !!socket.connected && !!s && Number.isFinite(s.lastSeen ?? s.createdAt) &&
    Date.now() - (s.lastSeen ?? s.createdAt) < idleMs;
};
export async function emitAuthorized(sockets,event,data,{getUser,allowed,idleMs}) {
  const users = new Map();
  await Promise.all([...sockets].map(async socket => {
    if (!active(socket,idleMs)) return;
    try {
      const id = socket.request.session.userId;
      if (!users.has(id)) users.set(id, Promise.resolve().then(() => getUser(id)));
      const user = await users.get(id);
      if (user && await allowed(user) && active(socket,idleMs)) socket.emit(event,data);
    } catch { /* bei nicht prüfbarer Berechtigung kein Versand */ }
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
