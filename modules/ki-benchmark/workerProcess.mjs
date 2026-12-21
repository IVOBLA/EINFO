// Child entrypoint. No database or production settings imports. The model
// adapter operates on one immutable command at a time; the authenticated
// parent supplies context, SQL proof and lease assertions over inherited IPC.
import {measureLocalRequest} from "./hostSamples.mjs";
import {randomUUID} from "node:crypto";
import {createConfiguredModelAdapter} from "./modelAdapter.mjs";
import {createOllamaAdapter} from "./ollama.mjs";
import {createProductionScanBenchmark} from "./scanAdapter.mjs";

if(typeof process.send!=="function")throw Error("Benchmark-Worker benötigt eine Core-IPC-Verbindung");
let active=null,adapter=null;
const pending=new Map();
const errorData=error=>({message:String(error?.message??"Benchmark-Worker fehlgeschlagen").slice(0,2000),
  ...(typeof error?.code==="string"?{code:error.code}:{}),...(Number.isSafeInteger(error?.status)?{status:error.status}:{})});
function rpc(method,fields={}){
  if(!active)return Promise.reject(Error("Benchmark-Worker-Auftrag fehlt"));
  const id=active.id,rpcId=randomUUID();
  return new Promise((resolve,reject)=>{
    pending.set(rpcId,{id,resolve,reject});
    process.send({type:"rpc",id,rpcId,method,...fields},error=>{
      if(error){pending.delete(rpcId);reject(error);}
    });
  });
}
function makeAdapter(features){
  const resolveServerUrl=serverId=>rpc("resolveServer",{serverId});
  return createConfiguredModelAdapter({
    measureRequest:measureLocalRequest,
    resolveServer:async serverId=>createOllamaAdapter({baseUrl:await resolveServerUrl(serverId)}),
    prepareCase:()=>rpc("prepareCase"),
    ...(features.probe?{applySimulationProbe:({phase,raw})=>rpc("applyProbe",{phase,raw})}:{}),
    ...(features.scan?{executeScan:createProductionScanBenchmark({
      resolveServerUrl,loadScan:()=>rpc("loadScan"),loadTaskConfig:()=>rpc("scanConfig")
    })}:{})
  });
}
async function run(message){
  if(active){process.send({type:"result",id:message.id,error:{message:"Benchmark-Worker bereits aktiv"}});return;}
  const controller=new AbortController();
  const job={id:message.id,controller};active=job;
  const lease={assertExclusive:async()=>{if(await rpc("lease")!==true)throw Error("Exklusive Betriebsverriegelung verloren");}};
  let value,error;
  try{
    if(!adapter)adapter=makeAdapter(message.features??{});
    if(message.kind==="execute")value=await adapter.execute(message.item,{lease,signal:controller.signal});
    else if(message.kind==="cleanup"){await adapter.cleanup({lease});value={clean:true};}
    else throw Error("Unbekannter Benchmark-Worker-Auftrag");
  }catch(cause){error=errorData(cause);}
  finally{active=null;}
  process.send({type:"result",id:job.id,value,error});
}
process.on("message",message=>{
  if(message?.type==="command")void run(message);
  else if(message?.type==="cancel"&&active?.id===message.id)active.controller.abort(Error("Benchmarklauf kontrolliert abgebrochen"));
  else if(message?.type==="rpcResult"){
    const call=pending.get(message.rpcId);
    if(!call||call.id!==message.id||active?.id!==message.id)return;
    pending.delete(message.rpcId);
    if(message.error)call.reject(Object.assign(Error(message.error.message),{code:message.error.code,status:message.error.status}));
    else call.resolve(message.value);
  }else if(message?.type==="shutdown"&&!active&&pending.size===0)process.exit(0);
});
process.on("disconnect",()=>{
  active?.controller.abort(Error("Core-Verbindung verloren"));
  // The Core's durable marker is authoritative after a crash. Never attempt
  // an unfenced unload or claim data/cleanup integrity after loss of IPC.
  process.exit(1);
});

process.send({type:"ready"});
