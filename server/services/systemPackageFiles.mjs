// Package files are prepared completely before publication. Previous bytes
// survive until the coordinated DB restore has been verified. The durable
// plan stays in the private restore directory on interruption.
import fs from "node:fs/promises";
import path from "node:path";
import {constants,createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {assertRestoreDestination,isRestorablePackagePath,isImmutablePath} from "./backupService.js";
import {writeRestoreJournal} from "./postgresRestoreJournal.js";

const fail=()=>Object.assign(Error("Systempaket-Dateiziel unzulässig oder unveränderliche Datei abweichend"),{status:409});
const hash=async file=>{
  const h=createHash("sha256");
  for await(const chunk of createReadStream(file))h.update(chunk);
  return h.digest("hex");
};
async function sync(file){
  const h=await fs.open(file,"r");
  try{await h.sync();}finally{await h.close();}
}
async function syncAncestors(dir,ancestor){
  for(let current=dir;;current=path.dirname(current)){
    await sync(current);
    if(current===ancestor)break;
  }
}
const copy=async(src,dst,mode,workDir)=>{
  await fs.mkdir(path.dirname(dst),{recursive:true,mode:0o700});
  await fs.copyFile(src,dst,constants.COPYFILE_EXCL);
  await fs.chmod(dst,mode);
  await sync(dst);await syncAncestors(path.dirname(dst),workDir);
};
export async function prepareSystemPackageFiles({dataDir,filesRoot,workDir}){
  const base=path.resolve(dataDir),root=await fs.lstat(base);
  if(!root.isDirectory()||root.isSymbolicLink())throw fail();
  const manifest=JSON.parse(await fs.readFile(path.join(filesRoot,".esas-backup.json"),"utf8"));
  if(!Array.isArray(manifest.entries))throw fail();
  const plan=[];
  await fs.mkdir(workDir,{mode:0o700});
  if((await fs.stat(workDir)).dev!==root.dev)throw fail();
  for(const entry of manifest.entries){
    const rel=entry.path;
    if(typeof rel!=="string"||rel.split("/").some(p=>!p||p==="."||p==="..")||rel.includes("\\")||!isRestorablePackagePath(rel))throw fail();
    const dst=path.join(base,rel),source=path.join(filesRoot,rel);
    await assertRestoreDestination(base,rel);
    const old=await fs.lstat(dst).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
    if(old&&isImmutablePath(rel)){
      if(old.size!==entry.size||await hash(dst)!==entry.sha256)throw fail();
      continue;
    }
    if(old)await copy(dst,path.join(workDir,"previous",rel),old.mode&0o777,workDir);
    const tmp=path.join(workDir,"incoming",rel);
    await copy(source,tmp,isImmutablePath(rel)?0o400:old?old.mode&0o777:0o600,workDir);
    if(await hash(tmp)!==entry.sha256||(await fs.stat(tmp)).size!==entry.size)throw fail();
    plan.push({rel,hadOld:!!old});
  }
  await writeRestoreJournal(path.join(workDir,"plan.json"),{format:1,plan});
  // Persist the work-directory entry before any live mutation.
  await syncAncestors(path.dirname(workDir),base);
  return {count:plan.length,async publish(){
    for(const {rel,hadOld} of plan){
      await assertRestoreDestination(base,rel);
      const dst=path.join(base,rel),tmp=path.join(workDir,"incoming",rel);
      await fs.mkdir(path.dirname(dst),{recursive:true,mode:0o700});
      // For new objects, link instead of rename to reject an unexpected
      // existing destination rather than overwrite it.
      if(hadOld)await fs.rename(tmp,dst);
      else{await fs.link(tmp,dst);await fs.unlink(tmp);}
      await syncAncestors(path.dirname(dst),base);
    }
  }};
}
