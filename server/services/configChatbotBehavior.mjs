import {createConfigModuleStore} from "./configModuleStore.mjs";
import {validateChatbotBehavior} from "../utils/chatbotBehaviorConfig.mjs";
export function createChatbotBehaviorStore(store=createConfigModuleStore("chatbotBehavior")){
  return Object.freeze({
    async get(){
      const value=await store.get();
      try{return validateChatbotBehavior(value);}
      catch(cause){throw Object.assign(Error("KI-Kontextparameter nicht verfügbar",{cause}),{status:503});}
    },
    update(input,actor){const next=validateChatbotBehavior(input);return store.update(()=>next,actor);}
  });
}
export const chatbotBehavior=createChatbotBehaviorStore();
