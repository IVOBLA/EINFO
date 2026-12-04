// Ciphertext is independently authenticated and bound to the installation and
// module/field. Key material is installer-only, never from a database password.
import {createCipheriv,createDecipheriv,randomBytes} from "node:crypto";

function key(env){
  const raw=env.EINFO_DB_CONFIG_SECRET_KEY;
  if(typeof raw!=="string"||!/^[0-9a-f]{64}$/.test(raw)||
    !/^[0-9a-f-]{36}$/i.test(env.EINFO_DB_INSTALLATION_ID||""))throw Error("Config-Schlüssel nicht verfügbar");
  return Buffer.from(raw,"hex");
}
const aad=(env,module,name)=>Buffer.from(JSON.stringify([env.EINFO_DB_INSTALLATION_ID.toLowerCase(),module,name,1]));
export function encryptConfigSecret(value,module,name,env=process.env){
  if(typeof value!=="string"||Buffer.byteLength(value)>16384)throw Error("Ungültiges Secret");
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(env),iv);
  cipher.setAAD(aad(env,module,name));
  const encrypted=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);
  return {keyVersion:1,ciphertext:Buffer.concat([iv,cipher.getAuthTag(),encrypted])};
}
export function decryptConfigSecret(row,module,name,env=process.env){
  const {key_version:keyVersion,ciphertext}=row;
  if(keyVersion!==1||!Buffer.isBuffer(ciphertext)||ciphertext.length<28||ciphertext.length>16412)
    throw Error("Config-Secret nicht lesbar");
  const decipher=createDecipheriv("aes-256-gcm",key(env),ciphertext.subarray(0,12));
  decipher.setAAD(aad(env,module,name));
  decipher.setAuthTag(ciphertext.subarray(12,28));
  return Buffer.concat([decipher.update(ciphertext.subarray(28)),decipher.final()]).toString("utf8");
}
