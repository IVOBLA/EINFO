import {useCallback,useSyncExternalStore} from "react";
import {protocolLiveStore,EMPTY_PROTOCOL} from "./protocolSnapshot.js";
export function useProtocolLive(scope,mode) {
  const subscribe=useCallback(listener=>protocolLiveStore.subscribe(scope,listener,mode),[scope,mode]);
  const get=useCallback(()=>protocolLiveStore.getSnapshot(scope),[scope]);
  const snapshot=useSyncExternalStore(subscribe,get,()=>EMPTY_PROTOCOL);
  const refresh=useCallback(()=>protocolLiveStore.refresh(scope),[scope]);
  return {...snapshot,refresh};
}
