import fs from "node:fs/promises";
import path from "node:path";

export const NGINX_DIAGNOSTIC_DIR = "/var/log/einfo-nginx";
export async function collectTechnicalLogFiles(logDirs,{dataDir,nginxDir=NGINX_DIAGNOSTIC_DIR}={}) {
  const files=[], names=new Map(), roots=new Set();
  async function add(abs,rel) {
    try {
      if(!(await fs.lstat(abs)).isFile())return;
      await fs.access(abs,4);
      files.push({abs,rel});
    } catch {}
  }
  for(const dir of logDirs) {
    if(!dir)continue;
    const root=path.resolve(dir);
    if(roots.has(root))continue;
    roots.add(root);
    try { if(!(await fs.lstat(root)).isDirectory())continue; } catch { continue; }
    const base=path.basename(root);
    const count=(names.get(base)||0)+1;names.set(base,count);
    const prefix=count===1?base:base+"_"+count;
    async function walk(current,relative="") {
      const entries=await fs.readdir(current,{withFileTypes:true}).catch(()=>[]);
      for(const e of entries) {
        const abs=path.join(current,e.name), rel=path.join(relative,e.name);
        if(e.isDirectory())await walk(abs,rel);
        else if(e.isFile())await add(abs,path.posix.join(prefix,...rel.split(path.sep)));
      }
    }
    await walk(root);
  }
  // Root-owned nginx directory: only the explicitly generated diagnostics, not
  // general nginx logs, other domains, private config or arbitrary files.
  try {
    if((await fs.lstat(nginxDir)).isDirectory()) {
      for(const e of await fs.readdir(nginxDir)) {
        if(/^restore\.log(?:\.[1-4](?:\.gz)?)?$/.test(e))
          await add(path.join(nginxDir,e),"nginx/"+e);
      }
    }
  } catch {}
  if(dataDir)await add(path.join(dataDir,"Log.txt"),"legacy/Log.txt");
  return files;
}
export function technicalLogManifest(files) {
  const names=files.map(f=>f.rel);
  const expected=["server.log","wms.log","BACKUP.log","POSTGRES_RESTORE.log","MAIL.log","WMS_TILES.log","chatbot.log","nginx/restore.log"];
  return {createdAt:new Date().toISOString(), note:"Nicht vorhandene Quellen können deaktiviert sein oder noch keine Ereignisse enthalten. Rohdaten der Systemjournale sind nicht Teil dieses Downloads.",
    sources:Object.fromEntries(expected.map(name=>[name,names.some(f=>name.includes("/")?f===name:f.split("/").at(-1)===name)])),
    files:names};
}
