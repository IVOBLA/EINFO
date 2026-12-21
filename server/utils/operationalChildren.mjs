// The runner's "killed" flag only confirms signal delivery. Retain the
// individual child until close, even if a stop timeout clears its runner.
import {spawn} from "node:child_process";
export function createOperationalChildren(launch=spawn){
  const children=new Set();
  let gate=null,preparing=0;
  function configure(value){
    if(gate||typeof value?.active!=="boolean")throw Error("Ungültige Prozessverriegelung");
    gate=value;
  }
  function check(){
    if(gate?.active)throw Object.assign(Error("Prozessstart während Wartung gesperrt"),{status:409});
  }
  async function prepare(work){
    check();
    preparing++;
    try{return await work();}finally{preparing--;}
  }
  function start(...args){
    // Recheck synchronously after any configuration read or lock cleanup.
    check();
    const child=launch(...args);
    children.add(child);
    child.once("close",()=>children.delete(child));
    return child;
  }
  function status(){return {running:children.size>0,starting:preparing>0,stopping:false};}
  return Object.freeze({configure,prepare,start,status});
}
export const operationalChildren=createOperationalChildren();
