// Test-only fixtures for an explicit, persisted activation generation.
// A scenario file alone is deliberately insufficient.
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setStabStatus } from "../../utils/stabStatus.mjs";
import { clearPendingStabStart } from "../../utils/stabStartTransition.mjs";

export async function prepareStart(dir,scenarioId,actor,startedAt=new Date(Date.now()-10000).toISOString()){
  await fs.mkdir(path.join(dir,"conf"),{recursive:true});
  await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId}));
  await fs.writeFile(path.join(dir,"conf","stab_start_pending.json"),JSON.stringify({
    config:{scenarioId},actor,payload:{id:randomUUID()},phase:"logged",startedAt,
  }));
}
export async function activateFixture(dir,scenarioId,row,startedAt=row.request_payload.lifecycleStartedAt){
  await setStabStatus(dir,true,{scenarioId,generation:row.id,startedAt});
  await clearPendingStabStart(dir);
}
export async function activeFixture(dir,scenarioId,start=Date.now()-20000){
  const startedAt=new Date(start).toISOString();
  const row={id:randomUUID(),scenario_id:scenarioId,lifecycle_key:"start",request_payload:{lifecycleStartedAt:startedAt},registered_at:startedAt};
  await fs.writeFile(path.join(dir,"scenario_config.json"),JSON.stringify({scenarioId}));
  await activateFixture(dir,scenarioId,row,startedAt);
  return row;
}
export const isLifecycleQuery=sql=>sql.includes("lifecycle_key IN ('start','end')");
