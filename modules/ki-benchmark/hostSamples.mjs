// Device-wide samples only for a local loopback Ollama endpoint. These
// maxima do not measure per-model usage or guarantee capture of brief peaks.
import {readFile} from "node:fs/promises";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
const run=promisify(execFile);
const number=text=>/^\d+$/.test(text)&&Number.isSafeInteger(Number(text))?Number(text):null;
export function linuxSample(stat,memory){
  // Guest time is already included in user/nice. Treat iowait as idle.
  const ticks=stat.split("\n",1)[0].trim().split(/\s+/);
  const counters=ticks.slice(1,9).map(number);
  const cpu=ticks[0]==="cpu"&&counters.length===8&&counters.every(n=>n!==null)?counters:null;
  const kb=key=>number(memory.match(new RegExp("^"+key+":\\s+(\\d+)\\s+kB$","m"))?.[1]);
  const total=kb("MemTotal"),available=kb("MemAvailable");
  const ram=total>0&&available!==null&&available<=total?(total-available)*1024:null;
  return {cpu,ram:Number.isSafeInteger(ram)?ram:null};
}
export function gpuSample(stdout){
  const rows=stdout.trim().split(/\r?\n/).map(line=>line.split(",").map(value=>number(value.trim())));
  if(rows.some(row=>row.length!==2))return {};
  const gpu=rows.every(([n])=>n!==null&&n<=100)?Math.max(...rows.map(([n])=>n)):null;
  const vram=rows.every(([,n])=>n!==null)?rows.reduce((sum,[,n])=>sum+n*1048576,0):null;
  return {gpu,vram:Number.isSafeInteger(vram)?vram:null};
}
async function readHost(){
  const [stat,memory]=await Promise.all(["/proc/stat","/proc/meminfo"].map(path=>readFile(path,"utf8").catch(()=>"")));
  return linuxSample(stat,memory);
}
async function readGpu(){
  const {stdout}=await run("/usr/bin/nvidia-smi",["--query-gpu=utilization.gpu,memory.used","--format=csv,noheader,nounits"],
    {timeout:1250,killSignal:"SIGKILL",maxBuffer:8192,windowsHide:true,env:{LANG:"C",PATH:"/usr/bin:/bin"}});
  return gpuSample(stdout);
}
const safe=async read=>{try{return await read();}catch{return {};}};
export async function measureLocalRequest({serverId,baseUrl},request,{host=readHost,gpu=readGpu,intervalMs=1000}={}){
  if(serverId!=="local"||!["127.0.0.1","[::1]","localhost"].includes(new URL(baseUrl).hostname))return request();
  const values={};
  function record(key,value){
    if(!Number.isFinite(value)||value<0)return;
    const max=key+"Max",count=key+"Samples";
    values[max]=Math.max(values[max]??0,value);
    values[count]=(values[count]??0)+1;
  }
  let previous=null,running=null;
  function observe({cpu,ram}){
    if(previous&&cpu){
      const delta=cpu.map((n,i)=>n-previous[i]);
      const total=delta.reduce((a,b)=>a+b,0);
      if(total>0&&delta.every(n=>n>=0))record("hostCpuPercent",100*(total-delta[3]-delta[4])/total);
    }
    previous=cpu;
    record("hostRamBytes",ram);
  }
  function tick(first=false){
    if(running)return;
    running=Promise.all([first?null:safe(host).then(observe),safe(gpu).then(({gpu,vram})=>{
      record("hostGpuPercent",gpu);record("hostVramBytes",vram);
    })]).finally(()=>{running=null;});
  }
  observe(await safe(host));
  tick(true);
  const timer=setInterval(tick,intervalMs);
  let result;
  try{result=await request();}
  finally{
    clearInterval(timer);
    await running;
    observe(await safe(host));
  }
  return {...result,...values};
}
