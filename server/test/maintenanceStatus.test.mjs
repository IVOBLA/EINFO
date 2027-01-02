import test from "node:test";
import assert from "node:assert/strict";
import {maintenanceStatus} from "../utils/restoreGate.mjs";
import {User_authMiddleware} from "../User_auth.mjs";

test("Wartungsstatus nennt den Grund, ohne Sperre keinen",()=>{
  assert.deepEqual(maintenanceStatus({active:false,benchmark:false}),{active:false});
  const benchmark=maintenanceStatus({active:true,benchmark:true}),restore=maintenanceStatus({active:true,benchmark:false});
  assert.equal(benchmark.active,true);assert.match(benchmark.message,/^KI-Benchmark läuft\./);
  assert.equal(restore.active,true);assert.match(restore.message,/Rücksicherung/);
});

test("Gesperrt: Seitenaufruf mit Sitzung lädt die Seite ohne Anmeldung, die API bleibt bei 503",async()=>{
  const identity={touchSession:async()=>assert.fail("keine Sitzung während der Sperre verlängern")};
  const middleware=User_authMiddleware({identity,maintenance:()=>true});
  const call=async(method,path)=>{
    const req={method,path,headers:{cookie:"User_sid="+"a".repeat(48)}};let status=200,next=false;
    await middleware(req,{setHeader(){},status(n){status=n;return this;},json(){}},()=>{next=true;});
    return [status,next,req.user];
  };
  for(const path of ["/","/status","/user-admin","/assets/index.js"])assert.deepEqual(await call("GET",path),[200,true,null],path);
  assert.deepEqual(await call("HEAD","/"),[200,true,null]);
  for(const path of ["/api/board","/API/board","/api"])assert.deepEqual(await call("GET",path),[503,false,null],path);
  assert.deepEqual(await call("POST","/"),[503,false,null]);
});
