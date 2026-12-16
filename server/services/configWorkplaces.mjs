import {createConfigModuleStore} from "./configModuleStore.mjs";
import {configRoles} from "./configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";

import {MODULE_CATALOG,preferredWorkplaceModule} from "../utils/workplaceCatalog.mjs";
export {MODULE_CATALOG};
import {reconcileLayout,defaultLayout,validPanelHeight} from "../utils/workplaceLayout.mjs";
export const WORKPLACES=Object.freeze({
  S1:{label:"S1 – Personal",modules:["forces","sections","tasks","messages"]},
  S6:{label:"S6 – Kommunikation",modules:["contacts","messages","tasks","board"]},
  S3:{label:"S3 – Einsatz",modules:["board","map","tasks","messages","etb"]},
  S5:{label:"S5 – Öffentlichkeitsarbeit",modules:["mailbox"]},
});
const definitionFor=role=>{
  const id=idOf(role);
  if(!/^(S[1-7]|LTSTB|LTSTBSTV|EL)$/.test(id)||role.passiveDisplay)return null;
  return WORKPLACES[id]??{label:role.label||id,modules:[]};
};
const idOf=value=>String(typeof value==="string"?value:value?.id??value?.role??"").trim().toUpperCase();
const hasAccess=(role,app)=>["view","edit"].includes(roleApps(role)[app]);
// Mailboxes use the existing role-based mailbox API, not the generic app rights map.
const moduleAccess=(role,id)=>id==="mailbox"?idOf(role)==="S5":(id!=="contacts"||idOf(role)==="S6")&&(hasAccess(role,MODULE_CATALOG[id].app)||(id==="forces"&&hasAccess(role,"personal")));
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
      entry.modules.some(m=>!Object.hasOwn(MODULE_CATALOG,m)))throw invalid();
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
    if(!modules.length)return [];
    return [{id,label:definition.label,modules}];
  });
}
function layoutUserId(user){
  const id=String(user?.id??"");
  if(!id||id.length>200||["__proto__","constructor","prototype"].includes(id))throw Object.assign(Error("Benutzer-ID fehlt"),{status:401});
  return id;
}
export function validatePersonalLayout(input,modules){
  if(input===null)return null;
  if(!input||typeof input!=="object"||Object.keys(input).length!==2||!Number.isFinite(input.split)||input.split<30||input.split>75||
    !Array.isArray(input.items)||input.items.length!==modules.length||
    new Set(input.items.map(item=>item?.id)).size!==modules.length||
    input.items.some(item=>!item||Object.keys(item).some(key=>!["id","position","height"].includes(key))||!modules.includes(item.id)||!["left","right","full"].includes(item.position)||(Object.hasOwn(item,"height")&&!validPanelHeight(item.id,item.height))))throw invalid();
  return {split:input.split,items:input.items.map(({id,position,height})=>({id,position,...(height!==undefined?{height}:{})}))};
}
export function createWorkplaceStore({store=createConfigModuleStore("workplaces"),getRoles=configRoles.get}={}){
  return {
    async get(user){return availableWorkplaces(await store.get(),await getRoles(),user);},
    async snapshot(user){const value=await store.get();return {workplaces:availableWorkplaces(value,await getRoles(),user).map(w=>{
      const saved=value.personalLayouts?.[user?.id]?.[w.id];
      return saved?{...w,layout:reconcileLayout(saved,defaultLayout(w.modules,preferredWorkplaceModule(w.id),MODULE_CATALOG))}:w;
    }),durationThresholds:thresholdsFor(value)};},
    async saveLayout(user,id,input){
      const actor=layoutUserId(user),roles=await getRoles();
      await store.update(current=>{
        const w=availableWorkplaces(current,roles,user).find(w=>w.id===id);
        if(!w)throw Object.assign(Error("Arbeitsansicht nicht verfügbar"),{status:404});
        const next=validatePersonalLayout(input,w.modules);
        const personalLayouts={...current.personalLayouts};
        const layouts={...personalLayouts[actor]};
        if(next===null)delete layouts[id];else layouts[id]=next;
        if(Object.keys(layouts).length)personalLayouts[actor]=layouts;else delete personalLayouts[actor];
        return {...current,personalLayouts};
      },actor);
    },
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
      await store.update(current=>({...next,personalLayouts:current.personalLayouts??{},durationThresholds:next.durationThresholds??thresholdsFor(current)}),actor);
      return this.admin();
    }
  };
}
export const workplaces=createWorkplaceStore();
