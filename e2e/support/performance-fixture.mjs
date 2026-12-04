// Only the isolated GitHub Actions fixture may seed a load profile.
// Use the public SQL-backed API and actual lifecycle commands; no JSON import.
import {request} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {user} from "./credentials.mjs";
import {seedProtocols,listProtocols,operationalOptions,sleep,nowParts} from "./helpers.mjs";

export async function seedPerformanceFixture(baseURL,count){
  if(process.env.GITHUB_ACTIONS!=="true"||process.env.E2E_CORE_SQL!=="1"||process.env.E2E_CI_CONTACTS_DB!=="1"||
    process.env.E2E_PERF_FIXTURE!=="1"||process.env.E2E_BASE_URL||process.env.E2E_DATA_DIR||
    process.env.E2E_REUSE==="1"||process.env.E2E_NO_SERVER==="1")throw Error("Isolated SQL load fixture required");
  if(!Number.isSafeInteger(count)||count<1||count>100000)throw Error("Invalid fixture size");
  const contexts=[];
  const ok=async(response,label)=>{if(!response.ok())throw Error(label+": "+response.status()+" "+await response.text());return response;};
  const login=async key=>{
    const api=await request.newContext({baseURL});contexts.push(api);
    const u=user(key);
    await ok(await api.post("/api/user/login",{data:{username:u.username,password:u.password}}),"Login "+key);return api;
  };
  try{
    const ms=await login("MS");
    const seed=async()=>{
      if((await listProtocols(ms)).length!==0)throw Error("Refusing to overwrite non-empty protocol workspace");
      const at=Date.now();
      const results=await seedProtocols(ms,count,{concurrency:3,make:i=>{
        const outgoing=i%3===0,infoTyp=["Information","Auftrag","Lagemeldung"][i%3];
        return {...nowParts(new Date(at-(count-i)*1000)),richtung:outgoing?"aus":"ein",infoTyp,
          anvon:"Quelle "+i%7,information:"Synthetische Testmeldung "+(i+1)+" – Lage und Rückmeldung aus dem Testgebiet.",
          ergehtAn:["S2"],ergehtAnText:outgoing?"Externe Stelle":"",
          massnahmen:infoTyp==="Lagemeldung"&&!outgoing?[{massnahme:"",verantwortlich:"S2",done:false}]:[]};
      }});
      if(results.some(r=>!r.ok))throw Error("SQL-Fixture: "+JSON.stringify(results.filter(r=>!r.ok).slice(0,3)));
      if((await listProtocols(ms)).length!==count)throw Error("Unvollständiger SQL-Testbestand");
    };
    await seed();
    const backupMode=process.env.E2E_BACKUP_LOAD_MODE;
    if(backupMode){
      const admin=await login("ADMIN"),chief=await login("LTSTB"),base="/api/admin/backup/database";
      let job;
      for(let attempt=0;attempt<60;attempt++){
        const response=await admin.post(base+"/jobs",{data:{target:"core"}});
        if(response.status()===409){await sleep(2000);continue;}
        job=(await(await ok(response,"Ausgangsdump")).json()).job;break;
      }
      if(!job)throw Error("Kein Ausgangsdump");
      let completed=false;
      for(let attempt=0;attempt<240;attempt++){
        const record=(await(await ok(await admin.get(base+"/jobs"),"Dump-Status")).json()).jobs.find(j=>j.id===job.id);
        if(record?.status==="completed"){completed=true;break;}
        if(record?.status!=="running")throw Error("Ausgangsdump nicht erfolgreich");
        await sleep(500);
      }
      if(!completed)throw Error("Ausgangsdump Zeitlimit");
      await ok(await chief.post("/api/protocol/stab/hochfahren",await operationalOptions(chief,
        {einsatztitel:"Lasttest",dienststelle:"Teststab",exercise:true},undefined,null,{"X-EINFO-Lifecycle-Request":randomUUID()})),"SQL-Stabsstart");
      await seed();
      const schedule={};
      for(const target of ["core","config","system"])for(const dest of ["internal","external"])schedule[target+":"+dest]={
        enabled:target!=="system"&&(backupMode===dest||backupMode==="both"),normalMinutes:1,activeMinutes:1,keep:5,at:"00:00"};
      await ok(await admin.put(base+"/schedules",{data:schedule}),"Backup-Zeitplan");
    }
    console.log("[e2e] SQL-Testbestand: "+count+" Meldungen");
  }finally{await Promise.allSettled(contexts.map(api=>api.dispose()));}
}
