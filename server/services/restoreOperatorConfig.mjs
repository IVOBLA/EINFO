// Operator credentials are server-side only. Fullsetup binds the dedicated login
// to its validated local endpoint; manually configured legacy operators remain supported.
export function resolveRestoreOperator(cfg, env = process.env) {
  const user = env.EINFO_DB_RESTORE_USER;
  const password = env.EINFO_DB_RESTORE_PASSWORD;
  const conflict = message => Object.assign(new Error(message), {status:409});
  if ((user && password === undefined) || (!user && password !== undefined))
    throw conflict("Restore-Operator serverseitig vollständig konfigurieren");
  const endpoint = [env.EINFO_DB_RESTORE_HOST,env.EINFO_DB_RESTORE_PORT,env.EINFO_DB_RESTORE_DATABASE];
  if (endpoint.some(v=>v!==undefined)) {
    if (!user || endpoint.some(v=>!v) ||
        endpoint[0]!==cfg.host || endpoint[1]!==String(cfg.port) || endpoint[2]!==cfg.database)
      throw conflict("Konfigurierte Datenbank weicht vom autorisierten Restore-Operator ab; Operator serverseitig erneut einrichten.");
  }
  if(!user)throw conflict("Separater Restore-Operator erforderlich");
  return {...cfg,user,password};
}
