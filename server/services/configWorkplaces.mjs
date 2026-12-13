import {createConfigModuleStore} from "./configModuleStore.mjs";
import {configRoles} from "./configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";

// A single catalogue, returned to the admin client with the role definitions.
export const MODULE_CATALOG=Object.freeze({
  board:{title:"Einsatzboard",app:"einsatzboard"},
  map:{title:"Karte",app:"einsatzboard"},
  forces:{title:"Kräfteübersicht",app:"einsatzboard"},
  sections:{title:"Kräfte nach Abschnitt",app:"einsatzboard"},
  tasks:{title:"Aufgaben",app:"aufgabenboard"},
  messages:{title:"Meldungen",app:"protokoll"},
  etb:{title:"Einsatztagebuch",app:"protokolle"},
});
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
const invalid=()=>Object.assign(Error("Ungültige Arbeitsplatzkonfiguration"),{status:400});

export function validateWorkplaces(value,roles){
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==1||!value.roles||typeof value.roles!=="object"||Array.isArray(value.roles))throw invalid();
  const normalized={roles:{}};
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
    const modules=[...new Set(entry.modules)].filter(m=>Object.hasOwn(MODULE_CATALOG,m)&&hasAccess(role,MODULE_CATALOG[m].app));
    if(!modules.length||(definition.requiredModule&&!modules.includes(definition.requiredModule)))return [];
    return [{id,label:definition.label,modules}];
  });
}
export function createWorkplaceStore({store=createConfigModuleStore("workplaces"),getRoles=configRoles.get}={}){
  return {
    async get(user){return availableWorkplaces(await store.get(),await getRoles(),user);},
    async admin(){
      const roles=(await getRoles()).filter(r=>!r.passiveDisplay);
      const config=await store.get();
      const definitions=roles.flatMap(r=>{
        const id=idOf(r);
        const definition=definitionFor(r);
        return definition?[{id,...definition,catalog:Object.entries(MODULE_CATALOG).map(([key,m])=>({id:key,...m,allowed:hasAccess(r,m.app)}))}]:[];
      });
      return {config:{roles:Object.fromEntries(Object.entries(config.roles??{}).filter(([id])=>definitions.some(d=>d.id===id)))},definitions};
    },
    async save(input,actor){
      const next=validateWorkplaces(input,await getRoles());
      await store.update(()=>next,actor);
      return this.admin();
    }
  };
}
export const workplaces=createWorkplaceStore();
