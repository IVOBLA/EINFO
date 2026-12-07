import {REMOTE_BACKUP_NAME,remoteBackupSuffixes} from "../services/remoteBackupNames.mjs";
import {backupSshOptions} from "../services/backupCredentials.mjs";
// No HTTP/event-loop hashing or encryption. The parent supplies a verified,
// local job identity and an allowlisted SSH destination over IPC.
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import {checkBackupPressure,isOperationalBackupTarget,mailBackupEpoch} from "../services/backupPressure.mjs";
import {JOURNAL_FILES} from "../services/databaseBackupJobs.mjs";
import {readBackupStabStatus as readStabStatus} from "../services/backupPressure.mjs";
const exec=promisify(execFile);
const controller=new AbortController();
process.umask(0o077);
const cleanEnv=Object.fromEntries(["PATH","HOME","GNUPGHOME","LANG","LC_ALL","SystemRoot","WINDIR"].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
async function hash(file){const h=createHash("sha256");for await(const chunk of createReadStream(file)){if(controller.signal.aborted)throw Error("deferred");h.update(chunk);}return h.digest("hex");}
async function transfer({directory,dataDir,job,config,sourceFile,recipient,managedGpg,knownHosts,kind,keep}){
  // Operative Core-Sicherung: Übertragung läuft auch im Stabsbetrieb (bandbreitenbegrenzt, niedrige Priorität).
  const operational=isOperationalBackupTarget(job?.target);
  const fullMail=job?.target==="core"&&job.manifest.mailAttachments==="included";
  const epoch=fullMail?mailBackupEpoch(await readStabStatus(dataDir)):null;
  const guard=async()=>{
    if(!process.connected||!operational&&(await readStabStatus(dataDir)).active!==false||
      fullMail&&(epoch===null||mailBackupEpoch(await readStabStatus(dataDir))!==epoch))controller.abort();
    if(controller.signal.aborted)throw Error("deferred");
    if(!operational)try{await checkBackupPressure(dataDir);}catch{controller.abort();throw Error("deferred");}
    const st=await fs.statfs(directory);
    if([0x01021994,0x858458f6].includes(Number(st.type)>>>0)||Number(st.bavail)*Number(st.bsize)<512*1024**2)throw Error("space");
  };
  const monitor=setInterval(()=>void guard().catch(()=>controller.abort()),1000);
  const run=(tool,args)=>exec(tool,args,{env:cleanEnv,timeout:3600000,maxBuffer:16384,signal:controller.signal,windowsHide:true});
  const gpgOptions=managedGpg?["--no-options","--homedir",managedGpg]:[];
  const encrypt=Boolean(recipient);
  const source=sourceFile,encrypted=path.join(directory,"artifact.gpg");
  const part=encrypted+".part",meta=path.join(directory,encrypt?"external-manifest.json":"external-manifest.plain.json");
  // Journal-Beilagen (ETB/Geschäftsbuch CSV+Excel) einer operativen Sicherung
  // werden mit übertragen (Vorgabe 06.12.2026): ein tar je Auftrag.
  const journalItems=operational&&job.journals?.status==="completed"?job.journals.files:null;
  const journalsDir=path.join(directory,"journals"),journalsTar=path.join(directory,"journals.tar");
  const journalsEncrypted=path.join(directory,"journals.tar.gpg"),journalsPart=journalsEncrypted+".part";
  try{
    await guard();
    const sourceDigest=await hash(source);
    if(job.manifest.sha256&&sourceDigest!==job.manifest.sha256)throw Error("checksum");
    if(journalItems){
      // Nur die festen Dateinamen, jede Datei gegen die im Auftrag gespeicherte Prüfsumme.
      if(journalItems.length!==JOURNAL_FILES.length||journalItems.some((f,i)=>f.name!==JOURNAL_FILES[i]))throw Error("journal list");
      for(const item of journalItems){
        const file=path.join(journalsDir,item.name),st=await fs.lstat(file);
        if(!st.isFile()||st.isSymbolicLink()||st.size!==item.bytes||await hash(file)!==item.sha256)throw Error("journal checksum");
      }
    }
    let external;
    if(encrypt){
      try{
        external=JSON.parse(await fs.readFile(meta,"utf8"));
        if(external.recipient!==recipient)throw Object.assign(Error("changed recipient"),{rebuild:true});
        if(external.sourceSha256!==sourceDigest||external.sha256!==await hash(encrypted))throw Error("encrypted checksum");
        // Ältere Manifeste ohne Journale werden für Aufträge mit Journalen neu erzeugt.
        if(journalItems&&(!external.journals||external.journals.sha256!==await hash(journalsEncrypted).catch(()=>null)))throw Object.assign(Error("journals"),{rebuild:true});
      }catch(error){
        if(error.code!=="ENOENT"&&!error.rebuild)throw error;
        await fs.rm(meta,{force:true});
        await fs.rm(part,{force:true});
        await run("gpg",[...gpgOptions,"--batch","--yes","--trust-model","always","--recipient",recipient,"--output",part,"--encrypt",source]);
        await fs.chmod(part,0o600);
        await fs.rename(part,encrypted);
        external={...job.manifest,recipient,encrypted:true,sha256:await hash(encrypted),sourceSha256:sourceDigest,
          bytes:(await fs.stat(encrypted)).size};
        if(journalItems){
          await fs.rm(journalsTar,{force:true});await fs.rm(journalsPart,{force:true});
          await run("tar",["--create","--file",journalsTar,"--directory",journalsDir,"--",...JOURNAL_FILES]);
          await run("gpg",[...gpgOptions,"--batch","--yes","--trust-model","always","--recipient",recipient,"--output",journalsPart,"--encrypt",journalsTar]);
          await fs.rm(journalsTar,{force:true});
          await fs.chmod(journalsPart,0o600);
          await fs.rename(journalsPart,journalsEncrypted);
          external.journals={files:journalItems,sha256:await hash(journalsEncrypted),bytes:(await fs.stat(journalsEncrypted)).size};
        }
        await fs.writeFile(meta,JSON.stringify(external,null,2),{mode:0o600,flag:"wx"});
      }
    }else{
      external={...job.manifest,encrypted:false,sha256:sourceDigest,sourceSha256:sourceDigest,
        bytes:(await fs.stat(source)).size};
      if(journalItems){
        await fs.rm(journalsTar,{force:true});
        await run("tar",["--create","--file",journalsTar,"--directory",journalsDir,"--",...JOURNAL_FILES]);
        await fs.chmod(journalsTar,0o600);
        external.journals={files:journalItems,sha256:await hash(journalsTar),bytes:(await fs.stat(journalsTar)).size};
      }
      await fs.rm(meta,{force:true});
      await fs.writeFile(meta,JSON.stringify(external,null,2),{mode:0o600,flag:"wx"});
    }
    await guard();
    const e=config,host=e.user+"@"+e.host,dir=e.remoteDir.replace(/\/$/,"");
    const flags=[...backupSshOptions(e.keyFile,knownHosts),"-o","ServerAliveInterval=15","-o","ServerAliveCountMax=2"];
    const prefix="einfo-"+kind+"-"+job.target+"-";
    const suffixes=remoteBackupSuffixes(job.target,encrypt);
    const name=prefix+job.id;
    const remote=command=>run("ssh",[...flags,"-p",String(e.port),"--",host,command]);
    const copy=(file,suffix)=>run("scp",[...flags,"-B","-q","-l","8192","-P",String(e.port),"--",file,host+":"+dir+"/"+name+suffix]);
    await remote("mkdir -p -- "+dir);
    const manifestHash=await hash(meta);
    const withJournals=!!external.journals;
    // Validate data, journals and manifest before publishing any. Manifest acts as the completion marker.
    const published=[name+suffixes.artifact,...(withJournals?[name+suffixes.journals]:[]),name+suffixes.manifest];
    const expected=[external.sha256,...(withJournals?[external.journals.sha256]:[]),manifestHash];
    const existing=await remote("cd "+dir+" && sha256sum -- "+published.join(" ")).catch(()=>null);
    const existingHashes=existing?.stdout.trim().split("\n").map(line=>line.split(/\s+/)[0]);
    const receipt={bytes:external.bytes,journalBytes:external.journals?.bytes??0,checksumsVerified:true};
    if(existingHashes&&expected.every((h,i)=>existingHashes[i]===h))return {ok:true,at:new Date().toISOString(),reused:true,...receipt};
    try{
      await copy(encrypt?encrypted:source,suffixes.artifact+".part");await guard();
      if(withJournals){await copy(encrypt?journalsEncrypted:journalsTar,suffixes.journals+".part");await guard();}
      await copy(meta,suffixes.manifest+".part");
      const result=await remote("cd "+dir+" && sha256sum -- "+published.map(f=>f+".part").join(" "));
      const lines=result.stdout.trim().split("\n").map(line=>line.split(/\s+/)[0]);
      if(!expected.every((h,i)=>lines[i]===h))throw Error("remote checksum");
      await guard();
      await remote("cd "+dir+" && chmod 600 -- "+published.map(f=>f+".part").join(" ")+" && "+published.map(f=>"mv -- "+f+".part "+f).join(" && "));
      await guard();
    }catch(error){
      if(fullMail){
        // A cancelled SCP/SSH may have reached the remote host. Remove the
        // completion marker first and then remove all files from this attempt.
        const failed=[...published.slice(-1),...published.slice(0,-1),...published.map(name=>name+".part")];
        await exec("ssh",[...flags,"-p",String(e.port),"--",host,"cd "+dir+" && rm -f -- "+failed.join(" ")],
          {env:cleanEnv,timeout:15000,maxBuffer:16384,windowsHide:true}).catch(()=>{});
      }
      throw error;
    }
    if(kind==="scheduled-external"){
      try{
        const listed=await remote("cd "+dir+" && ls -1t -- "+prefix+"*.json");
        const valid=listed.stdout.trim().split("\n").filter(file=>file.startsWith(prefix)&&
          /^[a-f0-9-]{36}(?:\.plain)?\.json$/.test(file.slice(prefix.length)));
        for(const file of valid.slice(keep)){
          await guard();
          if(file===name+suffixes.manifest)continue;
          const expired=remoteBackupSuffixes(job.target,!file.endsWith(".plain.json"));
          const base=file.slice(0,-expired.manifest.length);
          await remote("cd "+dir+" && rm -f -- "+file+" "+base+expired.journals+" "+base+expired.artifact);
        }
      }catch{/* Retain last verified artifact and retry rotation on next success. */}
    }
    return {ok:true,at:new Date().toISOString(),...receipt};
  }finally{clearInterval(monitor);await fs.rm(part,{force:true}).catch(()=>{});
    await fs.rm(journalsPart,{force:true}).catch(()=>{});await fs.rm(journalsTar,{force:true}).catch(()=>{});}
}
// Externes Löschen einer Sicherung (Anforderung 06.12.2026): nur streng geprüfte
// eigene Dateinamen, kein Glob, keine Shell-Metazeichen; danach Kontrolle.
async function remoteDelete({config,knownHosts,names}){
  if(!Array.isArray(names)||!names.length||names.length>32||names.some(n=>typeof n!=="string"||!REMOTE_BACKUP_NAME.test(n)))throw Error("names");
  const e=config,host=e.user+"@"+e.host,dir=e.remoteDir.replace(/\/$/,"");
  const flags=backupSshOptions(e.keyFile,knownHosts);
  const remote=command=>exec("ssh",[...flags,"-p",String(e.port),"--",host,command],{env:cleanEnv,timeout:120000,maxBuffer:65536,windowsHide:true});
  const present=async()=>(await remote("cd "+dir+" && for f in "+names.join(" ")+"; do [ -e \"$f\" ] && echo \"$f\"; done; true")).stdout.trim().split("\n").filter(n=>names.includes(n));
  const found=await present();
  // Manifest zuletzt löschen: ohne Manifest gilt eine Sicherung extern als unvollständig.
  const ordered=[...found.filter(n=>!n.endsWith(".json")),...found.filter(n=>n.endsWith(".json"))];
  if(ordered.length)await remote("cd "+dir+" && rm -f -- "+ordered.join(" "));
  if((await present()).length)throw Error("remote delete");
  return {ok:true,removed:ordered,at:new Date().toISOString()};
}
process.once("message",async input=>{
  try{const result=input?.action==="delete"?await remoteDelete(input):await transfer(input);process.send?.(result);}
  catch{process.send?.({ok:false,deferred:controller.signal.aborted});process.exitCode=1;}
  finally{process.disconnect?.();}
});
