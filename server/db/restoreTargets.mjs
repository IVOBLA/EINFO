// No legacy DSN and no runtime-login fallback. Operator configuration
// is separate and endpoint-bound; never serialize a credential into a response.
import {DATABASE_ROLES,readDatabaseBootstrap} from "./registry.mjs";
const fail=(message,status=409)=>Object.assign(new Error(message),{status});
export function resolveTypedRestore(role,target,env=process.env){
  if(!DATABASE_ROLES.includes(role))throw fail("Unzulässige logische Restore-Rolle",400);
  const cfg=readDatabaseBootstrap(env,[role])[role];
  if(target!==cfg.database)throw fail("Exakter Zieldatenbankname nicht bestätigt",400);
  const p="EINFO_DB_RESTORE_"+role.toUpperCase()+"_";
  const user=env[p+"USER"],password=env[p+"PASSWORD"];
  if(!user||typeof password!=="string"||!password||! /^[a-z_][a-z0-9_]{0,62}$/.test(user)||
    env[p+"HOST"]!==cfg.host||env[p+"PORT"]!==String(cfg.port)||env[p+"DATABASE"]!==cfg.database||
    user===cfg.user||/^einfo_(core|geo|config)_(runtime|backup|chatbot|importer)$/.test(user)||password===cfg.password)
    throw fail("Separater autorisierter Restore-Operator fehlt",503);
  return {cfg,operator:{...cfg,user,password}};
}
export function typedRestoreTargets(env=process.env){
  return DATABASE_ROLES.map(role=>{
    const target="einfo_"+role;
    try{resolveTypedRestore(role,target,env);return {role,target,enabled:true};}
    catch{return {role,target,enabled:false};}
  });
}
