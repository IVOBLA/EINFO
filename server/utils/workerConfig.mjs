import {timingSafeEqual} from "node:crypto";
const invalid=()=>Object.assign(Error("Ungültige Worker-Konfiguration"),{status:400});
export function cleanWorkerConfig(config){
  if(!config||typeof config!=="object"||Array.isArray(config)||
    typeof config.enabled!=="boolean"||!Number.isSafeInteger(config.intervalMs)||
    config.intervalMs<5000||config.intervalMs>2147483647)throw invalid();
  return {enabled:config.enabled,intervalMs:config.intervalMs};
}
export function isWorkerConfigRequest(req,token){
  const address=req.socket?.remoteAddress,provided=req.get("x-einfo-service-token");
  if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(address)||typeof token!=="string"||!token||
    typeof provided!=="string"||Buffer.byteLength(provided)!==Buffer.byteLength(token))return false;
  return timingSafeEqual(Buffer.from(provided),Buffer.from(token));
}
export async function fetchWorkerConfig({port=process.env.PORT||4040,token=process.env.EINFO_INTERNAL_SERVICE_TOKEN,fetchImpl=globalThis.fetch}={}){
  if(!token)throw Error("Interne Worker-Autorisierung fehlt");
  const p=Number(port);
  if(!Number.isInteger(p)||p<1||p>65535)throw Error("Ungültiger lokaler Server-Port");
  const response=await fetchImpl("http://127.0.0.1:"+p+"/api/internal/worker-config",{
    headers:{"x-einfo-service-token":token},signal:AbortSignal.timeout(5000),redirect:"error",
  });
  if(!response.ok)throw Error("Worker-Konfiguration nicht verfügbar");
  return cleanWorkerConfig((await response.json()).config);
}
