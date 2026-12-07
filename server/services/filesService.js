// server/services/filesService.js
//
// Zentrale Dateiablage (Wunsch aus dem Testlauf ESAS v1.4).
//   - Rechte je Ordner und Rolle: kein Zugriff / Lesen / Schreiben, dazu ein Recht für "alle übrigen Stabsstellen".
//     Ohne eigene Freigabe erbt ein Ordner die des nächsten Ordners darüber; ganz oben gilt "alle: Schreiben".
//     Lesen = Ordner sehen, Dateien herunterladen. Schreiben = zusätzlich hochladen, Unterordner anlegen,
//     eigene Dateien/Ordner umbenennen und löschen. Admin, LtStb, LtStbStv dürfen immer alles.
//   - Ordner merken sich die Rolle, die sie angelegt hat (Anzeige "eigene Stabsstelle"). Diese Rolle hat im
//     Ordner und allem darunter IMMER Lesen & Schreiben – eine Freigabe kann sie nicht einschränken.
//   - Ablage unter <DATA_DIR>/files/ (Teil der automatischen Sicherung), Ordner verschachtelbar
//   - Logische Pfade, Rechte und Prüfsummen ausschließlich in Config; unveränderliche Nutzbytes unter files/.objects/
//   - Löschen/Umbenennen: wer hochgeladen hat, sowie LtStb, LtStbStv und Admin
//   - Dateinamen vom Benutzer werden bereinigt und nie ungeprüft als Pfad verwendet

import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import {withCoreDbClient} from "../db/runtime.mjs";
import {createConfigFilesStore} from "./configFilesStore.mjs";

export const MANAGER_ROLES = ["Admin", "LtStb", "LtStbStv"];
export const LEVELS = ["none", "read", "write"];
const levelRank = (l) => Math.max(0, LEVELS.indexOf(l));
const ROLE_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * Freigabe vereinheitlichen: { others: "none"|"read"|"write", roles: { S2: "write", ... } } oder null (= erben).
 * Alte Form (Liste von Rollen) = diese Rollen dürfen schreiben, alle übrigen haben keinen Zugriff.
 */
export function normalizeAccess(acc) {
  if (acc == null) return null;
  if (Array.isArray(acc)) {
    const roles = {};
    for (const r of acc) { const id = String(r).trim(); if (ROLE_ID_RE.test(id)) roles[id] = "write"; }
    return Object.keys(roles).length ? { others: "none", roles } : null;
  }
  if (typeof acc !== "object") return null;
  const others = LEVELS.includes(acc.others) ? acc.others : "none";
  const roles = {};
  for (const [k, v] of Object.entries(acc.roles && typeof acc.roles === "object" ? acc.roles : {})) {
    const id = String(k).trim();
    if (!ROLE_ID_RE.test(id) || !LEVELS.includes(v)) continue; // auch "gleich wie übrige" behalten: genannte Rollen gehen vor
    if (Object.keys(roles).some((x) => x.toLowerCase() === id.toLowerCase())) continue; // Groß/klein: erste gewinnt
    roles[id] = v;
  }
  return { others, roles };
}
const sameAccess = (a, b) => {
  const na = normalizeAccess(a) || { others: "write", roles: {} };
  const nb = normalizeAccess(b) || { others: "write", roles: {} };
  const key = (x) => JSON.stringify([x.others, Object.entries(x.roles).map(([k, v]) => [k.toLowerCase(), v]).sort()]);
  return key(na) === key(nb);
};
const MAX_NAME = 150;

/** Datei-/Ordnername bereinigen; null = unzulässig */
export function cleanName(name) {
  const n = String(name ?? "")
    .normalize("NFC")
    .replace(/[\\/\0<>:"|?*\x00-\x1f]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME);
  if (!n || n === "." || n === ".." || n.startsWith(".")) return null;
  return n;
}

/** relativer Ordnerpfad "a/b" -> Segmente; null = unzulässig */
export function cleanRelPath(rel) {
  const raw = String(rel ?? "").replace(/\\/g, "/").split("/").filter((s) => s !== "");
  const out = [];
  for (const seg of raw) {
    const c = cleanName(seg);
    if (!c || c !== seg.trim()) return null; // keine stillen Umbenennungen bei Pfaden
    out.push(c);
  }
  return out;
}

/** Rollen-IDs eines Benutzers (role + roles, Strings oder Objekte) */
export function userRoleIds(user) {
  const out = new Set();
  const add = (r) => { const id = typeof r === "string" ? r : r?.id || r?.role; if (id) out.add(String(id)); };
  add(user?.role);
  (Array.isArray(user?.roles) ? user.roles : []).forEach(add);
  return [...out];
}

export function createFilesService({ dataDir, emit = () => {}, hasRole, store=createConfigFilesStore(),coreRead=withCoreDbClient }) {
  const ROOT = path.join(dataDir, "files");
  const OBJECTS=path.join(ROOT,".objects"),STAGING=path.join(ROOT,".staging");
  const etbFolder="ETB";
  const etbAccess={others:"none",roles:{S3:"write"}};
  const etbOwner={id:"ETB-SYSTEM",role:"S3",displayName:"Einsatztagebuch"};
  let meta = null, committedMeta=null, chain=Promise.resolve(), events;
  const serial=(fn,actor,action)=>{
    const p=chain.catch(()=>{}).then(async()=>{
      events=[];
      let committed;
      try{committed=await store.withSnapshot(async state=>{meta=state;return fn();},{actor,action});}
      catch(e){meta=null;committedMeta=null;throw e;}
      meta=committed.state;committedMeta=Object.assign(Object.create(null),structuredClone(meta));
      for(const [event,data] of events)emit(event,data);
      return committed.result;
    });
    chain=p.catch(()=>{});return p;
  };
  const changed=(data)=>events.push(["files:changed",data]);
  const fail=(message,status=404)=>Object.assign(Error(message),{status});

  function resolveDir(rel) {
    const segs = cleanRelPath(rel);
    if (!segs || Buffer.byteLength(segs.join("/"))>2000) throw Object.assign(new Error("Ungültiger Ordner"), { status: 400 });
    const abs = path.join(ROOT, ...segs);
    if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) throw Object.assign(new Error("Ungültiger Ordner"), { status: 400 });
    return { abs, rel: segs.join("/") };
  }
  function resolveEntry(rel) {
    const segs = cleanRelPath(rel);
    if (!segs?.length || Buffer.byteLength(segs.join("/"))>2000) throw Object.assign(new Error("Ungültiger Pfad"), { status: 400 });
    return { abs: path.join(ROOT, ...segs), rel: segs.join("/"), name: segs.at(-1), parent: segs.slice(0, -1).join("/") };
  }

  const isManager = (user) => MANAGER_ROLES.some((r) => hasRole(user, r));

  // Auch vor diesem Fix angelegte oder bereits anders freigegebene ETB-Ablagen schützen.
  // Ein beliebiger, noch nicht vom ETB verwendeter Ordner namens ETB bleibt normal verwaltbar.
  const isProtectedEtbPath = (rel) => (rel === etbFolder || rel.startsWith(etbFolder+"/")) &&
    (meta?.[etbFolder]?.byId === etbOwner.id || Object.entries(meta || {}).some(([key,m]) => key.startsWith(etbFolder+"/") && m.etbAttachmentId));

  /** Freigabe des nächsten Ordners (selbst oder darüber) mit eigener Freigabe; null = ganz oben: alle Schreiben */
  function effectiveAccess(relPath) {
    if (isProtectedEtbPath(relPath)) return { ...etbAccess, from: etbFolder };
    const segs = String(relPath || "").split("/").filter(Boolean);
    for (let i = segs.length; i > 0; i--) {
      const acc = normalizeAccess(meta?.[segs.slice(0, i).join("/")]?.access);
      if (acc) return { ...acc, from: segs.slice(0, i).join("/") };
    }
    return null;
  }
  /**
   * Recht eines Benutzers nach einer Freigabe. Ausdrücklich genannte Rollen gehen vor "alle übrigen" – auch
   * wenn sie weniger dürfen (Codex #835). Hat der Benutzer mehrere genannte Rollen, gilt die höchste davon.
   */
  function levelIn(user, acc) {
    const mine = new Set(userRoleIds(user).map((r) => r.toLowerCase()));
    let best = null;
    for (const [rid, lvl] of Object.entries(acc.roles || {})) {
      if (mine.has(rid.toLowerCase()) && (best === null || levelRank(lvl) > levelRank(best))) best = lvl;
    }
    return best ?? acc.others;
  }
  /** Recht des Benutzers in einem Ordner: "none" | "read" | "write" */
  function levelFor(user, relPath) {
    if (isManager(user)) return "write";
    if (isProtectedEtbPath(relPath)) return levelIn(user, etbAccess);
    if (ownsPath(user, relPath)) return "write";   // eigene Stabsstelle: immer Lesen & Schreiben
    const acc = effectiveAccess(relPath);
    if (!acc) return "write";
    return levelIn(user, acc);
  }
  /**
   * Eigene Freigabe eines Ordners nur speichern, wenn sie vom übergeordneten Ordner abweicht.
   * Gleiche Freigabe wie beim Elternordner = erben (nichts speichern) – sonst würde eine spätere
   * Änderung am Elternordner an diesem Unterordner "hängen bleiben" (Codex #831).
   */
  function ownAccess(relPath, access) {
    const acc = normalizeAccess(access);
    if (!acc) return null;
    const parent = String(relPath || "").split("/").filter(Boolean).slice(0, -1).join("/");
    const inherited = effectiveAccess(parent);
    return sameAccess(acc, inherited) ? null : acc;
  }
  /** Wer kein Admin/LtStb ist, darf sich nicht selbst aussperren: eigene Rollen behalten "Schreiben" */
  function keepOwnWrite(user, access) {
    const acc = normalizeAccess(access);
    if (!acc || isManager(user)) return acc;
    const roles = { ...acc.roles };
    for (const r of userRoleIds(user)) {
      if (!ROLE_ID_RE.test(r)) continue;
      const key = Object.keys(roles).find((k) => k.toLowerCase() === r.toLowerCase()) || r; // Groß/klein egal
      roles[key] = "write";
    }
    return { ...acc, roles };
  }
  /**
   * Gewünschte Freigabe für einen Ordner unter parentRel bestimmen (null = erben).
   * "Wie übergeordneter Ordner" darf den Ersteller nicht aussperren (Codex #835): würde er dadurch das
   * Schreibrecht verlieren, wird die geerbte Freigabe übernommen und um "Schreiben" für ihn ergänzt.
   */
  function desiredAccess(user, parentRel, access) {
    if (access != null) return keepOwnWrite(user, access);
    if (isManager(user)) return null;
    const inherited = effectiveAccess(parentRel);
    if (!inherited) return null;                         // ganz oben: alle schreiben
    return levelIn(user, inherited) === "write" ? null : keepOwnWrite(user, { others: inherited.others, roles: inherited.roles });
  }
  const canSee = (user, relPath) => levelFor(user, relPath) !== "none";
  const canWrite = (user, relPath) => levelFor(user, relPath) === "write";
  const assertSee = (user, relPath) => {
    if (!canSee(user, relPath)) throw Object.assign(new Error("Kein Zugriff auf diesen Ordner"), { status: 403 });
  };
  const assertWrite = (user, relPath) => {
    assertSee(user, relPath);
    if (!canWrite(user, relPath)) throw Object.assign(new Error("Nur Leserecht in diesem Ordner"), { status: 403 });
  };
  /** Ordner wurde von einer Rolle des Benutzers angelegt (bei alten Ordnern ohne Rolle: vom Benutzer selbst) */
  /**
   * Liegt der Pfad in einem Ordner (oder ist er einer), den eine Rolle des Benutzers angelegt hat?
   * Dort hat die eigene Stabsstelle immer Lesen & Schreiben – keine Freigabe kann das einschränken.
   */
  const ownsPath = (user, relPath) => {
    const segs = String(relPath || "").split("/").filter(Boolean);
    for (let i = segs.length; i > 0; i--) {
      const p = segs.slice(0, i).join("/");
      if (meta?.[p]?.folder && isOwnFolder(user, p)) return true;
    }
    return false;
  };
  const isOwnFolder = (user, relPath) => {
    const m = meta?.[relPath];
    if (!m || !user) return false;
    const mine = new Set(userRoleIds(user).map((r) => r.toLowerCase()));
    const created = String(m.role || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (created.length) return created.some((r) => mine.has(r));
    return String(m.byId) === String(user.id ?? user.username);
  };

  const canManage = (user, relPath) => {
    if (MANAGER_ROLES.some((r) => hasRole(user, r))) return true;
    const m = meta?.[relPath];
    return !!m && !!user && String(m.byId) === String(user.id ?? user.username);
  };

  const roleText=(user)=>userRoleIds(user).filter(x=>x!=="Admin").join(", ")||userRoleIds(user).join(", ");
  const owns=(rel)=>Object.hasOwn(meta,rel);
  const folder=(rel)=>{
    if(rel&&!meta[rel]?.folder)throw fail("Ordner nicht gefunden");
    return rel;
  };
  const item=(rel)=>{
    if(!owns(rel))throw fail("Datei oder Ordner nicht gefunden");
    return meta[rel];
  };
  const stamp=(user)=>({id:crypto.randomUUID(),by:user?.displayName||user?.username||"",byId:user?.id??user?.username??null,
    role:roleText(user),at:new Date().toISOString()});
  const newFolder=(user,access)=>({...stamp(user),folder:true,payloadId:null,bytes:0,sha256:"0".repeat(64),...(access?{access}:{})});
  const logical=(parent,name)=>{
    const rel=parent?parent+"/"+name:name;
    if(Buffer.byteLength(rel)>2000)throw fail("Dateipfad zu lang",400);
    return rel;
  };
  const uniqueName=(parent,name)=>{
    const fullExt=path.extname(name),ext=fullExt.slice(0,30),base=name.slice(0,name.length-fullExt.length);
    let candidate=name;
    for(let i=2;owns(logical(parent,candidate));i++)candidate=base.slice(0,Math.max(1,MAX_NAME-ext.length-String(i).length-3))+" ("+i+")"+ext;
    return candidate;
  };

  async function protectedDir(dir,mode){
    await fsp.mkdir(dir,{mode}).catch(e=>{if(e.code!=="EEXIST")throw e;});
    const st=await fsp.lstat(dir);
    if(!st.isDirectory()||st.isSymbolicLink()||dir!==ROOT&&process.platform!=="win32"&&(st.mode&0o077))throw fail("Ungeschützte Dateiablage",503);
  }
  async function digest(handle,maxBytes=200*1024*1024){
    const st=await handle.stat();
    if(!st.isFile()||st.size>maxBytes)throw fail("Datei zu groß oder nicht regulär",413);
    const hash=crypto.createHash("sha256"),buf=Buffer.allocUnsafe(65536);
    let bytes=0;
    while(true){
      const {bytesRead}=await handle.read(buf,0,buf.length,bytes);
      if(!bytesRead)break;
      bytes+=bytesRead;if(bytes>maxBytes)throw fail("Datei zu groß",413);
      hash.update(buf.subarray(0,bytesRead));
    }
    if(bytes!==st.size)throw fail("Datei während des Lesens verändert",409);
    return {bytes,sha256:hash.digest("hex")};
  }
  async function publish(source,user){
    await protectedDir(ROOT,0o700);await protectedDir(OBJECTS,0o700);await protectedDir(STAGING,0o700);
    const payloadId=crypto.randomUUID(),dest=path.join(OBJECTS,payloadId),stage=path.join(STAGING,payloadId);
    let staged=false,published=false;
    try{
      await fsp.copyFile(source,stage,fs.constants.COPYFILE_EXCL);staged=true;
      const fd=await fsp.open(stage,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
      try{
        const info=await digest(fd);await fd.chmod(0o400);await fd.sync();
        // Only complete synced contents appear in the backup-visible directory.
        await fsp.link(stage,dest);published=true;
        for(const dir of [OBJECTS,ROOT,dataDir]){const handle=await fsp.open(dir,fs.constants.O_RDONLY);try{await handle.sync();}finally{await handle.close();}}
        return {...stamp(user),folder:false,payloadId,...info};
      }finally{await fd.close();}
    }catch(e){if(published)await fsp.unlink(dest).catch(()=>{});throw e;}
    finally{if(staged)await fsp.unlink(stage).catch(()=>{});}
  }
  async function openVerified(m){
    if(m.folder)throw fail("Keine Datei");
    const file=path.join(OBJECTS,m.payloadId);
    let fd;
    try{
      for(const dir of [ROOT,OBJECTS]){
        const st=await fsp.lstat(dir);
        if(!st.isDirectory()||st.isSymbolicLink()||dir!==ROOT&&process.platform!=="win32"&&(st.mode&0o077))throw fail("Ungeschützte Dateiablage",503);
      }
      fd=await fsp.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
      const info=await digest(fd);
      if(info.bytes!==m.bytes||info.sha256!==m.sha256)throw fail("Dateiprüfsumme stimmt nicht",503);
      return {fd,file};
    }catch(e){await fd?.close().catch(()=>{});throw fail("Referenzierte Datei fehlt oder ist beschädigt",503);}
  }
  const list=(rel,user)=>serial(async()=>{
    const r=resolveDir(rel).rel;folder(r);assertSee(user,r);
    const folders=[],files=[];
    for(const [p,m] of Object.entries(meta)){
      if(p.slice(0,p.lastIndexOf("/")+1)!==(r?r+"/":"")||!canSee(user,p))continue;
      const name=p.split("/").at(-1),modified=m.at;
      if(m.folder){
        const own=p===etbFolder&&isProtectedEtbPath(p)?etbAccess:normalizeAccess(m.access),eff=effectiveAccess(p);
        folders.push({name,modified,level:levelFor(user,p),mine:isOwnFolder(user,p),createdRole:m.role||"",by:m.by||"",
          canManage:!isProtectedEtbPath(p)&&canManage(user,p)&&canWrite(user,p),
          canEdit:canManage(user,p)&&canWrite(user,r),access:own,
          restricted:!!eff&&!(eff.others==="write"&&!Object.keys(eff.roles).length),
          effective:eff?{others:eff.others,roles:eff.roles}:null});
      }else{
        const etb=r===etbFolder&&m.etbAttachmentId&&m.etbEntryId&&m.etbScenarioId;
        const mine=etb?userRoleIds(user).some(role=>role.toLowerCase()==="s3"):isOwnFolder(user,p);
        files.push({name,size:m.bytes,modified,by:m.by||"",role:m.role||"",mine,canManage:canManage(user,p)&&canWrite(user,r)});
      }
    }
    folders.sort((a,b)=>a.name.localeCompare(b.name,"de"));files.sort((a,b)=>b.modified.localeCompare(a.modified));
    const acc=effectiveAccess(r);
    return {path:r,folders,files,level:levelFor(user,r),access:acc?{others:acc.others,roles:acc.roles}:null,isManager:isManager(user),myRoles:userRoleIds(user)};
  });

  const ensureEtbFolder=()=>{
    if(owns(etbFolder)){
      const m=meta[etbFolder];
      const roles=String(m.role||"").split(",").map(r=>r.trim().toLowerCase()).filter(Boolean);
      if(!m.folder||(!isProtectedEtbPath(etbFolder)&&!sameAccess(normalizeAccess(m.access),etbAccess))||
        roles.some(r=>!["s3","admin","ltstb","ltstbstv"].includes(r))||(!roles.length&&m.byId!=null))
        throw fail("Ordner ETB muss für S3 freigegeben und für übrige Stabsstellen gesperrt sein",409);
      if(isProtectedEtbPath(etbFolder)&&!sameAccess(normalizeAccess(m.access),etbAccess)){m.access=etbAccess;changed({path:"",aclChanged:true});}
    }else{meta[etbFolder]=newFolder(etbOwner,etbAccess);changed({path:""});}
  };
  const etbList=entry=>Object.entries(meta).filter(([rel,m])=>rel.startsWith(etbFolder+"/")&&m.etbEntryId===entry.id&&m.etbScenarioId===entry.scenario_id&&m.etbAttachmentId)
    .map(([rel,m])=>({id:m.etbAttachmentId,name:path.basename(rel),size:m.bytes,by:m.by||"",at:m.at||"",uploadId:m.etbUploadId}))
    .sort((a,b)=>a.name.localeCompare(b.name,"de"));
  const listEtbAttachments=entry=>serial(()=>etbList(entry));
  const addEtbAttachments=(entry,uploads,user,uploadId)=>serial(async()=>{
    const previous=etbList(entry).filter(f=>f.uploadId===uploadId);
    if(previous.length){if(previous.length!==uploads.length)throw fail("Upload-ID bereits verwendet",409);return previous;}
    ensureEtbFolder();
    const saved=[];
    for(const upload of uploads){
      const clean=cleanName(upload.name)||"Datei",prefix="ETB-"+entry.nr+" - ",ext=path.extname(clean).slice(0,30);
      const name=uniqueName(etbFolder,prefix+clean.slice(0,clean.length-path.extname(clean).length).slice(0,150-prefix.length-ext.length)+ext);
      const m=await publish(upload.path,user);
      const id=crypto.randomUUID();
      meta[etbFolder+"/"+name]={...m,etbEntryId:entry.id,etbScenarioId:entry.scenario_id,etbAttachmentId:id,etbUploadId:uploadId};
      saved.push({id,name,size:m.bytes,by:m.by,at:m.at,uploadId});
    }
    changed({path:etbFolder});return saved;
  },user,"etb-upload");
  const etbAttachmentFor=(entry,id)=>serial(async()=>{
    const match=Object.entries(meta).find(([rel,m])=>rel.startsWith(etbFolder+"/")&&m.etbEntryId===entry.id&&m.etbScenarioId===entry.scenario_id&&m.etbAttachmentId===id);
    if(!match)throw fail("ETB-Anhang nicht gefunden");
    const {fd,file}=await openVerified(match[1]);await fd.close();return {abs:file,name:path.basename(match[0])};
  });

  const addMailAttachment=(rel,{filename,content},user)=>serial(async()=>{
    const r=folder(resolveDir(rel).rel);assertWrite(user,r);
    const name=uniqueName(r,cleanName(filename)||"anhang");
    const p=logical(r,name),payloadId=crypto.randomUUID();
    await coreRead(c=>c.query("INSERT INTO public.mail_filed_payloads(id,content) VALUES($1,$2)",[payloadId,content]));
    meta[p]={...stamp(user),folder:false,payloadId,coreMail:true,bytes:content.length,sha256:crypto.createHash("sha256").update(content).digest("hex")};
    changed({path:r});return {name,path:p};
  },user,"upload");
  async function readFiledMail(m){
    const row=await coreRead(async c=>(await c.query("SELECT content FROM public.mail_filed_payloads WHERE id=$1",[m.payloadId])).rows[0]);
    if(!row)throw fail("Mail-Anhang nicht verfügbar",410);
    if(row.content.length!==m.bytes||crypto.createHash("sha256").update(row.content).digest("hex")!==m.sha256)
      throw fail("Dateiprüfsumme stimmt nicht",503);
    return row.content;
  }

  async function addFile(rel,originalName,tmpPath,user,{move=true}={}){
    const result=await serial(async()=>{
      const r=folder(resolveDir(rel).rel);assertWrite(user,r);
      const name=uniqueName(r,cleanName(originalName)||"datei-"+crypto.randomBytes(3).toString("hex"));
      const p=logical(r,name);meta[p]=await publish(tmpPath,user);changed({path:r});return {name,path:p};
    },user,"upload");
    if(move)await fsp.rm(tmpPath,{force:true}).catch(()=>{});
    return result;
  }
  const mkdir=(rel,name,user,access=null)=>serial(()=>{
    const r=folder(resolveDir(rel).rel);assertWrite(user,r);
    const clean=cleanName(name);if(!clean)throw fail("Ungültiger Ordnername",400);
    const p=logical(r,clean);if(owns(p))throw fail("Name bereits vorhanden",409);
    meta[p]=newFolder(user,ownAccess(p,desiredAccess(user,r,access)));changed({path:r});return {path:p};
  },user,"mkdir");
  const remove=(rel,user)=>serial(()=>{
    const e=resolveEntry(rel),m=item(e.rel);assertSee(user,e.rel);assertWrite(user,e.parent);
    if(m.etbAttachmentId)throw fail("ETB-Anhänge dürfen nicht gelöscht werden",409);
    if(!canManage(user,e.rel))throw fail("Nur wer die Datei angelegt hat, LtStb oder Admin darf löschen",403);
    if(m.folder&&Object.keys(meta).some(k=>k.startsWith(e.rel+"/")))throw fail("Ordner ist nicht leer",409);
    delete meta[e.rel];changed({path:e.parent});return {ok:true};
  },user,"remove");
  const rename=(rel,newName,user)=>serial(()=>{
    const e=resolveEntry(rel);item(e.rel);assertSee(user,e.rel);assertWrite(user,e.parent);
    if(!canManage(user,e.rel))throw fail("Nur wer die Datei angelegt hat, LtStb oder Admin darf umbenennen",403);
    if(e.rel===etbFolder&&Object.keys(meta).some(k=>k.startsWith(etbFolder+"/")&&meta[k].etbAttachmentId))throw fail("ETB-Ordner kann nicht umbenannt werden",409);
    const clean=cleanName(newName);if(!clean)throw fail("Ungültiger Name",400);
    const next=logical(e.parent,clean);if(owns(next))throw fail("Name bereits vorhanden",409);
    if(Object.keys(meta).some(k=>k.startsWith(e.rel+"/")&&Buffer.byteLength(next+k.slice(e.rel.length))>2000))throw fail("Dateipfad zu lang",400);
    for(const k of Object.keys(meta))if(k===e.rel||k.startsWith(e.rel+"/")){meta[next+k.slice(e.rel.length)]=meta[k];delete meta[k];}
    changed({path:e.parent});return {path:next};
  },user,"rename");
  const moveFile=(rel,targetFolder,user)=>serial(()=>{
    const e=resolveEntry(rel),m=item(e.rel),target=folder(resolveDir(targetFolder).rel);
    assertSee(user,e.rel);assertWrite(user,e.parent);assertWrite(user,target);
    if(!canManage(user,e.rel))throw fail("Nur Ersteller, LtStb oder Admin darf verschieben",403);
    if(m.folder)throw fail("Nur Dateien verschieben",400);
    if(e.parent===target)return {path:e.rel};
    if(m.etbAttachmentId)throw fail("ETB-Anhänge müssen im Ordner ETB bleiben",409);
    const next=logical(target,e.name);if(owns(next))throw fail("Name bereits vorhanden",409);
    meta[next]=m;delete meta[e.rel];changed({path:e.parent});changed({path:target});return {path:next};
  },user,"move");
  const readMailAttachments=(paths,user,maxBytes)=>serial(async()=>{
    const result=[];let remaining=maxBytes;
    for(const rel of paths){
      const e=resolveEntry(rel),m=item(e.rel);assertSee(user,e.rel);
      if(m.bytes>remaining)throw fail("Anhänge insgesamt zu groß",413);
      if(m.coreMail){
        const content=await readFiledMail(m);
        remaining-=content.length;result.push({filename:e.name,content,contentType:"application/octet-stream"});
        continue;
      }
      const {fd}=await openVerified(m);
      try{
        const content=await fd.readFile();
        if(content.length!==m.bytes||crypto.createHash("sha256").update(content).digest("hex")!==m.sha256)throw fail("Datei wurde verändert",503);
        remaining-=content.length;result.push({filename:e.name,content,contentType:"application/octet-stream"});
      }finally{await fd.close();}
    }
    return result;
  });
  const fileFor=(rel,user)=>serial(async()=>{
    const e=resolveEntry(rel),m=item(e.rel);assertSee(user,e.rel);
    if(m.coreMail)return {content:await readFiledMail(m),name:e.name,size:m.bytes};
    const {fd,file}=await openVerified(m);await fd.close();return {abs:file,name:e.name,size:m.bytes};
  });
  const setAccess=(rel,access,user)=>serial(()=>{
    const e=resolveEntry(rel),m=item(e.rel);assertSee(user,e.rel);
    if(!canManage(user,e.rel))throw fail("Freigabe ändern dürfen nur Ersteller, LtStb oder Admin",403);
    assertWrite(user,e.rel);
    if(!m.folder)throw fail("Freigabe gibt es nur für Ordner",400);
    if(isProtectedEtbPath(e.rel))throw fail("Die Freigabe der ETB-Ablage ist fest vorgegeben (S3)",409);
    const clean=ownAccess(e.rel,desiredAccess(user,e.parent,access));
    if(clean)m.access=clean;else delete m.access;
    changed({path:e.parent,aclChanged:true});return {path:e.rel,access:clean,inherited:!clean&&!!effectiveAccess(e.rel)};
  },user,"access");
  const invalidate=()=>{meta=null;committedMeta=null;};
  const canNotify=(user,rel)=>{
    if(!user||!committedMeta||typeof rel!=="string")return false;
    // The ACL helpers are synchronous; use only the last committed snapshot.
    const active=meta;
    try{meta=committedMeta;const r=resolveDir(rel).rel;return (!r||owns(r))&&canSee(user,r);}catch{return false;}finally{meta=active;}
  };
  return {listEtbAttachments,addEtbAttachments,etbAttachmentFor,list,addFile,addMailAttachment,mkdir,remove,rename,moveFile,readMailAttachments,fileFor,setAccess,invalidate,canNotify,root:ROOT};
}
