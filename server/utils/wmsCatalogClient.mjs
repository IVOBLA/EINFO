// WMS has only a scoped service token, not a database connection. The main
// process owns the catalog read and its maintenance gate.
import {createHmac,timingSafeEqual} from "node:crypto";
export function deriveWmsToken(password){
  return typeof password==="string"&&password.length>0
    ?createHmac("sha256",password).update("EINFO/wms-unit-catalog/v1").digest("hex"):null;
}
export function wmsToken(env=process.env){
  return env.EINFO_WMS_CATALOG_TOKEN||deriveWmsToken(env.EINFO_DB_CONFIG_PASSWORD);
}
export function authorizedWmsRequest(req,expected){
  const token=req?.headers?.["x-einfo-wms-token"];
  if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req?.socket?.remoteAddress)||
    typeof token!=="string"||!expected)return false;
  const a=Buffer.from(token),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export async function readWmsUnitTemplates({env=process.env,fetchImpl=fetch}={}){
  const token=wmsToken(env);
  const port=Number(env.PORT||4040);
  if(!token||!Number.isSafeInteger(port)||port<1||port>65535)throw Error("WMS-Katalogzugang fehlt");
  const response=await fetchImpl("http://127.0.0.1:"+port+"/api/internal/wms-unit-templates",{
    headers:{"x-einfo-wms-token":token},redirect:"error",signal:AbortSignal.timeout(5000)
  });
  if(!response.ok)throw Error("WMS-Katalog nicht verfügbar");
  const rows=await response.json();
  if(!Array.isArray(rows))throw Error("WMS-Katalog ungültig");
  return rows;
}
