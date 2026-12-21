import test from "node:test";
import assert from "node:assert/strict";
import {hostChecks,sqlChecks,report} from "../preflight.mjs";

const byId=checks=>Object.fromEntries(checks.map(c=>[c.id,c]));
test("Vorprüfung meldet Dienste, Kindprozesse, Umgebung und geladene Modelle ohne Änderung",async()=>{
  const calls=[];
  const exec=async(file,args)=>{
    calls.push([file,...args]);
    if(file==="systemctl"){
      const unit=args.at(-1);
      if(unit==="kanban-server.service")return "LoadState=loaded\nActiveState=active\nMainPID=123";
      if(unit==="chatbot.service")return "LoadState=loaded\nActiveState=inactive\nMainPID=0";
      return "LoadState=loaded\nActiveState=active\nMainPID=55";
    }
    if(file==="pgrep"&&args.includes("-P"))return "456 node";
    if(file==="pgrep")return "";
    if(file==="nvidia-smi")return "NVIDIA GeForce RTX 4070, 8188 MiB, 7000 MiB, 550.0";
    return null;
  };
  const fetchImpl=async url=>({ok:true,json:async()=>url.endsWith("/api/version")?{version:"0.15.0"}:
    url.endsWith("/api/ps")?{models:[{name:"gemma4:26b",size_vram:7e9}]}:{models:[{name:"gemma4:26b",digest:"a".repeat(64)}]}});
  const checks=byId(await hostChecks({facts:{mainPid:"123",benchmarkFlag:"1",externalWriters:""},exec,fetchImpl,
    statfsImpl:async()=>({bavail:10,bsize:1024**3}),installDir:"/home/bfkdo/ESAS"}));
  assert.equal(checks["kanban-server"].status,"ok");
  assert.equal(checks.chatbot.status,"ok");
  // Stopped automatically by the run start: information only.
  assert.equal(checks["server-children"].status,"hinweis");assert.equal(checks["server-children"].detail,"456 node");
  // Confirmed in the start dialog; only an explicit declaration "1" blocks.
  assert.equal(checks["external-writers"].status,"ok");
  assert.equal(checks["module-flag"].status,"ok");
  assert.equal(checks["models-unloaded"].status,"hinweis");
  assert.match(checks["models-unloaded"].detail[0].entladen,/keep_alive":0/);
  assert.equal(checks["disk-install"].status,"ok");
  // Only read commands: systemctl show, pgrep, nvidia-smi.
  assert.ok(calls.every(([file,...args])=>file==="systemctl"?args[0]==="show":["pgrep","nvidia-smi"].includes(file)));
  assert.equal(report(Object.values(checks)).ready,true);
  const declared=byId(await hostChecks({facts:{mainPid:"123",benchmarkFlag:"1",externalWriters:"1"},exec,fetchImpl,
    statfsImpl:async()=>({bavail:10,bsize:1024**3}),installDir:"/home/bfkdo/ESAS"}));
  assert.equal(declared["external-writers"].status,"fehler");
  assert.equal(report(Object.values(declared)).ready,false);
  // Whisper (Spracherkennung) is only a hint, not a blocking server child.
  const whisperOnly=byId(await hostChecks({facts:{mainPid:"123"},fetchImpl,statfsImpl:async()=>({bavail:10,bsize:1024**3}),
    exec:async(file,args)=>file==="pgrep"&&args.includes("-P")?"714341 whisper-server":file==="pgrep"?"714341":exec(file,args)}));
  assert.equal(whisperOnly["server-children"].status,"ok");
  assert.equal(whisperOnly.whisper.status,"hinweis");
});

test("Vorprüfung liest SQL-Zustand ausschließlich lesend",async()=>{
  let workspaceStatus="ended";
  const statements=[];
  const client=(pid,answers)=>({processID:pid,query:async(sql,params)=>{
    statements.push(sql);
    for(const [pattern,rows] of answers)if(pattern.test(sql))return {rows:typeof rows==="function"?rows(params):rows};
    return {rows:[]};
  }});
  const common=[[/to_regclass/,[{present:true}]],[/maintenance_gate/,[{idle:true}]]];
  const core=client(1,[...common,[/ki_benchmark_core_version/,[{version:3}]],[/scenario_state/,()=>[{active:false,no_generation:false,no_demo:true,status:workspaceStatus}]],
    [/exclusive_maintenance/,[{n:0}]],[/pg_stat_activity/,[{datname:"einfo_core",usename:"einfo_core_runtime",n:3},{datname:"einfo_geo",usename:"einfo_geo_importer",n:1}]]]);
  const config=client(2,[...common,[/ki_benchmark_config_version/,[{version:2}]],[/ki_benchmark_settings/,[{enabled:true}]],[/session_policy/,[{idle_minutes:15}]]]);
  const geo=client(3,common);
  const checks=byId(await sqlChecks({core,config,geo}));
  // Workspace of an ended Stab is fine; an active Stab is not.
  assert.equal(checks["staff-inactive"].status,"ok");
  workspaceStatus="active";
  assert.equal(byId(await sqlChecks({core,config,geo}))["staff-inactive"].status,"fehler");
  workspaceStatus="ended";
  assert.equal(checks["no-maintenance"].status,"ok");
  assert.equal(checks["foreign-sessions"].status,"fehler");
  assert.equal(checks["session-idle"].status,"hinweis");
  assert.ok(statements.every(sql=>/^\s*(SELECT|WITH)/i.test(sql)));
});
