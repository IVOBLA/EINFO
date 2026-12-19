// Exclude only the identity-verified owner sessions of this offline command.
// Prepared transactions can outlive their connection and are also blockers.
export async function verifyNoDatabaseSessions({core,config,geo}){
  const databases=["einfo_core","einfo_config"],ownPids=[core?.processID,config?.processID];
  if(geo!==undefined){databases.push("einfo_geo");ownPids.push(geo?.processID);}
  if(ownPids.some(pid=>!Number.isSafeInteger(pid)||pid<=0)||new Set(ownPids).size!==ownPids.length)return false;
  const {rows}=await core.query(
    `WITH refreshed AS MATERIALIZED (SELECT pg_stat_clear_snapshot())
     SELECT NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[]) AND backend_type='client backend' AND NOT(pid=ANY($2::int[])))
      AND NOT EXISTS(SELECT 1 FROM pg_prepared_xacts WHERE database=ANY($1::text[])) AS idle FROM refreshed`,
    [databases,ownPids]);
  return rows.length===1&&rows[0].idle===true;
}

export async function verifyReleasedDatabases({core,config,geo}){
  for(const db of [core,config,geo]){
    const {rows}=await db.query("SELECT lease_id IS NULL AND baseline IS NULL AS idle FROM einfo_meta.maintenance_gate WHERE singleton");
    if(rows.length!==1||rows[0].idle!==true)throw Error("Offene Datenbanksperre");
  }
}
