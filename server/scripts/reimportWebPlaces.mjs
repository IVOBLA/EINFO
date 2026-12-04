import {reimportWebPlaces} from "../services/webPlacesReimport.mjs";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {fileURLToPath} from "node:url";
const run=promisify(execFile);
// Offline operator has no running parent's backup-status token. Verify the
// local managed service state and root-bound SQL identity on every boundary.
const readStatus=async()=>{
  try{
    if(process.getuid?.()!==0||process.env.EINFO_MAINTENANCE_CONFIRMED!=="yes")return {active:null};
    for(const name of ["kanban-server.service","kanban-wms.service"]){
      const {stdout}=await run("systemctl",["show","-p","ActiveState","--value",name],{timeout:5000});
      if(stdout.trim()!=="inactive")return {active:null};
    }
    await run("bash",[fileURLToPath(new URL("../../script/checkDeployStab.sh",import.meta.url))],{timeout:15000});
    return {active:false};
  }catch{return {active:null};}
};
const [file,sha256,dataDir,confirm,trusted]=process.argv.slice(2);
try{
  const result=await reimportWebPlaces({file,sha256,dataDir,confirmed:confirm==="--confirm-maintenance",trusted:trusted==="--trusted-own-dump",readStatus});
  console.log(JSON.stringify(result));
}catch(e){console.error("Web-Orte-Reimport nicht abgeschlossen:",e.status?e.message:"Datenbank- oder Werkzeugfehler");process.exitCode=1;}
