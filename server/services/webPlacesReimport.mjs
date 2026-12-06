// Separate, manually authorized partial reimport. Never a full Geo restore.
// A trusted dump is staged in an isolated database; only validated rows are
// merged into the designated Geo table. Existing confirmed places stay intact.
import fs from "node:fs/promises";
import {createReadStream,createWriteStream,constants} from "node:fs";
import {pipeline} from "node:stream/promises";
import {createHash,randomUUID} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import pg from "pg";
import {resolveTypedRestore} from "../db/restoreTargets.mjs";
import {verifyDatabaseIdentity} from "../db/registry.mjs";
import {readBackupStabStatus as readStabStatus} from "./backupPressure.mjs";
const run=promisify(execFile);
const fail=(msg,status=409)=>Object.assign(new Error(msg),{status});
const fields=["name","category_norm","street","housenumber","postcode","city","address_full","municipality","lat","lon","geocoder","source_url","source_title","confirmed_by","created_at","updated_at"];
// One parameterized multi-row INSERT per 250-row batch (16 x 250 = 4000
// parameters) instead of one statement per row. Same columns, same geometry
// expression (lon,lat), same ON CONFLICT DO NOTHING semantics.
const LAT=fields.indexOf("lat"),LON=fields.indexOf("lon");
export function webPlacesInsert(rows){
  const values=[],tuples=[];
  for(const row of rows){
    const base=values.length;
    for(const f of fields)values.push(row[f]);
    const p=i=>"$"+(base+i+1);
    tuples.push("("+fields.map((_,i)=>p(i)).join(",")+",public.ST_SetSRID(public.ST_MakePoint("+p(LON)+","+p(LAT)+"),4326))");
  }
  return ["INSERT INTO einfo_local.web_places("+fields.join(",")+",geom) VALUES"+tuples.join(",")+" ON CONFLICT DO NOTHING",values];
}
export function selectWebPlacesData(toc){
  const data=toc.split(/\r?\n/).filter(line=>/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA\s/.test(line));
  if(data.length!==1||!/^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA einfo_local web_places [a-zA-Z_][a-zA-Z0-9_]*\s*$/.test(data[0])||
    /\b(?:DATABASE|FUNCTION|PROCEDURE|EVENT TRIGGER|SERVER|FOREIGN TABLE)\s/m.test(toc))
    throw fail("Kein ausschließlich bestätigte Web-Orte enthaltender Dump",400);
  return data[0]+"\n";
}
export async function reimportWebPlaces({file,sha256,confirmed,trusted,dataDir,env=process.env,readStatus=readStabStatus}){
  if(confirmed!==true||trusted!==true||!/^[a-f0-9]{64}$/.test(sha256||"")||!dataDir)throw fail("Wartungs-, Vertrauens- und Prüfsummenbestätigung erforderlich",400);
  if((await readStatus(dataDir)).active!==false)throw fail("Stabsbetrieb hat Vorrang");
  const {cfg,operator}=resolveTypedRestore("geo","einfo_geo",env);
  const location=path.resolve(file),st=await fs.lstat(location);
  if(!st.isFile()||st.isSymbolicLink()||st.size<5||st.size>2*1024**3)throw fail("Ungültige Teilsicherung",400);
  const tool=env.EINFO_PG_BIN_DIR?path.join(env.EINFO_PG_BIN_DIR,"pg_restore"):"pg_restore";
  const cleanEnv={PATH:env.PATH,PGPASSWORD:operator.password,PGPASSFILE:"/dev/null",PGCONNECT_TIMEOUT:"5",PGSSLMODE:cfg.sslMode==="disabled"?"disable":"verify-full"};
  const backupRoot=path.join(path.resolve(dataDir),"backups");
  await fs.mkdir(backupRoot,{recursive:true,mode:0o700});
  const rootStat=await fs.lstat(backupRoot);
  if(!rootStat.isDirectory()||rootStat.isSymbolicLink()||(rootStat.mode&0o077))throw fail("Geschützter Sicherungspfad fehlt",503);
  const dir=await fs.mkdtemp(path.join(backupRoot,".webplaces-"));
  const stage="einfo_webplaces_stage_"+randomUUID().replaceAll("-","");
  const connect=async database=>{
    const db=new pg.Client({host:cfg.host,port:cfg.port,database,user:operator.user,password:operator.password,ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:120000});
    await db.connect();return db;
  };
  let admin,source,dest,created=false,transaction=false;
  try{
    const stat=await fs.statfs(dir);
    if([0x01021994,0x858458f6].includes(Number(stat.type)>>>0)||Number(stat.bavail)*Number(stat.bsize)<st.size+512*1024**2)throw fail("Persistenter Staging-Speicher fehlt",503);
    const copied=path.join(dir,"trusted.dump");
    const handle=await fs.open(location,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{const current=await handle.stat();if(!current.isFile()||current.size!==st.size)throw fail("Teilsicherung verändert",400);
      await pipeline(handle.createReadStream({autoClose:false}),createWriteStream(copied,{flags:"wx",mode:0o600}));
    }finally{await handle.close();}
    const hash=createHash("sha256");for await(const b of createReadStream(copied))hash.update(b);
    if(hash.digest("hex")!==sha256)throw fail("Prüfsumme stimmt nicht",400);
    const {stdout:toc}=await run(tool,["--list",copied],{env:cleanEnv,timeout:60000,maxBuffer:8*1024**2});
    const selection=selectWebPlacesData(toc);
    const list=path.join(dir,"toc.list");await fs.writeFile(list,selection,{mode:0o600});
    admin=await connect("postgres");dest=await connect(cfg.database);await verifyDatabaseIdentity(dest,cfg);
    const sessions=await dest.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' AND pid<>pg_backend_pid()");
    if(sessions.rows[0].n)throw fail("Externe Geo-Verbindungen vorhanden");
    await admin.query('CREATE DATABASE "'+stage+'" TEMPLATE template0');created=true;
    source=await connect(stage);
    const ddl=await fs.readFile(new URL("../db/migrations/geo-001.sql",import.meta.url),"utf8");
    await source.query(ddl);
    await run(tool,["--host",cfg.host,"--port",String(cfg.port),"--username",operator.user,"--dbname",stage,"--no-password","--data-only","--single-transaction","--exit-on-error","--use-list",list,copied],{env:cleanEnv,timeout:600000,maxBuffer:8192});
    const n=(await source.query("SELECT count(*)::int AS n FROM einfo_local.web_places")).rows[0].n;
    if(n>1000000)throw fail("Zu viele Web-Orte");
    const invalid=(await source.query(`SELECT count(*)::int AS n FROM einfo_local.web_places WHERE id<=0 OR btrim(street)='' OR confirmed_by IS NULL OR btrim(confirmed_by)='' OR NOT public.ST_IsValid(geom)
      OR public.ST_SRID(geom)<>4326 OR abs(public.ST_X(geom)-lon)>1e-9 OR abs(public.ST_Y(geom)-lat)>1e-9`)).rows[0].n;
    if(invalid)throw fail("Ungültige oder unbestätigte Web-Orte");
    if((await readStatus(dataDir)).active!==false)throw fail("Stabsbetrieb hat Vorrang");
    await dest.query("BEGIN");transaction=true;
    await dest.query("SET LOCAL lock_timeout='1000ms'");
    await dest.query("LOCK TABLE einfo_local.web_places IN SHARE ROW EXCLUSIVE MODE");
    let inserted=0,cursor="0";
    for(;;){
      const batch=(await source.query("SELECT id,"+fields.join(",")+" FROM einfo_local.web_places WHERE id>$1 ORDER BY id LIMIT 250",[cursor])).rows;
      if(!batch.length)break;
      inserted+=(await dest.query(...webPlacesInsert(batch))).rowCount;
      cursor=batch.at(-1).id;
    }
    if((await readStatus(dataDir)).active!==false)throw fail("Stabsbetrieb hat Vorrang");
    await dest.query("COMMIT");transaction=false;
    return {ok:true,target:"webplaces",sourceRows:n,inserted,existing:n-inserted};
  }finally{
    if(transaction)await dest?.query("ROLLBACK").catch(()=>{});
    await dest?.end();await source?.end();
    try{if(created)await admin.query('DROP DATABASE "'+stage+'"');}finally{await admin?.end();await fs.rm(dir,{recursive:true,force:true});}
  }
}
