import { AsyncLocalStorage } from "node:async_hooks";
export function createReentrantLock(acquire) {
  const scope=new AsyncLocalStorage();
  return fn=>{
    if(scope.getStore()?.active)return fn();
    return acquire(async()=>{
      const token={active:true};
      try{return await scope.run(token,fn);}
      finally{token.active=false;}
    });
  };
}
