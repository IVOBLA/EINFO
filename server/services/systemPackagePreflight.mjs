// Read-only preflight of a complete, explicitly trusted SQL system package.
// Extraction is into a new private staging directory, never the live DATA_DIR.
// The outer SHA-256 is supplied independently (e.g. trusted download metadata).
import fs from "node:fs/promises";
import path from "node:path";
import {createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {DATABASE_SCHEMA_VERSIONS} from "../db/registry.mjs";
import {isRestorablePackagePath} from "./backupService.js";
const exec=promisify(execFile);
const fail=()=>Object.assign(Error("SQL-Systempaket unvollständig, manipuliert oder nicht kompatibel"),{status:400});
const hashPattern=/^[a-f0-9]{64}$/;
const validSize=n=>Number.isSafeInteger(n)&&n>=0;
const rolesByType={operational:["core"],system:["core","config"],full:["core","config","geo"]};
async function digest(file){
  const hash=createHash("sha256");let bytes=0;
  for await(const chunk of createReadStream(file)){bytes+=chunk.length;hash.update(chunk);}
  return {bytes,sha256:hash.digest("hex")};
}
async function tar(args){
  return (await exec("tar",args,{env:{PATH:process.env.PATH,LC_ALL:"C.UTF-8",TZ:"UTC"},timeout:300000,maxBuffer:128*1024**2})).stdout;
}
// Reject links, devices, duplicate entries and path traversal before extraction.
// GNU tar escapes control characters/backslashes in listings; reject those
// rather than trying to reinterpret potentially ambiguous member names.
async function inspectTar(file,gzip,maxBytes){
  const list=await tar([gzip?"-tvzf":"-tvf",file,"--quoting-style=escape","--numeric-owner"]);
  const entries=new Map();let size=0,rootSeen=false;
  for(const line of list.split("\n").filter(Boolean)){
    const m=/^([d-])\S*\s+\d+\/\d+\s+(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(.*)$/.exec(line);
    if(!m)throw fail();
    const dir=m[1]==="d",bytes=Number(m[2]);
    let name=m[3].replace(/^\.\//,"");
    if(dir)name=name.replace(/\/$/,"");
    if(dir&&(name==="."||name==="")){if(rootSeen)throw fail();rootSeen=true;continue;}
    if(!name||name.includes("\\")||name.includes("\0")||name.startsWith("/")||/^[A-Za-z]:/.test(name)||
      name.split("/").some(p=>!p||p==="."||p==="..")||entries.has(name)||!validSize(bytes)||(dir&&bytes!==0))throw fail();
    size+=bytes;if(!validSize(size)||size>maxBytes)throw fail();
    entries.set(name,{dir,bytes});
  }
  for(const name of entries.keys()){
    const parts=name.split("/");
    for(let i=1;i<parts.length;i++)if(entries.get(parts.slice(0,i).join("/"))?.dir===false)throw fail();
  }
  return {entries,size};
}
async function unpack(file,directory,gzip,inspection){
  await fs.mkdir(directory,{mode:0o700});
  const disk=await fs.statfs(directory);
  if(Number(disk.bavail)*Number(disk.bsize)<inspection.size+64*1024**2)throw fail();
  await tar([gzip?"-xzf":"-xf",file,"-C",directory,"--no-same-owner","--no-same-permissions","--keep-old-files"]);
}
const exactFiles=(entries,names)=>{
  const files=[...entries].filter(([,v])=>!v.dir).map(([n])=>n);
  if(files.length!==names.length||files.some(n=>!names.includes(n)))throw fail();
  for(const [name,entry] of entries)if(entry.dir&&!names.some(n=>n.startsWith(name+"/")))throw fail();
};
async function json(file){
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size>128*1024**2)throw fail();
  return JSON.parse(await fs.readFile(file,"utf8"));
}
async function validDigest(file,item){
  if(!validSize(item?.bytes)||!hashPattern.test(item?.sha256??""))throw fail();
  const value=await digest(file);
  if(value.bytes!==item.bytes||value.sha256!==item.sha256)throw fail();
}
function validateSoftware(software){
  if(typeof software?.version!=="string"||!software.version.trim()||software.version.length>256||
     typeof software.gitCommit!=="string"||!/^[a-f0-9]{40}$/.test(software.gitCommit))throw fail();
}
export async function stageVerifiedSystemPackage({file,sha256,stagingRoot,installationId,maxBytes=40*1024**3}){
  if(!hashPattern.test(sha256??"")||typeof installationId!=="string"||!installationId||!validSize(maxBytes)||!maxBytes)throw fail();
  const root=await fs.lstat(stagingRoot);
  if(!root.isDirectory()||root.isSymbolicLink()||(root.mode&0o077))throw fail();
  const work=await fs.mkdtemp(path.join(stagingRoot,"verified-package-"));
  try{
    // Own a private immutable input copy so the source cannot be changed
    // between hash verification, listing, and extraction.
    const input=path.join(work,"source.tar");
    const st=await fs.lstat(file);
    const disk=await fs.statfs(work);
    if([0x01021994,0x858458f6].includes(Number(disk.type)>>>0)||!st.isFile()||st.size<1||st.size>maxBytes||Number(disk.bavail)*Number(disk.bsize)<st.size+64*1024**2)throw fail();
    await fs.copyFile(file,input);await fs.chmod(input,0o600);
    const actual=await digest(input);
    if(actual.bytes!==st.size||actual.sha256!==sha256)throw fail();
    const outer=await inspectTar(input,false,maxBytes);
    // Manifest is small and the only trusted way to decide package type.
    const allowed=["package-manifest.json","files.tar.gz","bootstrap.gpg",...Object.keys(DATABASE_SCHEMA_VERSIONS).flatMap(role=>[role+"/database.dump",role+"/manifest.json"])];
    for(const [name,v] of outer.entries)if(!v.dir&&!allowed.includes(name))throw fail();
    const payload=path.join(work,"payload");await unpack(input,payload,false,outer);
    const manifest=await json(path.join(payload,"package-manifest.json"));
    const roles=rolesByType[manifest.type];
    const defaultBootstrap=manifest.type!=="operational";
    const bootstrapIncluded=Object.hasOwn(manifest,"bootstrapIncluded")?manifest.bootstrapIncluded:defaultBootstrap;
    if(!Object.hasOwn(rolesByType,manifest.type)||manifest.format!==1||manifest.installationId!==installationId||
       manifest.scope!=="application-quiesced-maintenance"||manifest.geoIncluded!==(manifest.type==="full")||
       typeof bootstrapIncluded!=="boolean"||(manifest.type!=="full"&&bootstrapIncluded!==defaultBootstrap)||
       !Array.isArray(manifest.items)||manifest.items.length!==roles.length+(bootstrapIncluded?2:1)||
       !Number.isFinite(Date.parse(manifest.snapshotWindowStartedAt))||!Number.isFinite(Date.parse(manifest.snapshotWindowEndedAt))||
       Date.parse(manifest.snapshotWindowStartedAt)>Date.parse(manifest.snapshotWindowEndedAt))throw fail();
    if(Object.hasOwn(manifest,"bootstrapBinding")&&(manifest.type!=="full"||
      typeof manifest.bootstrapBinding!=="string"||!hashPattern.test(manifest.bootstrapBinding)))throw fail();
    if(Object.hasOwn(manifest,"software"))validateSoftware(manifest.software);
    const names=["package-manifest.json","files.tar.gz",...roles.flatMap(role=>[role+"/database.dump",role+"/manifest.json"])];
    if(bootstrapIncluded)names.push("bootstrap.gpg");
    exactFiles(outer.entries,names);
    const databases={};
    for(const role of roles){
      const item=manifest.items.filter(i=>i.type==="database"&&i.target===role);
      if(item.length!==1)throw fail();
      const {type,...record}=item[0];
      if(record.format!==1||record.target!==role||record.role!==role||record.database!=="einfo_"+role||
        record.installationId!==installationId||
        record.architectureVersion!==1||record.kind!=="manual"||record.scope!=="database-only"||
        (Object.hasOwn(record,"databaseBytes")&&(!validSize(record.databaseBytes)||record.databaseBytes<1)))throw fail();
      if(record.schemaVersion!==DATABASE_SCHEMA_VERSIONS[role])
        throw Object.assign(Error(`SQL-Systempaket: inkompatibles Schema für ${role}, erwartet Version ${DATABASE_SCHEMA_VERSIONS[role]}`),{status:400});
      const metadata=await json(path.join(payload,role,"manifest.json"));
      if(Object.keys(record).length!==Object.keys(metadata).length||Object.entries(record).some(([k,v])=>metadata[k]!==v))throw fail();
      const dump=path.join(payload,role,"database.dump");
      await validDigest(dump,record);
      const handle=await fs.open(dump,"r");
      try{const signature=Buffer.alloc(5);if((await handle.read(signature)).bytesRead!==5||signature.toString()!=="PGDMP")throw fail();}finally{await handle.close();}
      databases[role]=dump;
    }
    const files=manifest.items.filter(i=>i.type==="files");
    if(files.length!==1)throw fail();
    const fileArchive=path.join(payload,"files.tar.gz");await validDigest(fileArchive,files[0]);
    if(bootstrapIncluded){
      const bootstrap=manifest.items.filter(i=>i.type==="encrypted-bootstrap");
      if(bootstrap.length!==1||bootstrap[0].bytes<1)throw fail();
      await validDigest(path.join(payload,"bootstrap.gpg"),bootstrap[0]);
    }
    const inner=await inspectTar(fileArchive,true,maxBytes);
    const filesRoot=path.join(work,"files");await unpack(fileArchive,filesRoot,true,inner);
    const fm=await json(path.join(filesRoot,".esas-backup.json"));
    if(fm.format!==2||fm.scope!=="files-only-independent"||fm.kind!=="manual"||!Array.isArray(fm.entries)||
       !Number.isFinite(Date.parse(fm.createdAt))||fm.fileCount!==fm.entries.length||!fm.fileCount||!validSize(fm.totalBytes))throw fail();
    const listed=new Set(),actualFiles=[...inner.entries].filter(([,v])=>!v.dir).map(([n])=>n);
    if(actualFiles.length!==fm.fileCount+1)throw fail();
    let total=0;
    for(const entry of fm.entries){
      const name=entry?.path;
      if(typeof name!=="string"||name===".esas-backup.json"||listed.has(name)||inner.entries.get(name)?.dir!==false||
         !isRestorablePackagePath(name)||!validSize(entry.size)||!hashPattern.test(entry.sha256??""))throw fail();
      listed.add(name);total+=entry.size;
      if(!validSize(total)||entry.size!==inner.entries.get(name).bytes)throw fail();
      await validDigest(path.join(filesRoot,name),{bytes:entry.size,sha256:entry.sha256});
    }
    if(total!==fm.totalBytes)throw fail();
    return {manifest,databases,filesRoot,bootstrap:bootstrapIncluded?path.join(payload,"bootstrap.gpg"):null,
      cleanup:()=>fs.rm(work,{recursive:true,force:true})};
  }catch(error){
    await fs.rm(work,{recursive:true,force:true});
    throw error.status===400?error:fail();
  }
}
