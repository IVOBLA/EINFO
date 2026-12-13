import {createConfigModuleStore} from "./configModuleStore.mjs";
import {configRoles} from "./configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";

import {MODULE_CATALOG} from "../utils/workplaceCatalog.mjs";
export {MODULE_CATALOG};
export const WORKPLACES=Object.freeze({
  S1:{label:"S1 – Personal",modules:["forces","sections","tasks","messages"],requiredModule:"forces"},
  S3:{label:"S3 – Einsatz",modules:["board","map","tasks","messages","etb"],requiredModule:"board"},
});
const definitionFor=role=>{
  const id=idOf(role);
  if(!/^(S[1-7]|LTSTB|LTSTBSTV|EL)$/.test(id)||role.passiveDisplay)return null;
  return WORKPLACES[id]??{label:role.label||id,modules:[],requiredModule:null};
};
const idOf=value=>String(typeof value==="string"?value:value?.id??value?.role??"").trim().toUpperCase();
const hasAccess=(role,app)=>["view","edit"].includes(roleApps(role)[app]);
const moduleAccess=(role,id)=>hasAccess(role,MODULE_CATALOG[id].app)||(id==="forces"&&hasAccess(role,"personal"));
const invalid=()=>Object.assign(Error("Ungültige Arbeitsplatzkonfiguration"),{status:400});

export const DEFAULT_DURATION_THRESHOLDS=Object.freeze({warningMinutes:240,criticalMinutes:480});
export function validDurationThresholds(value){return !!value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===2&&Number.isInteger(value.warningMinutes)&&Number.isInteger(value.criticalMinutes)&&value.warningMinutes>=1&&value.criticalMinutes>value.warningMinutes&&value.criticalMinutes<=10080;}
const thresholdsFor=value=>validDurationThresholds(value?.durationThresholds)?value.durationThresholds:DEFAULT_DURATION_THRESHOLDS;
export function validateWorkplaces(value,roles){
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).some(key=>!["roles","durationThresholds"].includes(key))||!value.roles||typeof value.roles!=="object"||Array.isArray(value.roles))throw invalid();
  const normalized={roles:{}};
  if(Object.hasOwn(value,"durationThresholds")){if(!validDurationThresholds(value.durationThresholds))throw Object.assign(Error("Einsatzzeit-Grenzwerte: 1 bis 10.080 Minuten, Rot größer als Gelb"),{status:400});normalized.durationThresholds={...value.durationThresholds};}
  for(const [id,entry] of Object.entries(value.roles)){
    const role=roles.find(r=>idOf(r)===id&&!r.passiveDisplay);
    const definition=role&&definitionFor(role);
    if(!definition||!role||!entry||Object.keys(entry).length!==2||typeof entry.enabled!=="boolean"||
      !Array.isArray(entry.modules)||entry.modules.length!==new Set(entry.modules).size||
      entry.modules.some(m=>!Object.hasOwn(MODULE_CATALOG,m))||
      (definition.requiredModule&&!entry.modules.includes(definition.requiredModule)))throw invalid();
    normalized.roles[id]={enabled:entry.enabled,modules:[...entry.modules]};
  }
  return normalized;
}
export function availableWorkplaces(value,roles,user){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf));
  return roles.flatMap(role=>{
    const id=idOf(role),definition=definitionFor(role);
    const entry=value?.roles?.[id];
    if(!ids.has(id)||!definition||entry?.enabled!==true||!Array.isArray(entry.modules))return [];
    const modules=[...new Set(entry.modules)].filter(m=>Object.hasOwn(MODULE_CATALOG,m)&&moduleAccess(role,m));
    if(!modules.length||(definition.requiredModule&&!modules.includes(definition.requiredModule)))return [];
    return [{id,label:definition.label,modules}];
  });
}
export function createWorkplaceStore({store=createConfigModuleStore("workplaces"),getRoles=configRoles.get}={}){
  return {
    async get(user){return availableWorkplaces(await store.get(),await getRoles(),user);},
    async snapshot(user){const value=await store.get();return {workplaces:availableWorkplaces(value,await getRoles(),user),durationThresholds:thresholdsFor(value)};},
    async admin(){
      const roles=(await getRoles()).filter(r=>!r.passiveDisplay);
      const config=await store.get();
      const definitions=roles.flatMap(r=>{
        const id=idOf(r);
        const definition=definitionFor(r);
        return definition?[{id,...definition,catalog:Object.entries(MODULE_CATALOG).map(([key,m])=>({id:key,...m,allowed:moduleAccess(r,key)}))}]:[];
      });
      return {config:{durationThresholds:thresholdsFor(config),roles:Object.fromEntries(Object.entries(config.roles??{}).filter(([id])=>definitions.some(d=>d.id===id)))},definitions};
    },
    async save(input,actor){
      const next=validateWorkplaces(input,await getRoles());
      await store.update(current=>({...next,durationThresholds:next.durationThresholds??thresholdsFor(current)}),actor);
      return this.admin();
    }
  };
}
export const workplaces=createWorkplaceStore();
