import {createHmac} from "node:crypto";

// The runtime receives these installer credentials, while the separate Geo
// importer stays root-only. The manifest contains only an authentication tag.
const rolePrefixes=["CORE","CONFIG","GEO","CHATBOT_CONFIG","CHATBOT_GEO","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"];
const randomSecret=/^[a-f0-9]{64}$/;

export function recoveryBootstrapBinding(env) {
  const key=env.EINFO_DB_CONFIG_SECRET_KEY;
  if(typeof key!=="string"||!randomSecret.test(key))return undefined;
  const credentials=rolePrefixes.map(role=>[env[`EINFO_DB_${role}_USER`],env[`EINFO_DB_${role}_PASSWORD`]]);
  if(credentials.some(([user,password])=>typeof user!=="string"||typeof password!=="string"||!randomSecret.test(password)))
    return undefined;
  return createHmac("sha256",Buffer.from(key,"hex"))
    .update(JSON.stringify(["EINFO-Recovery-Bootstrap-v1",env.EINFO_DB_INSTALLATION_ID.toLowerCase(),credentials]))
    .digest("hex");
}
