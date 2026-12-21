// Fixed starting state for Hochwasserübung and ScenarioPack (work order 3.3).
// It is created only inside each rolled-back probe transaction: no incidents,
// no protocol, no tasks, no online roles (every Stabsstelle is simulated).
// Change the version whenever this definition or its meaning changes; runs
// with different versions or digests are never comparable.
export const FICTIONAL_BASE=Object.freeze({
  version:"leer-2026-12-21.1",
  scope:Object.freeze({id:"ki-benchmark-fiktiv",generation:null}),
  title:"KI-Benchmark – fiktiver Arbeitsbereich",
  stab:"KI-Benchmark",
  onlineRoles:Object.freeze([])
});
const hash=/^[a-f0-9]{64}$/;
export function validBaseProof(value){
  return !!value&&typeof value==="object"&&value.version===FICTIONAL_BASE.version&&hash.test(value.digest??"")&&
    Object.keys(value).length===2;
}
