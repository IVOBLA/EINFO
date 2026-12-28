import {test} from "node:test";
import assert from "node:assert/strict";
import {access,mkdtemp,readFile,rm,stat,writeFile} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createQueueRestart,readNote,RESTART_EXIT_CODE} from "../queueRestart.mjs";

const runIds=[1,2].map(n=>"abcdefff-0000-4000-8000-00000000000"+n);
const note={actor:"5",runIds,total:3,completed:1,failed:0,continueOnFailure:true,confirmed:true,single:false,restartedRun:runIds[0],
  snapshot:{fetcher:false,chatbot:true,worker:true}};
test("Neustart nur für den von systemd überwachten Prozess mit automatischem Neustart",async()=>{
  const available=text=>createQueueRestart({file:"x",pid:42,status:async unit=>{assert.equal(unit,"kanban-server");return text;}}).available();
  assert.equal(await available("MainPID=42\nRestart=on-failure\n"),true);
  assert.equal(await available("Restart=always\nMainPID=42\n"),true);
  for(const text of ["","MainPID=41\nRestart=on-failure\n","MainPID=42\nRestart=no\n","MainPID=42\nRestart=on-success\n"])assert.equal(await available(text),false,text);
});
test("Der Vermerk gilt genau einmal, ist nur für den Dienst lesbar und enthält keine Anmeldung",async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"einfo-restart-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,"note.json"),codes=[];
  const restart=createQueueRestart({file,exit:code=>codes.push(code)});
  assert.equal(await restart.take(),null);
  await restart.request(note);
  assert.deepEqual(codes,[RESTART_EXIT_CODE]);assert.notEqual(RESTART_EXIT_CODE,0);
  if(process.platform!=="win32")assert.equal((await stat(file)).mode&0o777,0o600);
  assert.doesNotMatch(await readFile(file,"utf8"),/token|session/i);
  assert.deepEqual(await restart.take(),note);
  await assert.rejects(access(file));
  assert.equal(await restart.take(),null);
  await writeFile(file,"kaputt");
  assert.equal(await restart.take(),null);
  await assert.rejects(access(file),"auch ein ungültiger Vermerk wird entfernt");
});
test("Abgelaufene und unstimmige Vermerke starten nichts",()=>{
  const now=1000000,valid={version:1,expiresAt:now+60000,...note},read=change=>readNote(JSON.stringify({...valid,...change}),now);
  assert.deepEqual(read({}),note);
  for(const change of [{version:2},{expiresAt:now},{expiresAt:now+3600000},{actor:"0"},{actor:"x"},{runIds:[]},{runIds:[runIds[0],runIds[0]]},{runIds:["x","y"]},
    {total:9},{restartedRun:runIds[1]},{confirmed:"ja"},{completed:-1}])assert.equal(read(change),null,JSON.stringify(change));
});
