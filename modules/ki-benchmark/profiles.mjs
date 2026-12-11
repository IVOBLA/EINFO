// Profiles are test candidates only; never write production task settings.
export function candidateProfiles(task,baseline){
  const base=structuredClone(baseline);
  const variants=[{id:"baseline",options:base}];
  const temperature=task==="operations"||task==="start"?[0,0.02,0.1,0.2]:[0,0.1,0.2];
  for(const value of temperature)if(value!==base.temperature)variants.push({id:"temperature-"+value,options:{...base,temperature:value}});
  for(const value of [4096,8192,12288,16384])if(value!==base.num_ctx)variants.push({id:"context-"+value,options:{...base,num_ctx:value}});
  return variants;
}
