import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {rewriteCsvFromJson} from "../../server/utils/protocolCsv.mjs";

// Called exclusively by the fresh isolated test-server launcher, never by an HTTP route.
export async function seedPerformanceFixture(data,count){
  if(!Number.isSafeInteger(count)||count<1||count>100000)throw new Error("Invalid fixture size");
  const file=path.join(data,"protocol.json");
  if((await fs.readFile(file,"utf8")).trim()!=="[]")throw new Error("Refusing to overwrite existing protocol fixture");
  const now=Date.now();
  const items=Array.from({length:count},(_,i)=>{
    const date=new Date(now-(count-i)*1000);
    const outgoing=i%3===0,infoTyp=["Information","Auftrag","Lagemeldung"][i%3];
    const payload={id:randomUUID(),nr:i+1,zu:"",datum:date.toLocaleDateString("de-AT",{day:"2-digit",month:"2-digit",year:"numeric"}),
      zeit:date.toLocaleTimeString("de-AT",{hour:"2-digit",minute:"2-digit",hour12:false}),
      infoTyp,anvon:"Quelle "+i%7,information:"Synthetische Testmeldung "+(i+1)+" – Lage und Rückmeldung aus dem Testgebiet.",
      uebermittlungsart:{kanalNr:"bot",ein:!outgoing,aus:outgoing},ergehtAn:["S2"],ergehtAnText:outgoing?"Externe Stelle":"",
      massnahmen:infoTyp==="Lagemeldung"&&!outgoing?[{massnahme:"",verantwortlich:"S2",done:false}]:[],prioritaet:false,
      printCount:0,DuMeBest:false,otherRecipientConfirmation:{confirmed:false,by:null,byRole:null,at:null},
      createdBy:"Test Meldestelle",lastBy:"Test Meldestelle",meta:{createdByRole:"MS"}};
    return {...payload,history:[{ts:date.getTime(),action:"create",by:payload.createdBy,after:structuredClone(payload)}]};
  });
  await fs.writeFile(file,JSON.stringify(items),"utf8");
  await rewriteCsvFromJson(items,path.join(data,"protocol.csv"));
  console.log("[e2e] Isolierter Protokoll-Testbestand: "+items.length+" Einträge; CSV aus Originalformat erstellt");
}
