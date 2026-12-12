// SQL guard for the offline module installer. PIDs must be the two already
// identity-verified owner sessions, not values supplied by an HTTP client.
export async function verifyNoDatabaseSessions({core,config}){
  const ownPids=[core?.processID,config?.processID];
  if(ownPids.some(pid=>!Number.isSafeInteger(pid)||pid<=0)||ownPids[0]===ownPids[1])return false;
  const {rows}=await core.query(
    "SELECT NOT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[]) AND backend_type='client backend' AND NOT(pid=ANY($2::int[]))) AS idle",
    [["einfo_core","einfo_config"],ownPids]);
  return rows.length===1&&rows[0].idle===true;
}
