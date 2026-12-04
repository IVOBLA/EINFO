// Config is the sole identity authority. The master key is held in memory only.
import {configRoles} from "./services/configRoles.mjs";
import {createConfigIdentityStore} from "./services/configIdentityStore.mjs";
import {withConfigDbClient,configTransaction} from "./db/runtime.mjs";
export const identityStore=createConfigIdentityStore({read:withConfigDbClient,transaction:configTransaction});
export const User_isUnlocked=identityStore.isUnlocked;
export const User_setupMaster=identityStore.setupMaster;
export const User_unlockMaster=identityStore.unlock;
export const User_lockMaster=identityStore.lock;
export const User_recoverEmptyMaster=identityStore.recoverEmpty;
export const User_hasMaster=identityStore.hasMaster;
export const User_getRoles=configRoles.get;
export const User_setRoles=configRoles.save;
export const User_list=identityStore.list;
export const User_getByName=identityStore.getByName;
export const User_getById=identityStore.getById;
export const User_getByIdLoose=identityStore.getById;
export const User_authenticate=identityStore.authenticate;
export const User_authenticateLoose=identityStore.authenticate;
export const User_create=identityStore.create;
export const User_update=identityStore.update;
export const User_remove=identityStore.remove;
export const User_setGlobalFetcher=identityStore.setFetcher;
export const User_getGlobalFetcher=identityStore.getFetcher;
export async function User_hasGlobalFetcher(){
  const data=await User_getGlobalFetcher();
  return !!(data?.creds?.username&&data?.creds?.password);
}
