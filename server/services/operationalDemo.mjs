// A demonstration never changes the real lifecycle or creates a new workspace.
// The activation timestamp is the lower bound for demo-generated ETB sources.
export const demoModeActive=state=>state?.demo_started_at!=null;
export const operationalEtbAllowed=state=>Boolean(state?.scenario_id&&(state.active||demoModeActive(state)));
export const operationalClosed=state=>state?.status==="ended"&&!demoModeActive(state);
export function operationalEtbStart(state){
  if(state.active)return new Date(state.started_at).getTime();
  if(!demoModeActive(state))return NaN;
  return Math.max(new Date(state.demo_started_at).getTime(),state.ended_at?new Date(state.ended_at).getTime():0);
}


// The Core audit is committed atomically with the switch. Mirror successful
// transitions to the existing technical Config audit for administrators.
export async function recordDemoTechnicalAudit(withConfigClient,{actor,enabled,scope,correlationId}){
  await withConfigClient(client=>client.query(
    `INSERT INTO public.system_audit(actor_id,action,target_role,result,correlation_id,metadata)
      VALUES($1,$2,'core','completed',$3,$4::jsonb) ON CONFLICT(correlation_id,action,result) DO NOTHING`,
    [actor.id,enabled?"demo.enable":"demo.disable",correlationId,JSON.stringify({scenarioId:scope.id,demoMode:enabled})]));
}
