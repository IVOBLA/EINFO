import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash,createHmac} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {writeFileAtomic} from "../utils/atomicFile.mjs";

const exec=promisify(execFile);
const fail=(message,status=400)=>Object.assign(Error(message),{status});
export const gpgFingerprint=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
const hostPattern=/^[a-z0-9][a-z0-9.-]{0,252}$/i;
const sshKey=/^(ssh-ed25519|ecdsa-sha2-nistp(?:256|384|521)|ssh-rsa) ([A-Za-z0-9+/]+={0,2})(?: [^\r\n]*)?$/;
const command=(file,args,input)=>{
  const pending=exec(file,args,{timeout:15000,maxBuffer:256*1024,env:{PATH:process.env.PATH,LC_ALL:"C"},windowsHide:true});
  if(input!==undefined){
    pending.child.stdin.on("error",()=>{});
    pending.child.stdin.end(input);
  }
  return pending;
};

export function backupCredentialDirectory(dataDir,home=os.userInfo().homedir){
  const root=path.resolve(home,".einfo-backup-credentials");
  const relative=path.relative(path.resolve(dataDir),root);
  if(!path.isAbsolute(home)||!relative||(!relative.startsWith(".."+path.sep)&&relative!==".."&&!path.isAbsolute(relative)))
    throw fail("Schlüsselverzeichnis muss außerhalb der Laufzeitdaten liegen",503);
  return root;
}

async function protectedDirectory(dir){
  await fs.mkdir(dir,{mode:0o700}).catch(error=>{if(error.code!=="EEXIST")throw error;});
  const st=await fs.lstat(dir);
  if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o077)||st.uid!==process.getuid?.())
    throw fail("Schlüsselverzeichnis ist nicht für den Dienstbenutzer geschützt",503);
  return dir;
}

export async function assertProtectedSshKey(file){
  if(typeof file!=="string"||!path.isAbsolute(file))throw fail("SSH-Schlüsselpfad muss absolut sein");
  const st=await fs.lstat(file).catch(()=>null);
  if(!st?.isFile()||st.isSymbolicLink()||(st.mode&0o077)||st.uid!==process.getuid?.())
    throw fail("SSH-Privatschlüssel fehlt oder benötigt den Dienstbenutzer als Eigentümer und Modus 0600",409);
}

function publicKey(value){
  const match=sshKey.exec(value.trim());
  if(!match)throw fail("SSH-Schlüsseltyp oder Format wird nicht unterstützt",409);
  const [,type,key]=match;
  return {type,key,publicKey:type+" "+key,fingerprint:"SHA256:"+createHash("sha256").update(Buffer.from(key,"base64")).digest("base64").replace(/=+$/,"")};
}

export function sshTarget(input){
  const host=typeof input?.host==="string"?input.host.trim().toLowerCase():"";
  const port=Number(input?.port);
  if(!hostPattern.test(host)||!Number.isInteger(port)||port<1||port>65535)throw fail("SSH-Host oder Port ungültig");
  return {host,port,hostEntry:port===22?host:`[${host}]:${port}`};
}

function matchesHost(token,hostEntry){
  if(token.toLowerCase()===hostEntry)return true;
  const hash=/^\|1\|([^|]+)\|([^|]+)$/.exec(token);
  return !!hash&&createHmac("sha1",Buffer.from(hash[1],"base64")).update(hostEntry).digest("base64")===hash[2];
}

export function backupSshOptions(keyFile,knownHosts){
  return ["-F",os.devNull,"-i",keyFile,"-o","BatchMode=yes","-o","IdentitiesOnly=yes","-o","IdentityAgent=none",
    "-o","ConnectTimeout=15","-o","StrictHostKeyChecking=yes","-o","UpdateHostKeys=no",
    "-o","GlobalKnownHostsFile="+os.devNull,"-o","UserKnownHostsFile="+knownHosts];
}

export async function managedBackupGpgHome(dataDir,home){
  return protectedDirectory(path.join(await protectedDirectory(backupCredentialDirectory(dataDir,home)),"gnupg"));
}

export function createBackupCredentials({dataDir,home,run=command}){
  const directory=()=>backupCredentialDirectory(dataDir,home);
  const knownHosts=path.join(dataDir,"conf","backup_known_hosts");
  let pins=Promise.resolve();
  async function sshIdentity(configured,{create=false}={}){
    const find=target=>fs.lstat(target).catch(error=>{if(error.code!=="ENOENT")throw error;return null;});
    let file=configured||path.join(directory(),"id_ed25519");
    let exists=await find(file);
    if(!exists&&create&&configured){
      file=path.join(directory(),"id_ed25519");
      exists=await find(file);
    }
    if(!exists&&create){
      const temp=await fs.mkdtemp(path.join(await protectedDirectory(directory()),".key-"));
      try{
        const candidate=path.join(temp,"identity");
        await run("ssh-keygen",["-q","-t","ed25519","-N","","-C","EINFO3 backup","-f",candidate])
          .catch(()=>{throw fail("Ed25519-Schlüssel konnte nicht erzeugt werden",503);});
        await fs.chmod(candidate,0o600);
        await fs.link(candidate,file).catch(error=>{if(error.code!=="EEXIST")throw error;});
      }finally{await fs.rm(temp,{recursive:true,force:true});}
    }else if(!exists)return null;
    await assertProtectedSshKey(file);
    const result=await run("ssh-keygen",["-y","-P","","-f",file])
      .catch(()=>{throw fail("Vorhandener SSH-Schlüssel kann nicht ohne Passphrase gelesen werden",409);});
    const {publicKey:key,fingerprint}=publicKey(result.stdout);
    return {keyFile:file,publicKey:key,fingerprint};
  }

  async function pinnedHost(input){
    const {hostEntry}=sshTarget(input);
    const st=await fs.lstat(knownHosts).catch(()=>null);
    if(!st?.isFile()||st.isSymbolicLink()||(st.mode&0o022))return null;
    const entries=await fs.readFile(knownHosts,"utf8");
    const keys=entries.split(/\r?\n/).flatMap(entry=>{
      const match=/^([^\s#@]+)\s+(.+)$/.exec(entry);
      if(!match||!match[1].split(",").some(token=>matchesHost(token,hostEntry)))return [];
      try{return [publicKey(match[2]).fingerprint];}catch{return [];}
    });
    return keys.length?keys.sort().join(","):null;
  }

  async function inspectHost(input){
    const {host,port,hostEntry}=sshTarget(input);
    const {stdout}=await run("ssh-keyscan",["-T","8","-p",String(port),"-t","ed25519,ecdsa,rsa",host])
      .catch(()=>{throw fail("SSH-Hostschlüssel konnte nicht abgerufen werden. Host, Port und Netzwerk prüfen.",502);});
    const keys=stdout.split(/\r?\n/).flatMap(line=>{
      const i=line.indexOf(" ");
      if(i<0||line.startsWith("#"))return [];
      try{return [publicKey(line.slice(i+1))];}catch{return [];}
    }).sort((a,b)=>a.type.localeCompare(b.type));
    const key=keys.find(k=>k.type==="ssh-ed25519")??keys[0];
    if(!key)throw fail("Der Host bietet keinen unterstützten SSH-Hostschlüssel an",502);
    return {host,port,hostEntry,type:key.type,publicKey:key.publicKey,fingerprint:key.fingerprint};
  }

  async function confirmHost(input){
    if(input?.confirmed!==true||typeof input.fingerprint!=="string")throw fail("SSH-Hostschlüssel ausdrücklich bestätigen");
    const found=await inspectHost(input);
    if(found.fingerprint!==input.fingerprint)throw fail("SSH-Hostschlüssel hat sich seit der Anzeige geändert",409);
    const task=pins.then(async()=>{
      await fs.mkdir(path.dirname(knownHosts),{recursive:true});
      const st=await fs.lstat(knownHosts).catch(error=>{if(error.code!=="ENOENT")throw error;return null;});
      if(st&&(!st.isFile()||st.isSymbolicLink()||(st.mode&0o022)))
        throw fail("Datei für geprüfte SSH-Hostschlüssel ist ungeschützt",409);
      const old=st?await fs.readFile(knownHosts,"utf8"):"";
      const entries=old.split(/\r?\n/).filter(Boolean);
      const line=found.hostEntry+" "+found.publicKey;
      const others=entries.flatMap(entry=>{
        const parts=/^([^\s#@]+)(\s+.*)$/.exec(entry);
        if(!parts)return [entry];
        const names=parts[1].split(",").filter(token=>!matchesHost(token,found.hostEntry));
        return names.length?[names.join(",")+parts[2]]:[];
      });
      await writeFileAtomic(knownHosts,[...others,line,""].join("\n"),"utf8",{mode:0o600});
      return found;
    });
    pins=task.catch(()=>{});
    return task;
  }

  async function importGpg(armored){
    if(typeof armored!=="string"||Buffer.byteLength(armored)>65536||
      !/^-----BEGIN PGP PUBLIC KEY BLOCK-----\r?\n[\s\S]+\r?\n-----END PGP PUBLIC KEY BLOCK-----$/.test(armored.trim()))
      throw fail("Bitte ausschließlich einen öffentlichen GPG-Schlüssel im ASCII-Format einfügen");
    const gpgHome=await managedBackupGpgHome(dataDir,home);
    const temp=await fs.mkdtemp(path.join(directory(),".gpg-check-"));
    const file=path.join(temp,"public.asc");
    const gpg=(dir,args,input)=>run("gpg",["--no-options","--homedir",dir,"--batch","--no-tty",...args],input);
    try{
      const {stdout:packets}=await gpg(temp,["--list-packets","-"],armored);
      if(/:secret (?:sub )?key packet:/i.test(packets))throw fail("Private GPG-Schlüssel sind unzulässig");
      const {stdout}=await gpg(temp,["--with-colons","--show-keys","-"],armored);
      const rows=stdout.split("\n").map(line=>line.split(":"));
      if(rows.filter(row=>row[0]==="pub").length!==1||rows.some(row=>["sec","ssb"].includes(row[0])))
        throw fail("Genau einen öffentlichen GPG-Schlüssel einfügen");
      const fingerprint=rows.find(row=>row[0]==="fpr")?.[9];
      if(!gpgFingerprint.test(fingerprint??""))throw fail("GPG-Fingerabdruck ungültig");
      await fs.writeFile(file,armored.trim()+"\n",{flag:"wx",mode:0o600});
      await gpg(temp,["--import",file]);
      await gpg(temp,["--trust-model","always","--recipient",fingerprint,"--output","-", "--encrypt",os.devNull]);
      await gpg(gpgHome,["--import",file]);
      return fingerprint;
    }catch(error){if(error.status)throw error;throw fail("GPG-Schlüssel ist ungültig oder nicht zur Verschlüsselung geeignet");}
    finally{await fs.rm(temp,{recursive:true,force:true});}
  }

  async function hasGpgRecipient(recipient, managed){
    if(!gpgFingerprint.test(recipient??""))return false;
    try{
      const homeArgs=managed?["--homedir",await managedBackupGpgHome(dataDir,home)]:[];
      await run("gpg",["--no-options",...homeArgs,"--batch","--with-colons","--list-keys",recipient]);
      return true;
    }catch{return false;}
  }
  return {sshIdentity,inspectHost,confirmHost,pinnedHost,importGpg,hasGpgRecipient};
}
