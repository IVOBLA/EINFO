import { constants } from "node:fs";
import fs from "node:fs/promises";
import { recoveryBootstrapBinding } from "../db/recoveryBootstrapBinding.mjs";
import { installationEnvironment } from "../db/installBootstrap.mjs";
import { stageVerifiedSystemPackage } from "./systemPackagePreflight.mjs";

export async function readRecoveryBootstrap(file, owner=0) {
  if (!file) throw new Error("Ein passender entschlüsselter Recovery-Bootstrap ist erforderlich.");
  let handle;
  try {
    handle=await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat=await handle.stat();
    if (!stat.isFile() || stat.uid!==owner || (stat.mode&0o777)!==0o600 || stat.size<1 || stat.size>32768)
      throw new Error("Unsichere Bootstrap-Datei");
    const buffer=Buffer.alloc(32769);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0);
    if(bytesRead!==stat.size)throw new Error("Bootstrap-Datei wurde verändert");
    const bootstrap=JSON.parse(buffer.toString("utf8",0,bytesRead));
    const runtime=installationEnvironment(bootstrap,"runtime");
    const importer=installationEnvironment(bootstrap,"import");
    return {...runtime,...importer};
  } catch {
    throw new Error("Recovery-Bootstrap ungültig. Eine vollständige, root-geschützte JSON-Datei mit Modus 600 ist erforderlich.");
  } finally {
    await handle?.close();
  }
}

export async function stageDisasterRecovery({file,sha256,stagingRoot,bootstrapFile,bootstrapOwner}) {
  const bootstrap=await readRecoveryBootstrap(bootstrapFile,bootstrapOwner);
  const staged=await stageVerifiedSystemPackage({file,sha256,stagingRoot,installationId:bootstrap.EINFO_DB_INSTALLATION_ID.toLowerCase()});
  if (staged.manifest.type!=="full") {
    await staged.cleanup();
    throw new Error("Für die Notfallwiederherstellung ist ein Vollpaket einschließlich Geo erforderlich.");
  }
  if(Object.hasOwn(staged.manifest,"bootstrapBinding")&&staged.manifest.bootstrapBinding!==recoveryBootstrapBinding(bootstrap)){
    await staged.cleanup();
    throw Object.assign(new Error("Recovery-Bootstrap oder Config-Schlüssel stimmt nicht mit dem Vollpaket überein."),{status:400});
  }
  return {...staged,bootstrapEnvelope:staged.bootstrap,bootstrap};
}
