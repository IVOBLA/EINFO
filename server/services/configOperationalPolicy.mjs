import {createConfigModuleStore} from "./configModuleStore.mjs";

const keys=["nearbyDefaultKm","nearbyMinKm","nearbyMaxKm","taskDueMinutes","fetcherIdleMinutes"];
const invalid=message=>Object.assign(new Error(message),{status:400});
export function validateOperationalPolicy(value){
  if(!value||typeof value!=="object"||Array.isArray(value)||
    Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw invalid("Unvollständige Einsatzparameter");
  const {nearbyDefaultKm,nearbyMinKm,nearbyMaxKm,taskDueMinutes,fetcherIdleMinutes}=value;
  if([nearbyDefaultKm,nearbyMinKm,nearbyMaxKm].some(v=>typeof v!=="number"||!Number.isFinite(v)||v<0.1||v>500)||
    nearbyMinKm>nearbyDefaultKm||nearbyDefaultKm>nearbyMaxKm)throw invalid("Suchradius: 0,1–500 km; Minimum ≤ Standard ≤ Maximum erforderlich");
  if(!Number.isInteger(taskDueMinutes)||taskDueMinutes<0||taskDueMinutes>10080)throw invalid("Aufgabenfrist: 0–10080 Minuten erforderlich");
  if(fetcherIdleMinutes!==null&&(!Number.isInteger(fetcherIdleMinutes)||fetcherIdleMinutes<1||fetcherIdleMinutes>10080))
    throw invalid("Fetcher-Auto-Stopp: 1–10080 Minuten oder deaktiviert");
  return {nearbyDefaultKm,nearbyMinKm,nearbyMaxKm,taskDueMinutes,fetcherIdleMinutes};
}
export function createOperationalPolicyStore(options){
  const store=createConfigModuleStore("operationalPolicy",options);
  return Object.freeze({
    async get(){
      const value=await store.get();
      try{return validateOperationalPolicy(value);}catch(cause){throw Object.assign(new Error("Ungültige Einsatzparameter in der Datenbank",{cause}),{status:503});}
    },
    update(value,actor){const next=validateOperationalPolicy(value);return store.update(()=>next,actor);}
  });
}
export function resolveNearbyRadius(value,policy){
  const n=Number(value);
  const requested=Number.isFinite(n)&&n>0?n:policy.nearbyDefaultKm;
  return Math.max(policy.nearbyMinKm,Math.min(policy.nearbyMaxKm,requested));
}
export const operationalPolicy=createOperationalPolicyStore();
