import fs from "node:fs/promises";
import pg from "pg";
import {resolveTypedRestore} from "../db/restoreTargets.mjs";
import {verifyDatabaseIdentity,DATABASE_ROLES} from "../db/registry.mjs";
const allowed=new Set(DATABASE_ROLES.flatMap(role=>["USER","PASSWORD","HOST","PORT","DATABASE"].map(k=>"EINFO_DB_RESTORE_"+role.toUpperCase()+"_"+k)));
try{
  const file=process.argv[2],env={...process.env},seen=new Set();
  const st=await fs.lstat(file);
  if(!st.isFile()||st.isSymbolicLink()||st.uid!==0||(st.mode&0o777)!==0o600)throw Error("Datei nicht geschützt");
  for(const line of (await fs.readFile(file,"utf8")).split(/\r?\n/)){
    if(!line||line.startsWith("#"))continue;
    const i=line.indexOf("="),k=line.slice(0,i),v=line.slice(i+1);
    if(i<=0||!allowed.has(k)||seen.has(k)||!v||!/^[A-Za-z0-9_./:@+=-]+$/.test(v))throw Error("Unerlaubte Konfiguration");
    seen.add(k);env[k]=v;
  }
  if(seen.size!==allowed.size)throw Error("Unvollständige Konfiguration");
  for(const role of DATABASE_ROLES){
    const {cfg,operator}=resolveTypedRestore(role,"einfo_"+role,env);
    const db=new pg.Client({host:cfg.host,port:cfg.port,database:cfg.database,user:operator.user,password:operator.password,ssl:cfg.sslMode==="disabled"?false:{rejectUnauthorized:true},connectionTimeoutMillis:5000,query_timeout:5000});
    try{
      await db.connect();await verifyDatabaseIdentity(db,cfg);
      const rights=(await db.query(`SELECT (r.rolsuper OR r.rolcreatedb) AS can_create,(r.rolsuper OR pg_has_role(current_user,d.datdba,'USAGE')) AS can_own,r.rolsuper
         FROM pg_roles r CROSS JOIN pg_database d WHERE r.rolname=current_user AND d.datname=current_database()`)).rows[0];
      if(!rights?.can_create||!rights.can_own||role==="geo"&&!rights.rolsuper)throw Error("Restore-Berechtigungen fehlen");
    }finally{await db.end();}
  }
  // No secrets to stdout. Activation is performed by the root wrapper only.
  console.log("Drei feste Restore-Ziele und getrennte bestehende Operatorrechte geprüft.");
}catch{console.error("Restore-Operator nicht freigegeben: geschützte Konfiguration, Zielidentität und bestehende Rechte prüfen.");process.exitCode=1;}
