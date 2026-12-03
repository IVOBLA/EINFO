import {reimportWebPlaces} from "../services/webPlacesReimport.mjs";
const [file,sha256,dataDir,confirm,trusted]=process.argv.slice(2);
try{
  const result=await reimportWebPlaces({file,sha256,dataDir,confirmed:confirm==="--confirm-maintenance",trusted:trusted==="--trusted-own-dump"});
  console.log(JSON.stringify(result));
}catch(e){console.error("Web-Orte-Reimport nicht abgeschlossen:",e.status?e.message:"Datenbank- oder Werkzeugfehler");process.exitCode=1;}
