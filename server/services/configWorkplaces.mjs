import {createConfigModuleStore} from "./configModuleStore.mjs";
import {configRoles} from "./configRoles.mjs";
import {roleApps} from "../utils/roleApps.mjs";

// Only layouts actually delivered are registered. Later APs extend this registry;
// an unknown role or module never becomes a permission or an application.
export const WORKPLACES=Object.freeze({
  S1:Object.freeze({label:"S1 – Personal",modules:Object.freeze(["forces","sections","tasks","messages"]),
    requiredApp:"einsatzboard",requiredModule:"forces"}),
});
const moduleApps={forces:"einsatzboard",sections:"einsatzboard",tasks:"aufgabenboard",messages:"protokoll"};
const idOf=value=>String(typeof value==="string"?value:value?.id??value?.role??"").trim().toUpperCase();
const hasAccess=(role,app)=>["view","edit"].includes(roleApps(role)[app]);
const invalid=()=>Object.assign(Error("Ungültige Arbeitsplatzkonfiguration"),{status:400});

export function validateWorkplaces(value,roles){
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==1||!value.roles||typeof value.roles!=="object"||Array.isArray(value.roles))throw invalid();
  const normalized={roles:{}};
  for(const [id,entry] of Object.entries(value.roles)){
    const definition=Object.hasOwn(WORKPLACES,id)?WORKPLACES[id]:null;
    const role=roles.find(r=>idOf(r)===id&&!r.passiveDisplay);
    if(!definition||!role||!entry||Object.keys(entry).length!==2||typeof entry.enabled!=="boolean"||
      !Array.isArray(entry.modules)||entry.modules.length!==new Set(entry.modules).size||
      entry.modules.some(m=>!definition.modules.includes(m))||
      !entry.modules.includes(definition.requiredModule))throw invalid();
    normalized.roles[id]={enabled:entry.enabled,modules:[...entry.modules]};
  }
  return normalized;
}
export function availableWorkplaces(value,roles,user){
  const ids=new Set([user?.role,...(Array.isArray(user?.roles)?user.roles:[])].map(idOf));
  return Object.entries(WORKPLACES).flatMap(([id,definition])=>{
    const role=roles.find(r=>idOf(r)===id&&!r.passiveDisplay);
    const entry=value?.roles?.[id];
    if(!ids.has(id)||!role||!hasAccess(role,definition.requiredApp)||entry?.enabled!==true||!Array.isArray(entry.modules))return [];
    const modules=[...new Set(entry.modules)].filter(m=>definition.modules.includes(m)&&hasAccess(role,moduleApps[m]));
    if(!modules.includes(definition.requiredModule))return [];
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
        return Object.hasOwn(WORKPLACES,id)?[{id,...WORKPLACES[id]}]:[];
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
