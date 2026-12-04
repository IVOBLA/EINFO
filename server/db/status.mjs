import {DATABASE_ROLES,readDatabaseBootstrap,publicDatabaseTarget} from "./registry.mjs";
import {databaseRegistry} from "./runtime.mjs";
export async function databaseStatus(){
  return Promise.all(DATABASE_ROLES.map(async role=>{
    let target;
    try{
      target=publicDatabaseTarget(readDatabaseBootstrap(process.env,[role])[role]);
      const pool=databaseRegistry[role+"Pool"];
      const {rows}=await pool.query(`SELECT current_setting('server_version') AS version,
        pg_database_size(current_database())::text AS bytes,
        (SELECT schema_version FROM einfo_meta.database_identity WHERE singleton) AS schema_version`);
      return {...target,ready:true,version:rows[0].version,bytes:rows[0].bytes,schemaVersion:rows[0].schema_version};
    }catch{return {...(target||{role,database:"einfo_"+role}),ready:false,error:"Verbindung, Identität oder Schemaversion nicht verfügbar"};}
  }));
}
