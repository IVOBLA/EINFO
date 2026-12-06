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
    const ms=await login("MS"),s2=await login("S2");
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
      if((await listProtocols(ms)).length!==count)throw Error("Unvollständiger SQL-Meldungsbestand");
      // A profile of N incidents requires N actual Board records, not just N
      // Meldestelle entries. Use bounded batches on the real authenticated API.
      const before=await s2.get("/api/board");
      await ok(before,"Einsatzbestand");
      const board=await before.json();
      if(Object.values(board.columns).some(col=>col.items?.length))throw Error("Refusing to overwrite non-empty incident workspace");
      const scopeHeader="X-EINFO-Operational-Scope";
      const scope=before.headers()[scopeHeader.toLowerCase()];
      if(!scope)throw Error("SQL-Einsatzbestand ohne Scope");
      await before.dispose();
      for(let i=0;i<count;i+=4){
        await Promise.all(Array.from({length:Math.min(4,count-i)},async(_,j)=>{
          const n=i+j, response=await s2.post("/api/cards",{headers:{[scopeHeader]:scope},
            data:{title:"SQL-Lasttest-Einsatz "+(n+1),columnId:n%4===0?"in-bearbeitung":"neu",ort:"Feldkirchen",typ:"Hochwasser"}});
          await ok(response,"Einsatz "+(n+1));await response.dispose();
        }));
      }
      const after=await ok(await s2.get("/api/board"),"Einsatzbestand nach Anlage");
      const cards=Object.values((await after.json()).columns).flatMap(col=>col.items||[]);
      await after.dispose();
      if(cards.length!==count)throw Error("Unvollständiger SQL-Einsatzbestand: "+cards.length+"/"+count);
    };
    await seed();
    const backupMode=process.env.E2E_BACKUP_LOAD_MODE;
    if(backupMode){
      const admin=await login("ADMIN"),chief=await login("LTSTB"),base="/api/admin/backup/database";
      // The baseline dump runs right after seeding hundreds of SQL incidents.
      // Backup pressure protection may defer it ("Operative Lastspitze",
      // CPU/IO) – intended behavior. Retry deferred dumps after the load
      // sample window instead of failing the fixture; real failures and
      // timeouts still abort. A deferred job stays visible in the job list,
      // so the load test later counts only completed jobs.
      let completed=false,lastReason="";
      const deadline=Date.now()+5*60000;
      while(!completed&&Date.now()<deadline){
        const response=await admin.post(base+"/jobs",{data:{target:"core"}});
        if(response.status()===409){await response.dispose();await sleep(2000);continue;}
        const job=(await(await ok(response,"Ausgangsdump")).json()).job;
        for(let attempt=0;attempt<240;attempt++){
          const record=(await(await ok(await admin.get(base+"/jobs"),"Dump-Status")).json()).jobs.find(j=>j.id===job.id);
          if(record?.status==="completed"){completed=true;break;}
          if(record?.status==="deferred"){lastReason=record.reason||"verschoben";break;}
          if(record?.status!=="running")throw Error("Ausgangsdump nicht erfolgreich: "+(record?.status||"unbekannt"));
          await sleep(500);
        }
        if(!completed)await sleep(22000); // pressure samples are valid for 20 s
      }
      if(!completed)throw Error("Ausgangsdump Zeitlimit"+(lastReason?" ("+lastReason+")":""));
      if(process.env.E2E_BACKUP_LOAD_CONTEXT!=="idle"){
        await ok(await chief.post("/api/protocol/stab/hochfahren",await operationalOptions(chief,
          {einsatztitel:"Lasttest",dienststelle:"Teststab",exercise:true},undefined,null,{"X-EINFO-Lifecycle-Request":randomUUID()})),"SQL-Stabsstart");
        // In active-staff profiles, real status changes must reach the ETB
        // automatically. Set policy through the supported Config Admin API.
        const rulePath="/api/admin/etb-rules";
        const {rules}=await(await ok(await admin.get(rulePath),"ETB-Regeln")).json();
        await ok(await admin.put(rulePath,{data:{rules:{...rules,"incident.status":"auto"}}}),"ETB-Lasttestregel");
        await seed();
        const schedule={};
        for(const target of ["core","config","system"])for(const dest of ["internal","external"])schedule[target+":"+dest]={
          enabled:target!=="system"&&(backupMode===dest||backupMode==="both"),normalMinutes:1,activeMinutes:1,keep:5,at:"00:00"};
        await ok(await admin.put(base+"/schedules",{data:schedule}),"Backup-Zeitplan");
      }
    }
    console.log("[e2e] SQL-Testbestand: "+count+" Meldungen und "+count+" Einsätze");
  }finally{await Promise.allSettled(contexts.map(api=>api.dispose()));}
}
