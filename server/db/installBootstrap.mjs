// Format only explicitly permitted installer-generated values. Never include
// Geo importer credentials in the systemd environment of the application.
import { deriveWmsToken } from "../utils/wmsCatalogClient.mjs";
import { validateProvisionedBootstrap } from "./provision.mjs";
const base=["INSTALLATION_ID","HOST","PORT","SSL_MODE"];
const runtime=["CORE","CONFIG","GEO","CHATBOT_CONFIG","CHATBOT_GEO","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"];
export function installationEnvironment(env, kind,{allowMissingSecretKey=false}={}) {
  validateProvisionedBootstrap(env,{allowMissingSecretKey});
  if (env.EINFO_DB_HOST!=="127.0.0.1" || env.EINFO_DB_PORT!=="5432" || env.EINFO_DB_SSL_MODE!=="disabled")
    throw new Error("Fullinstall unterstützt ausschließlich den lokalen PostgreSQL-Cluster");
  if(kind==="wms")return {EINFO_WMS_CATALOG_TOKEN:deriveWmsToken(env.EINFO_DB_CONFIG_PASSWORD)};
  if (!["runtime","import"].includes(kind)) throw new Error("Unbekannter Installationsbereich");
  const roles=kind==="runtime" ? runtime : ["IMPORT"];
  const suffixes=[...base,...(kind==="runtime"&&env.EINFO_DB_CONFIG_SECRET_KEY!==undefined?["CONFIG_SECRET_KEY"]:[]),...roles.flatMap(role=>[`${role}_USER`,`${role}_PASSWORD`])];
  return Object.fromEntries(suffixes.map(suffix=>{
    const key="EINFO_DB_"+suffix;
    const value=env[key];
    if (typeof value!=="string" || !/^[a-zA-Z0-9_.-]+$/.test(value))
      throw new Error("Installations-Bootstrap enthält ungültige Werte");
    return [key,value];
  }));
}
export function renderInstallationEnvironment(env,kind) {
  return Object.entries(installationEnvironment(env,kind)).map(([key,value])=>`${key}=${value}\n`).join("");
}
