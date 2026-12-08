// Archiv-Paket (Anforderung 07.12.2026): ein ZIP je Archivierung mit dem Namen
// "<Einsatztitel>_<JJJJ-MM-TT_HH-MM>.zip" und folgendem Inhalt:
//   einfo_core.dump / einfo_config.dump  – rücksicherbare EINFO-Custom-Dumps (identisch
//                                           mit dem Download einer Datenbanksicherung,
//                                           nach Dateirücksicherung unter „Gesamte DB rücksichern“ verwendbar)
//   files.tar.gz                         – zugehörige Dateiobjekte und Core-Archive
//   Einsatztagebuch, Geschaeftsbuch_Uebersicht, Geschaeftsbuch_Meldungshistorie – je .csv + .xlsx
//   archiv-info.json                      – Prüfsummen und Herkunft der Dumps
// Nur bei ruhendem Stab: Config-Sicherungen sind während der Stabsarbeit gesperrt, ein
// Paket ohne einfo_config wäre unvollständig und wird daher abgelehnt.
import fs from "node:fs/promises";
import {createWriteStream} from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import {pipeline} from "node:stream/promises";
import archiver from "archiver";
import {stageFileBackup} from "./fileBackupProcess.mjs";
import {verifyPackageReferences} from "./databasePackages.mjs";
import {backupDatabaseTarget} from "../db/backupTargets.mjs";
import {writeFileAtomic} from "../utils/atomicFile.mjs";
import {readBackupStabStatus,publishCoreBackup} from "./backupPressure.mjs";

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
const KEEP=10;
const stampFormat=new Intl.DateTimeFormat("de-AT",{timeZone:"Europe/Vienna",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function archiveStamp(date=new Date()){
  const p=Object.fromEntries(stampFormat.formatToParts(date).map(x=>[x.type,x.value]));
  return `${p.year}-${p.month}-${p.day}_${p.hour}-${p.minute}`;
}
// Nur Buchstaben (alle Sprachen), Ziffern, "." "_" "-"; alles andere wird "_".
export function archiveFileName(title,date=new Date()){
  const clean=String(title??"").normalize("NFC").replace(/[^\p{L}\p{N}._-]+/gu,"_").replace(/_+/g,"_").replace(/^[._-]+|[._-]+$/g,"").slice(0,80);
  return (clean||"Einsatz")+"_"+archiveStamp(date)+".zip";
}
async function sha256File(file){
  const h=createHash("sha256");const fh=await fs.open(file,"r");
  try{for await(const c of fh.createReadStream({autoClose:false}))h.update(c);}finally{await fh.close();}
  return h.digest("hex");
}

export function createArchivePackages({dataDir,jobs,exportJournals,reserve,readStab=readBackupStabStatus,now=()=>new Date(),stageFiles=stageFileBackup,verifyFiles=async stage=>{for(const target of ["core","config"])await verifyPackageReferences(backupDatabaseTarget(target,"manual",process.env),stage);}}){
  if(!dataDir||!jobs||typeof exportJournals!=="function"||typeof reserve!=="function")throw TypeError("Archiv-Paket nicht konfiguriert");
  const DATA=path.resolve(dataDir),root=path.join(DATA,"backups","archive-packages");
  let running=false;
  async function ensureRoot(){
    await fs.mkdir(root,{recursive:true,mode:0o700});
    const st=await fs.lstat(root);
    if(!st.isDirectory()||st.isSymbolicLink()||(process.platform!=="win32"&&(st.mode&0o077)))throw fail("Archiv-Verzeichnis nicht geschützt",503);
  }
  const dirOf=id=>{if(!ID.test(id||""))throw fail("Unzulässige Archiv-ID",400);return path.join(root,id);};
  async function requireCalmStab(scope){
    const s=await readStab(DATA);
    if(s.active!==false)throw fail(s.active===true
      ?"Archiv-Paket bei aktivem Stab nicht möglich: einfo_config wird während der Stabsarbeit nicht gesichert. Bitte nach Stabsende archivieren."
      :"Archiv-Paket nicht möglich: Stabsstatus nicht verifizierbar.");
    if(scope&&(s.scenarioId!==scope.id||s.generation!==scope.generation))throw fail("Arbeitsbereich oder Startgeneration veraltet");
  }
  async function dump(target,actor){
    const started=await jobs.start(target,"manual",actor);
    const done=await jobs.wait(started.id);
    if(done.status!=="completed")throw fail(`Sicherung von einfo_${target} nicht abgeschlossen (${done.reason||done.status})`,503);
    return done;
  }
  async function list(){
    await ensureRoot();
    const names=(await fs.readdir(root)).filter(n=>ID.test(n));
    const metas=(await Promise.all(names.map(async id=>{
      try{
        const meta=JSON.parse(await fs.readFile(path.join(root,id,"package.json"),"utf8"));
        return meta.id===id?meta:null;
      }catch{return null;}
    }))).filter(Boolean);
    return metas.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  }
  async function rotate(){
    for(const m of (await list()).slice(KEEP))await fs.rm(dirOf(m.id),{recursive:true,force:true}).catch(()=>{});
  }
  async function create(actor="admin",scope=null){
    if(running)throw fail("Archiv-Paket wird bereits erstellt");
    running=true;
    let dir;
    try{
      await requireCalmStab(scope);
      await ensureRoot();
      // Nacheinander: jeder Auftrag hält die exklusive Datenbank-Reservierung selbst.
      const core=await dump("core",actor);
      await requireCalmStab(scope);
      const config=await dump("config",actor);
      await requireCalmStab(scope);
      const release=reserve();
      try{
        const journals=await exportJournals();
        const created=now(),id=randomUUID(),name=archiveFileName(journals.title,created);
        dir=dirOf(id);await fs.mkdir(dir,{mode:0o700});
        const stage=path.join(dir,"file-stage"),fileArchive=path.join(dir,"files.tar.gz");
        await fs.mkdir(stage,{mode:0o700});
        await stageFiles({dataDir:DATA,stage,part:fileArchive,kind:"manual"});
        await verifyFiles(stage);
        await fs.rm(stage,{recursive:true,force:true});
        await requireCalmStab(scope);
        const dumps=[];
        for(const [job,entry] of [[core,"einfo_core.dump"],[config,"einfo_config.dump"]]){
          const opened=await jobs.openDownload(job.id); // prüft Größe und SHA-256 des Dumps
          dumps.push({entry,file:opened.file,jobId:job.id,target:job.target,database:opened.manifest.database,
            bytes:opened.manifest.bytes,sha256:opened.manifest.sha256,completedAt:opened.manifest.completedAt});
        }
        const info={format:"einfo-archive-package-v1",createdAt:created.toISOString(),einsatztitel:journals.title??null,
          restore:"ZIP entpacken und Prüfsummen prüfen. Bei inaktivem Stab zuerst files.tar.gz unter Admin › Sicherung & Wartung › „Rücksicherung von diesem PC“ mit „Datei hochladen und wiederherstellen“ einspielen. Anschließend die Dumps unter „Gesamte DB rücksichern“ mit passendem Rücksicherungsziel (Core/Config) hochladen.",
          files:{name:"files.tar.gz",bytes:(await fs.stat(fileArchive)).size,sha256:await sha256File(fileArchive)},
          dumps:dumps.map(({file,...d})=>d),
          journals:Object.entries(journals.files).map(([n,b])=>({name:n,bytes:b.length,sha256:createHash("sha256").update(b).digest("hex")}))};
        const part=path.join(dir,"package.zip.part"),zipFile=path.join(dir,"package.zip");
        const zip=archiver("zip",{zlib:{level:6}});
        zip.on("warning",e=>zip.destroy(e));
        const out=pipeline(zip,createWriteStream(part,{flags:"wx",mode:0o600}));
        zip.file(fileArchive,{name:"files.tar.gz",store:true});
        for(const d of dumps)zip.file(d.file,{name:d.entry,store:true}); // Custom-Dumps sind bereits komprimiert
        for(const [n,b] of Object.entries(journals.files))zip.append(b,{name:n});
        zip.append(JSON.stringify(info,null,2)+"\n",{name:"archiv-info.json"});
        await Promise.all([zip.finalize(),out]);
        await fs.rm(fileArchive);
        const st=await fs.stat(part);
        const meta={id,name,createdAt:info.createdAt,bytes:st.size,sha256:await sha256File(part),einsatztitel:info.einsatztitel,
          coreJobId:core.id,configJobId:config.id};
        await requireCalmStab(scope);
        const published=await publishCoreBackup(DATA,core.manifest?.mailBackupEpoch,async()=>{
          await fs.rename(part,zipFile);
          await writeFileAtomic(path.join(dir,"package.json"),JSON.stringify(meta,null,2),"utf8",{mode:0o600});
        });
        if(!published)throw fail("Stabsstatus hat sich beim Erstellen des Archiv-Pakets geändert");
        await rotate().catch(()=>{});
        return meta;
      }finally{release();}
    }catch(error){
      if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
      throw error;
    }finally{running=false;}
  }
  async function openDownload(id){
    const dir=dirOf(id);
    const meta=JSON.parse(await fs.readFile(path.join(dir,"package.json"),"utf8").catch(()=>{throw fail("Archiv-Paket nicht gefunden",404);}));
    if(meta.id!==id)throw fail("Ungültiges Archiv-Paket",503);
    const file=path.join(dir,"package.zip"),st=await fs.lstat(file).catch(()=>null);
    if(!st||!st.isFile()||st.isSymbolicLink()||st.size!==meta.bytes)throw fail("Archiv-Paket beschädigt",503);
    return {file,name:meta.name,meta};
  }
  return Object.freeze({create,openDownload,list});
}
