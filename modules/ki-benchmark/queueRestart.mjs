// Last step when a benchmark start stays blocked: ESAS ends itself, systemd
// starts it again (Restart=on-failure) and the planned runs continue. The note
// left for the next process is used once, expires and holds no session token.
import {execFile} from "node:child_process";
import {readFile,rm} from "node:fs/promises";
import {writeFileAtomic} from "../../server/utils/atomicFile.mjs";

export const RESTART_EXIT_CODE=75; // EX_TEMPFAIL, any non-zero code restarts the unit
const VERSION=1,VALID_MS=15*60000,MAX_RUNS=50;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_RUNS;
const show=(unit,run=execFile)=>new Promise(resolve=>run("systemctl",["show",unit,"--property=MainPID","--property=Restart"],{timeout:5000,windowsHide:true},
  (error,stdout)=>resolve(error?"":String(stdout))));

export function readNote(text,now=Date.now()){
  let note;
  try{note=JSON.parse(text);}catch{return null;}
  const {version,expiresAt,actor,runIds,total,completed,failed,continueOnFailure,confirmed,single,restartedRun,snapshot}=note??{};
  const flags=[continueOnFailure,confirmed,single];
  if(version!==VERSION||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+VALID_MS||!/^[1-9][0-9]*$/.test(actor??"")||
    !Array.isArray(runIds)||!runIds.length||runIds.length>MAX_RUNS||new Set(runIds).size!==runIds.length||runIds.some(id=>typeof id!=="string"||!uuid.test(id))||
    ![total,completed,failed].every(count)||total!==completed+failed+runIds.length||restartedRun!==runIds[0]||flags.some(flag=>typeof flag!=="boolean"))return null;
  return {actor,runIds,total,completed,failed,continueOnFailure,confirmed,single,restartedRun,
    snapshot:{fetcher:snapshot?.fetcher===true,chatbot:snapshot?.chatbot===true,worker:snapshot?.worker===true}};
}
export function createQueueRestart({file,unit="kanban-server",pid=process.pid,exit=code=>process.exit(code),status=show}){
  return Object.freeze({
    // Only the process systemd started and will start again may end itself.
    async available(){
      const values=Object.fromEntries((await status(unit)).split("\n").map(line=>line.trim().split("=")));
      return values.MainPID===String(pid)&&["on-failure","always"].includes(values.Restart);
    },
    async request(note){
      await writeFileAtomic(file,JSON.stringify({version:VERSION,expiresAt:Date.now()+VALID_MS,...note}),"utf8",{mode:0o600});
      exit(RESTART_EXIT_CODE);
    },
    // Removed before use, so a note can never cause a second attempt.
    async take(){
      let text;
      try{text=await readFile(file,"utf8");}catch{return null;}
      await rm(file,{force:true});
      return readNote(text);
    }
  });
}
