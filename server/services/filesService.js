// server/services/filesService.js
//
// Zentrale Dateiablage: alle angemeldeten Rollen sehen alle Dokumente (Wunsch aus dem Testlauf ESAS v1.4).
//   - Ablage unter <DATA_DIR>/files/ (Teil der automatischen Sicherung), Ordner verschachtelbar
//   - Zusatzinfos (hochgeladen von / Rolle / Zeit) in <DATA_DIR>/files-meta.json
//   - Löschen/Umbenennen: wer hochgeladen hat, sowie LtStb, LtStbStv und Admin
//   - Dateinamen vom Benutzer werden bereinigt und nie ungeprüft als Pfad verwendet

import crypto from "crypto";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";

export const MANAGER_ROLES = ["Admin", "LtStb", "LtStbStv"];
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

export function createFilesService({ dataDir, emit = () => {}, hasRole }) {
  const ROOT = path.join(dataDir, "files");
  const META = path.join(dataDir, "files-meta.json");
  let meta = null;
  let chain = Promise.resolve();
  const serial = (fn) => { const p = chain.catch(() => {}).then(fn); chain = p.catch(() => {}); return p; };

  async function loadMeta() {
    if (meta) return meta;
    try { meta = JSON.parse(await fsp.readFile(META, "utf8")); } catch { meta = {}; }
    return meta;
  }
  async function saveMeta() {
    const tmp = `${META}.tmp-${process.pid}`;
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

  const canManage = (user, relPath) => {
    if (MANAGER_ROLES.some((r) => hasRole(user, r))) return true;
    const m = meta?.[relPath];
    return !!m && !!user && String(m.byId) === String(user.id ?? user.username);
  };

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
    let entries = [];
    try { entries = await fsp.readdir(abs, { withFileTypes: true }); }
    catch (e) { if (e.code === "ENOENT") throw Object.assign(new Error("Ordner nicht gefunden"), { status: 404 }); throw e; }
    const folders = [];
    const files = [];
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const relPath = r ? `${r}/${e.name}` : e.name;
      const st = await fsp.stat(path.join(abs, e.name)).catch(() => null);
      if (!st) continue;
      if (e.isDirectory()) folders.push({ name: e.name, modified: st.mtime.toISOString(), canManage: canManage(user, relPath) });
      else if (e.isFile()) {
        const m = meta[relPath] || {};
        files.push({ name: e.name, size: st.size, modified: st.mtime.toISOString(), by: m.by || "", role: m.role || "", canManage: canManage(user, relPath) });
      }
    }
    folders.sort((a, b) => a.name.localeCompare(b.name, "de"));
    files.sort((a, b) => b.modified.localeCompare(a.modified));
    return { path: r, folders, files };
  }

  /** Datei aus einer temporären Datei übernehmen (Upload, Mail-Anhang) */
  async function addFile(rel, originalName, tmpPath, user, { move = true } = {}) {
    return serial(async () => {
      const { abs, rel: r } = resolveDir(rel);
      if (!fs.existsSync(abs)) throw Object.assign(new Error("Ordner nicht gefunden"), { status: 404 });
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
        role: Array.isArray(user?.roles) ? user.roles.map((x) => (typeof x === "string" ? x : x?.id)).filter(Boolean).join(", ") : (user?.role || ""),
        at: new Date().toISOString(),
      };
      await saveMeta();
      emit("files:changed", { path: r });
      return { name, path: relPath };
    });
  }

  async function mkdir(rel, name, user) {
    return serial(async () => {
      const { abs, rel: r } = resolveDir(rel);
      const clean = cleanName(name);
      if (!clean) throw Object.assign(new Error("Ungültiger Ordnername"), { status: 400 });
      const dest = path.join(abs, clean);
      if (fs.existsSync(dest)) throw Object.assign(new Error("Name bereits vorhanden"), { status: 409 });
      await fsp.mkdir(dest, { recursive: true });
      await loadMeta();
      const relPath = r ? `${r}/${clean}` : clean;
      meta[relPath] = { by: user?.displayName || user?.username || "", byId: user?.id ?? user?.username ?? null, at: new Date().toISOString(), folder: true };
      await saveMeta();
      emit("files:changed", { path: r });
      return { path: relPath };
    });
  }

  async function remove(rel, user) {
    return serial(async () => {
      const e = resolveEntry(rel);
      await loadMeta();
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
      if (!canManage(user, e.rel)) throw Object.assign(new Error("Nur wer die Datei angelegt hat, LtStb oder Admin darf umbenennen"), { status: 403 });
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

  function fileFor(rel) {
    const e = resolveEntry(rel);
    const st = fs.statSync(e.abs, { throwIfNoEntry: false });
    if (!st?.isFile()) throw Object.assign(new Error("Datei nicht gefunden"), { status: 404 });
    return { abs: e.abs, name: e.name, size: st.size };
  }

  return { list, addFile, mkdir, remove, rename, fileFor, root: ROOT };
}
