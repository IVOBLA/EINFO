// Offline operator preflight. No network or database credentials are used.
import path from "node:path";
import {stageVerifiedSystemPackage} from "../services/systemPackagePreflight.mjs";
const [file,sha256,installationId,stagingRoot,...rest]=process.argv.slice(2);
if(!file||!sha256||!installationId||!stagingRoot||rest.length){
  console.error("Aufruf: node server/scripts/checkSystemPackage.mjs <package.tar> <vertrauenswürdige SHA-256> <Installations-ID> <privates Staging-Verzeichnis>");
  process.exitCode=2;
}else{
  let staged;
  try{
    staged=await stageVerifiedSystemPackage({file:path.resolve(file),sha256,installationId,stagingRoot:path.resolve(stagingRoot)});
    console.log(JSON.stringify({ok:true,type:staged.manifest.type,roles:Object.keys(staged.databases),installationId,restorePerformed:false}));
  }catch(error){console.error("Paketprüfung fehlgeschlagen:",error.message);process.exitCode=1;}
  finally{await staged?.cleanup();}
}
