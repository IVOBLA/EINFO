import test from "node:test";
import assert from "node:assert/strict";
import {linuxSample,gpuSample,measureLocalRequest} from "../hostSamples.mjs";
import {summarizeResults} from "../evaluate.mjs";
import {exportCsv,exportJson,benchmarkReportSections} from "../export.mjs";
const local={serverId:"local",baseUrl:"http://127.0.0.1:11434"};
test("Linux counters exclude guest ticks, require available memory and reject invalid samples",()=>{
  assert.deepEqual(linuxSample("cpu  1 2 3 4 5 6 7 8 9 10\ncpu0 12","MemTotal: 100 kB\nMemAvailable: 45 kB\n"),
    {cpu:[1,2,3,4,5,6,7,8],ram:55*1024});
  assert.deepEqual(linuxSample("cpu -1","MemTotal: 100 kB\nMemAvailable: 105 kB"),{cpu:null,ram:null});
  assert.equal(linuxSample("","MemFree: 1 kB").ram,null);
});
test("GPU aggregation takes busiest card and simultaneous VRAM sum, missing counters stay unknown",()=>{
  assert.deepEqual(gpuSample("0, 100\n81, 200\n"),{gpu:81,vram:300*1048576});
  assert.deepEqual(gpuSample("[N/A], 0"),{gpu:null,vram:0});
  assert.deepEqual(gpuSample("100, N/A"),{gpu:100,vram:null});
  assert.deepEqual(gpuSample("101, -5"),{gpu:null,vram:null});
});
test("remote server or non-loopback local configuration never samples client hardware",async()=>{
  for(const endpoint of [{...local,serverId:"other"},{...local,baseUrl:"http://server.lan:11434"}]){
    let probes=0;
    const spy=()=>{probes++;return {};};
    assert.deepEqual(await measureLocalRequest(endpoint,async()=>({ok:true}),{host:spy,gpu:spy}),{ok:true});
    assert.equal(probes,0);
  }
});
test("per-case observed samples and measured zero survive CSV, JSON, PDF grouping",async()=>{
  let n=0;
  const row=await measureLocalRequest(local,async()=>({task:"chat",raw:"private"}),{
    host:async()=>{n++;return {cpu:[n,0,0,n*2,n,0,0,0],ram:n*200};},
    gpu:async()=>({gpu:0,vram:123})
  });
  assert.equal(row.hostCpuPercentMax,25);assert.equal(row.hostCpuPercentSamples,1);
  assert.equal(row.hostRamBytesMax,400);assert.equal(row.hostRamBytesSamples,2);
  assert.equal(row.hostGpuPercentMax,0);assert.equal(row.hostVramBytesMax,123);
  const rows=[row,{task:"chat"}];
  const exported=JSON.parse(exportJson(rows)).results;
  assert.equal(exported[0].hostGpuPercentMax,0);assert.equal(exported[1].hostCpuPercentMax,null);
  assert.match(exportCsv(rows),/hostGpuPercentSamples/);assert.doesNotMatch(exportCsv(rows),/private/);
  const groups=summarizeResults(rows);
  assert.deepEqual(groups[0].hostSamples.hostRamBytes,{maxObserved:400,samples:2,count:1});
  assert.match(JSON.stringify(benchmarkReportSections(groups)),/System RAM .Byte. – beobachtetes Maximum 400 .2 Stichproben, n=1/);
});
test("sensor outages or counter reset do not replace model output or original request failure",async()=>{
  const broken=async()=>{throw Error("no sensor");};
  const row=await measureLocalRequest(local,async()=>({done:true}),{host:broken,gpu:broken});
  assert.deepEqual(row,{done:true});
  await assert.rejects(measureLocalRequest(local,async()=>{throw Error("model");},{host:broken,gpu:broken}),/model/);
  let tick=100;
  const reset=await measureLocalRequest(local,async()=>({}),{host:async()=>({cpu:[tick--,0,0,0,0,0,0,0]}),gpu:broken});
  assert.equal(reset.hostCpuPercentMax,undefined);
});
