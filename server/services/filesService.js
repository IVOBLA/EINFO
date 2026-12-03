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
//   - Zusatzinfos (hochgeladen von / Rolle / Zeit) in <DATA_DIR>/files-meta.json
//   - Löschen/Umbenennen: wer hochgeladen hat, sowie LtStb, LtStbStv und Admin
//   - Dateinamen vom Benutzer werden bereinigt und nie ungeprüft als Pfad verwendet

import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";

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

export function createFilesService({ dataDir, emit = () => {}, hasRole, userById = null }) {
  const ROOT = path.join(dataDir, "files");
  const META = path.join(dataDir, "files-meta.json");
  const etbFolder="ETB";
  const etbAccess={others:"none",roles:{S3:"write"}};
  const etbOwner={id:"ETB-SYSTEM",role:"S3",displayName:"Einsatztagebuch"};
  let meta = null;
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.catch(() => {}).then(fn); chain = p.catch(() => {}); return p; };

  async function loadMeta() {
    if (meta) return meta;
    try { meta = JSON.parse(await fsp.readFile(META, "utf8")); } catch { meta = {}; }
    return meta;
  }
  async function saveMeta() {
    const tmp = `${META}.tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`; // je Schreibvorgang eigene Datei
    await fsp.writeFile(tmp, JSON.stringify(meta, null, 1));
    await fsp.rename(tmp, META);
  }

  function resolveDir(rel) {
    const segs = cleanRelPath(rel);
    if (!segs) throw Object.assign(new Error("Ungültiger Ordner"), { status: 400 });
    const abs = path.join(ROOT, ...segs);
    if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) throw Object.assign(new Error("Ungültiger Ordner"), { status: 400 });
    return { abs, rel: segs.join("/") };
  }
  function resolveEntry(rel) {
    const segs = cleanRelPath(rel);
    if (!segs?.length) throw Object.assign(new Error("Ungültiger Pfad"), { status: 400 });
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

  const ROLE_LOOKUP_VERSION = 2; // erhöhen, wenn sich die Suche ändert -> alte Fehlschläge werden neu versucht
  /** Rolle(n) eines Benutzers als Text, wie sie beim Anlegen gespeichert werden */
  const roleText = (user) => userRoleIds(user).filter((x) => x !== "Admin").join(", ") || userRoleIds(user).join(", ");

  /**
   * Ältere Ordner/Dateien ohne gespeicherte Rolle: Rolle über den Ersteller (byId) nachtragen und speichern.
   * Ohne diese Angabe funktionieren Filter "Meine"/"Rolle" und die Farbe für eigene Ordner nicht.
   */
  async function backfillRoles(dirRel, entries) {
    if (!userById) return;
    let changed = false;
    for (const e of entries) {
      const relPath = dirRel ? `${dirRel}/${e.name}` : e.name;
      const m = meta[relPath];
      // Fehlschlag-Marker mit Version: ältere Marker (vor dem Namens-Fallback, Codex #839) werden erneut versucht
      if (!m || m.role || m.byId == null || m.roleLookupFailed === ROLE_LOOKUP_VERSION) continue;
      try {
        const u = await userById(m.byId);
        if (u) { m.role = roleText(u); delete m.roleLookupFailed; }
        else m.roleLookupFailed = ROLE_LOOKUP_VERSION;   // nicht jedes Mal erneut suchen
        changed = true;
      } catch { /* später erneut */ }
    }
    if (changed) await serial(() => saveMeta()); // nacheinander mit addFile/mkdir/… (Codex #836)
  }

  async function uniqueName(dirAbs, name) {
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    let candidate = name;
    for (let i = 2; fs.existsSync(path.join(dirAbs, candidate)); i++) candidate = `${base} (${i})${ext}`;
    return candidate;
  }

  async function list(rel, user) {
    const { abs, rel: r } = resolveDir(rel);
    await fsp.mkdir(ROOT, { recursive: true });
    await loadMeta();
    assertSee(user, r);
    let entries = [];
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (e) { if (e.code === "ENOENT") throw Object.assign(new Error("Ordner nicht gefunden"), { status: 404 }); throw e; }
    await backfillRoles(r, entries);
    const folders = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const relPath = r ? `${r}/${e.name}` : e.name;
      if (!canSee(user, relPath)) continue; // eingeschränkte Ordner anderer Stabsstellen gar nicht anzeigen
      const st = await fsp.stat(path.join(abs, e.name)).catch(() => null);
      if (!st) continue;
      if (e.isDirectory()) {
        const own = relPath === etbFolder && isProtectedEtbPath(relPath) ? etbAccess : normalizeAccess(meta[relPath]?.access);
        const eff = effectiveAccess(relPath);
        folders.push({
          name: e.name, modified: st.mtime.toISOString(),
          level: levelFor(user, relPath),                 // Recht des Benutzers: read | write
          mine: isOwnFolder(user, relPath),               // von der eigenen Rolle angelegt
          createdRole: meta[relPath]?.role || "", by: meta[relPath]?.by || "",
          // Freigabe ändern: Ersteller/LtStb UND Schreibrecht im Ordner (sonst lehnt setAccess ab – Codex #837)
          canManage: !isProtectedEtbPath(relPath) && canManage(user, relPath) && canWrite(user, relPath),
          canEdit: canManage(user, relPath) && canWrite(user, r),
          access: own,                                     // eigene Freigabe (null = geerbt)
          restricted: !!eff && !(eff.others === "write" && !Object.keys(eff.roles).length),
          effective: eff ? { others: eff.others, roles: eff.roles } : null,
        });
      }
      else if (e.isFile()) {
        const m = meta[relPath] || {};
        // ETB-Anhänge gehören in die S3-Ablage, unabhängig von der
        // erfassenden Stabsstelle. Die Rolle des Uploaders bleibt für die
        // Herkunft unverändert (auch bei bereits gespeicherten Anhängen).
        const isEtbAttachment = r === etbFolder && !!m.etbAttachmentId && !!m.etbEntryId && !!m.etbScenarioId;
        const mine = isEtbAttachment
          ? userRoleIds(user).some(role => role.toLowerCase() === "s3")
          : isOwnFolder(user, relPath);
        files.push({ name: e.name, size: st.size, modified: st.mtime.toISOString(), by: m.by || "", role: m.role || "", mine,
          canManage: canManage(user, relPath) && canWrite(user, r) });
      }
    }
    folders.sort((a, b) => a.name.localeCompare(b.name, "de"));
    files.sort((a, b) => b.modified.localeCompare(a.modified));
    const acc = effectiveAccess(r);
    return {
      path: r, folders, files, level: levelFor(user, r),
      access: acc ? { others: acc.others, roles: acc.roles } : null,
      isManager: isManager(user), myRoles: userRoleIds(user),
    };
  }

  // ETB attachments are written exclusively through the journal endpoint after
  // its scenario and edit permission checks. The storage folder belongs to S3,
  // even when the originating ETB editor belongs to another authorized role.
  async function ensureEtbFolder() {
    await fsp.mkdir(ROOT,{recursive:true});
    await checkedPath("","dir");
    const folder=resolveDir(etbFolder);
    const st=await fsp.lstat(folder.abs).catch(e=>{if(e.code==="ENOENT")return null;throw e;});
    if(st) {
      await checkedPath(etbFolder,"dir");
      // Never silently expose ETB attachments in a pre-existing shared folder.
      const ownerRoles=String(meta[etbFolder]?.role||"").split(",").map(r=>r.trim().toLowerCase()).filter(Boolean);
      const protectedFolder=isProtectedEtbPath(etbFolder);
      if((!protectedFolder&&!sameAccess(normalizeAccess(meta[etbFolder]?.access),etbAccess))||
         ownerRoles.some(r=>!["s3","admin","ltstb","ltstbstv"].includes(r))||
         (!ownerRoles.length&&meta[etbFolder]?.byId!=null))
        throw Object.assign(new Error("Ordner ETB muss für S3 freigegeben und für übrige Stabsstellen gesperrt sein"),{status:409});
      // Alte, über setAccess veränderte Freigaben dauerhaft korrigieren.
      if(protectedFolder&&!sameAccess(normalizeAccess(meta[etbFolder]?.access),etbAccess)){
        const previous=meta[etbFolder];
        meta[etbFolder]={...previous,folder:true,access:etbAccess};
        try{await saveMeta();}catch(e){if(previous)meta[etbFolder]=previous;else delete meta[etbFolder];throw e;}
        emit("files:changed",{path:"",aclChanged:true});
      }
      return folder;
    }
    await fsp.mkdir(folder.abs);
    meta[etbFolder]={by:etbOwner.displayName,byId:etbOwner.id,role:"S3",at:new Date().toISOString(),folder:true,access:etbAccess};
    try{await saveMeta();}catch(e){delete meta[etbFolder];await fsp.rmdir(folder.abs).catch(()=>{});throw e;}
    emit("files:changed",{path:""});
    return folder;
  }
  async function listEtbAttachmentsLocked(entry) {
    const result=[];
    for(const [rel,m] of Object.entries(meta)){
      if(m.etbEntryId!==entry.id||m.etbScenarioId!==entry.scenario_id||!m.etbAttachmentId||!rel.startsWith(etbFolder+"/"))continue;
      try{
        const file=await checkedPath(rel,"file"),st=await fsp.stat(file.abs);
        result.push({id:m.etbAttachmentId,name:path.basename(rel),size:st.size,by:m.by||"",at:m.at||"",uploadId:m.etbUploadId});
      }catch(e){if(e.status!==404)throw e;}
    }
    return result.sort((a,b)=>a.name.localeCompare(b.name,"de"));
  }
  async function listEtbAttachments(entry){
    return serial(async()=>{await loadMeta();return listEtbAttachmentsLocked(entry);});
  }
  async function addEtbAttachments(entry,uploads,user,uploadId){
    return serial(async()=>{
      await loadMeta();
      const existing=(await listEtbAttachmentsLocked(entry)).filter(f=>f.uploadId===uploadId);
      if(existing.length){
        if(existing.length!==uploads.length)throw Object.assign(new Error("Upload-ID bereits verwendet"),{status:409});
        return existing; // retry after a lost response must never duplicate files
      }
      const folder=await ensureEtbFolder(),saved=[];
      try{
        for(const upload of uploads){
          const clean=cleanName(upload.name)||"Datei";
          const prefix="ETB-"+entry.nr+" - ",ext=path.extname(clean).slice(0,30);
          const name=await uniqueName(folder.abs,prefix+clean.slice(0,clean.length-path.extname(clean).length).slice(0,150-prefix.length-ext.length)+ext);
          const rel=etbFolder+"/"+name,dest=path.join(folder.abs,name);
          await fsp.copyFile(upload.path,dest,fs.constants.COPYFILE_EXCL);
          const attachmentId=crypto.randomUUID();
          saved.push({rel,dest,id:attachmentId,name,size:upload.size,by:user?.displayName||user?.username||"",at:new Date().toISOString(),uploadId});
          meta[rel]={by:saved.at(-1).by,byId:user?.id??user?.username??null,role:roleText(user),at:saved.at(-1).at,
            etbEntryId:entry.id,etbScenarioId:entry.scenario_id,etbAttachmentId:attachmentId,etbUploadId:uploadId};
        }
        await saveMeta();
      }catch(e){
        for(const file of saved){delete meta[file.rel];await fsp.rm(file.dest,{force:true}).catch(()=>{});}
        throw e;
      }
      emit("files:changed",{path:etbFolder});
      return saved.map(({rel,dest,...file})=>file);
    });
  }
  async function etbAttachmentFor(entry,id){
    return serial(async()=>{
      await loadMeta();
      const match=Object.entries(meta).find(([rel,m])=>rel.startsWith(etbFolder+"/")&&m.etbEntryId===entry.id&&m.etbScenarioId===entry.scenario_id&&m.etbAttachmentId===id);
      if(!match)throw Object.assign(new Error("ETB-Anhang nicht gefunden"),{status:404});
      const file=await checkedPath(match[0],"file");
      return {abs:file.abs,name:path.basename(file.rel)};
    });
  }

  /** Datei aus einer temporären Datei übernehmen (Upload, Mail-Anhang) */
  async function addFile(rel, originalName, tmpPath, user, { move = true } = {}) {
    return serial(async () => {
      const { abs, rel: r } = resolveDir(rel);
      if (!fs.existsSync(abs)) throw Object.assign(new Error("Ordner nicht gefunden"), { status: 404 });
      await loadMeta();
      assertWrite(user, r);
      const clean = cleanName(originalName) || `datei-${crypto.randomBytes(3).toString("hex")}`;
      const name = await uniqueName(abs, clean);
      const dest = path.join(abs, name);
      if (move) {
        try { await fsp.rename(tmpPath, dest); } catch { await fsp.copyFile(tmpPath, dest); await fsp.rm(tmpPath, { force: true }); }
      } else {
        await fsp.copyFile(tmpPath, dest);
      }
      await loadMeta();
      const relPath = r ? `${r}/${name}` : name;
      meta[relPath] = {
        by: user?.displayName || user?.username || "", byId: user?.id ?? user?.username ?? null,
        role: roleText(user),
        at: new Date().toISOString(),
      };
      await saveMeta();
      emit("files:changed", { path: r });
      return { name, path: relPath };
    });
  }

  /** access: null = wie übergeordneter Ordner, sonst { others, roles } (alte Form: Liste von Rollen-IDs) */
  async function mkdir(rel, name, user, access = null) {
    return serial(async () => {
      const { abs, rel: r } = resolveDir(rel);
      await loadMeta();
      assertWrite(user, r);
      const clean = cleanName(name);
      if (!clean) throw Object.assign(new Error("Ungültiger Ordnername"), { status: 400 });
      const dest = path.join(abs, clean);
      if (fs.existsSync(dest)) throw Object.assign(new Error("Name bereits vorhanden"), { status: 409 });
      await fsp.mkdir(dest, { recursive: true });
      await loadMeta();
      const relPath = r ? `${r}/${clean}` : clean;
      const acc = ownAccess(relPath, desiredAccess(user, r, access));
      meta[relPath] = {
        by: user?.displayName || user?.username || "", byId: user?.id ?? user?.username ?? null, at: new Date().toISOString(), folder: true,
        role: roleText(user), // anlegende Rolle(n)
        ...(acc ? { access: acc } : {}),
      };
      await saveMeta();
      emit("files:changed", { path: r });
      return { path: relPath };
    });
  }

  async function remove(rel, user) {
    return serial(async () => {
      const e = resolveEntry(rel);
      await loadMeta();
      assertSee(user, e.rel);
      assertWrite(user, e.parent);
      if (meta[e.rel]?.etbAttachmentId) throw Object.assign(new Error("ETB-Anhänge dürfen nicht gelöscht werden"),{status:409});
      if (!canManage(user, e.rel)) throw Object.assign(new Error("Nur wer die Datei angelegt hat, LtStb oder Admin darf löschen"), { status: 403 });
      const st = await fsp.stat(e.abs).catch(() => null);
      if (!st) throw Object.assign(new Error("Nicht gefunden"), { status: 404 });
      if (st.isDirectory() && (await fsp.readdir(e.abs)).some((n) => !n.startsWith("."))) {
        throw Object.assign(new Error("Ordner ist nicht leer"), { status: 409 });
      }
      await fsp.rm(e.abs, { recursive: true, force: true });
      for (const k of Object.keys(meta)) if (k === e.rel || k.startsWith(`${e.rel}/`)) delete meta[k];
      await saveMeta();
      emit("files:changed", { path: e.parent });
      return { ok: true };
    });
  }

  async function rename(rel, newName, user) {
    return serial(async () => {
      const e = resolveEntry(rel);
      await loadMeta();
      assertSee(user, e.rel);
      assertWrite(user, e.parent);
      if (!canManage(user, e.rel)) throw Object.assign(new Error("Nur wer die Datei angelegt hat, LtStb oder Admin darf umbenennen"), { status: 403 });
      if(e.rel==="ETB"&&Object.keys(meta).some(k=>k.startsWith("ETB/")&&meta[k].etbAttachmentId))throw Object.assign(new Error("ETB-Ordner kann nicht umbenannt werden"),{status:409});
      const clean = cleanName(newName);
      if (!clean) throw Object.assign(new Error("Ungültiger Name"), { status: 400 });
      const dest = path.join(path.dirname(e.abs), clean);
      if (fs.existsSync(dest)) throw Object.assign(new Error("Name bereits vorhanden"), { status: 409 });
      if (!fs.existsSync(e.abs)) throw Object.assign(new Error("Nicht gefunden"), { status: 404 });
      await fsp.rename(e.abs, dest);
      const newRel = e.parent ? `${e.parent}/${clean}` : clean;
      for (const k of Object.keys(meta)) {
        if (k === e.rel) { meta[newRel] = meta[k]; delete meta[k]; }
        else if (k.startsWith(`${e.rel}/`)) { meta[newRel + k.slice(e.rel.length)] = meta[k]; delete meta[k]; }
      }
      await saveMeta();
      emit("files:changed", { path: e.parent });
      return { path: newRel };
    });
  }

  // Neue Verschiebe- und Mail-Pfade folgen keinen symbolischen Links.
  async function checkedPath(rel, kind) {
    const d = resolveDir(rel);
    let abs = ROOT;
    const parts = [ROOT, ...d.rel.split("/").filter(Boolean)];
    for (let i = 0; i < parts.length; i++) {
      if (i) abs = path.join(abs, parts[i]);
      const st = await fsp.lstat(abs).catch(e => { if (e.code === "ENOENT") throw Object.assign(new Error("Datei oder Ordner nicht gefunden"), {status:404}); throw e; });
      if (st.isSymbolicLink() || (i === parts.length - 1 && kind === "file" ? !st.isFile() : !st.isDirectory()))
        throw Object.assign(new Error("Unzulässiger Datei- oder Ordnerpfad"), {status:400});
    }
    return d;
  }

  async function moveFile(rel, targetFolder, user) {
    return serial(async () => {
      const e = resolveEntry(rel);
      const target = resolveDir(targetFolder);
      await loadMeta();
      assertSee(user, e.rel);
      assertWrite(user, e.parent);
      assertWrite(user, target.rel);
      if (!canManage(user, e.rel)) throw Object.assign(new Error("Nur Ersteller, LtStb oder Admin darf verschieben"), {status:403});
      await checkedPath(e.rel, "file");
      await checkedPath(target.rel, "dir");
      if (e.parent === target.rel) return {path:e.rel};
      if(meta[e.rel]?.etbAttachmentId)throw Object.assign(new Error("ETB-Anhänge müssen im Ordner ETB bleiben"),{status:409});
      const next = target.rel ? target.rel + "/" + e.name : e.name;
      const dest = path.join(target.abs, e.name);
      const exists = await fsp.lstat(dest).then(() => true, err => { if (err.code === "ENOENT") return false; throw err; });
      if (exists || Object.hasOwn(meta,next)) throw Object.assign(new Error("Name bereits vorhanden"), {status:409});
      // Hardlink + unlink verhindert auch bei gleichzeitiger externer Anlage das Überschreiben.
      await fsp.link(e.abs,dest).catch(err => { if (err.code === "EEXIST") throw Object.assign(new Error("Name bereits vorhanden"),{status:409}); throw err; });
      const old = meta[e.rel];
      try {
        if (old !== undefined) { meta[next] = old; delete meta[e.rel]; }
        await saveMeta();
      } catch (err) {
        if (old !== undefined) meta[e.rel] = old;
        delete meta[next];
        await fsp.unlink(dest).catch(() => {});
        throw err;
      }
      try { await fsp.unlink(e.abs); }
      catch (err) {
        // Original blieb erhalten: Metadaten und neu angelegten Link zurücksetzen.
        if (old !== undefined) meta[e.rel] = old;
        delete meta[next];
        await saveMeta();
        await fsp.unlink(dest);
        throw err;
      }
      emit("files:changed", {path:e.parent});
      emit("files:changed", {path:target.rel});
      return {path:next};
    });
  }

  // Snapshot unter derselben Sperre wie Verschieben/Umbenennen/Löschen.
  async function readMailAttachments(paths, user, maxBytes) {
    return serial(async () => {
      await loadMeta();
      let remaining = maxBytes;
      const result = [];
      for (const rel of paths) {
        const e = resolveEntry(rel);
        assertSee(user,e.rel);
        await checkedPath(e.rel,"file");
        const fd = await fsp.open(e.abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        try {
          const st = await fd.stat();
          if (!st.isFile()) throw Object.assign(new Error("Keine reguläre Datei"),{status:400});
          if (st.size > remaining) throw Object.assign(new Error("Anhänge insgesamt zu groß"),{status:413});
          const content = Buffer.alloc(st.size);
          let offset = 0;
          while (offset < content.length) {
            const {bytesRead} = await fd.read(content,offset,content.length-offset,offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          const after = await fd.stat();
          if (offset !== st.size || after.size !== st.size || after.mtimeMs !== st.mtimeMs)
            throw Object.assign(new Error("Datei wurde verändert. Bitte erneut auswählen."),{status:409});
          remaining -= content.length;
          result.push({filename:e.name, content, contentType:"application/octet-stream"});
        } finally { await fd.close(); }
      }
      return result;
    });
  }

  async function fileFor(rel, user) {
    const e = resolveEntry(rel);
    await loadMeta();
    assertSee(user, e.rel);
    const st = fs.statSync(e.abs, { throwIfNoEntry: false });
    if (!st?.isFile()) throw Object.assign(new Error("Datei nicht gefunden"), { status: 404 });
    return { abs: e.abs, name: e.name, size: st.size };
  }

  /** z. B. nach einer Rücksicherung: Zusatzinfos neu von der Platte lesen */
  const invalidate = () => { meta = null; };

  /** Freigabe eines Ordners ändern (Ersteller, LtStb, LtStbStv, Admin); null/leer = wie übergeordneter Ordner */
  async function setAccess(rel, access, user) {
    return serial(async () => {
      const e = resolveEntry(rel);
      await loadMeta();
      assertSee(user, e.rel);
      if (!canManage(user, e.rel)) throw Object.assign(new Error("Freigabe ändern dürfen nur Ersteller, LtStb oder Admin"), { status: 403 });
      assertWrite(user, e.rel); // Ersteller mit nur Leserecht darf sich nicht selbst wieder Schreibrecht geben (Codex #835)
      const st = await fsp.stat(e.abs).catch(() => null);
      if (!st?.isDirectory()) throw Object.assign(new Error("Freigabe gibt es nur für Ordner"), { status: 400 });
      if (isProtectedEtbPath(e.rel)) throw Object.assign(new Error("Die Freigabe der ETB-Ablage ist fest vorgegeben (S3)"), { status: 409 });
      const clean = ownAccess(e.rel, desiredAccess(user, e.parent, access));
      meta[e.rel] = { ...(meta[e.rel] || {}), folder: true };
      if (clean) meta[e.rel].access = clean; else delete meta[e.rel].access;
      await saveMeta();
      emit("files:changed", { path: e.parent, aclChanged: true });
      return { path: e.rel, access: clean, inherited: !clean && !!effectiveAccess(e.rel) };
    });
  }

  // Eventpfade unterliegen denselben Rechten wie die HTTP-Liste; unbekannter Cache = kein Versand.
  const canNotify = (user, rel) => {
    if (!user || !meta || typeof rel !== "string") return false;
    try { return canSee(user, resolveDir(rel).rel); } catch { return false; }
  };
  return { listEtbAttachments, addEtbAttachments, etbAttachmentFor, list, addFile, mkdir, remove, rename, moveFile, readMailAttachments, fileFor, setAccess, invalidate, canNotify, root: ROOT };
}
