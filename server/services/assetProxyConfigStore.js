// Configuration authority is Config DB; no legacy JSON values are loaded.
import {createConfigModuleStore} from "./configModuleStore.mjs";
const valid=new Set(["offline-only","online-first"]);
const invalid=()=>Object.assign(new Error("Ungültige Asset-Proxy-Konfiguration"),{status:400});

export function createAssetProxyConfigStore(store=createConfigModuleStore("assetProxy")){
  function validate(value){
    if(!valid.has(value?.mode)||typeof value?.lagekartUrl!=="string"||
      !value.urlOverrides||typeof value.urlOverrides!=="object"||Array.isArray(value.urlOverrides)||
      Object.values(value.urlOverrides).some(mode=>!valid.has(mode)))throw invalid();
    return {mode:value.mode,lagekartUrl:value.lagekartUrl,urlOverrides:{...value.urlOverrides}};
  }
  return Object.freeze({
    async get(){return validate(await store.get());},
    async save(partial,actor){
      if(!partial||typeof partial!=="object"||Array.isArray(partial))throw invalid();
      return store.update(current=>validate({
        ...current,...partial,urlOverrides:{...current.urlOverrides,...partial.urlOverrides},
      }),actor);
    },
  });
}
const store=createAssetProxyConfigStore();
export const loadAssetProxyConfig=store.get;
export const saveAssetProxyConfig=store.save;

export function getModeForHost(config,hostname){
  return Object.hasOwn(config.urlOverrides,hostname)?config.urlOverrides[hostname]:config.mode;
}
