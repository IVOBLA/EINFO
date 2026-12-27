// Disposable CI PostgreSQL only (EINFO_DB_INTEGRATION=1). Startet server.js gegen frisch provisionierte
// Datenbanken und prüft die Lagekarte-Verknüpfung (AP2/AP3) sowie Verantwortliche je Kachel (AP7)
// über die echte HTTP-Schnittstelle: Abnahmeszenarien A02–A09, A19–A22 (Serverseite).
import test from "node:test";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import net from "node:net";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {provisionDatabaseArchitecture} from "../db/provision.mjs";
import {DATABASE_ROLES,databaseName} from "../db/registry.mjs";
import {scopeHeader} from "../routes/operationalHttp.mjs";

const lid="0b6c3d0e-1111-4222-8333-944455556666";
const lid2="5d1c2f3a-2222-4333-9444-a55566667777";
const square=[[14.08,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.73],[14.08,46.72]];
const moved=square.map(([x,y])=>[x+0.01,y]);

test("Lagekarte-Verknüpfung und Verantwortliche über die Core-HTTP-Schnittstelle",{
  skip:process.env.EINFO_DB_INTEGRATION!=="1",timeout:300000
},async()=>{
  const {default:pg}=await import("pg");
  const cfg={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),user:"einfo_ci",password:process.env.PGPASSWORD};
  const connect=async database=>{const client=new pg.Client({...cfg,database});await client.connect();return client;};
  const admin=await connect("einfo_ci");
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-lagekarte-link-"));
  let child,logs="",env;
  try{
    env=await provisionDatabaseArchitecture({admin,connectOwner:connect,host:cfg.host,port:cfg.port});
    const settings=await connect("einfo_config");
    try{await settings.query("INSERT INTO public.module_settings(module,revision,settings,changed_by) VALUES('weather',1,'{\"enabled\":false}'::jsonb,'ci-fixture'),('pegel',1,'{\"enabled\":false}'::jsonb,'ci-fixture') ON CONFLICT(module) DO UPDATE SET settings=EXCLUDED.settings,revision=module_settings.revision+1");}
    finally{await settings.end();}
    const source=fileURLToPath(new URL("../",import.meta.url)),server=path.join(root,"server"),data=path.join(root,"data");
    await fs.mkdir(server);await fs.mkdir(data);
    for(const file of await fs.readdir(source)){
      if(["node_modules","data","dist","test","dot.env","dot.env.local",".env",".ENV"].includes(file))continue;
      await fs.cp(path.join(source,file),path.join(server,file),{recursive:true});
    }
    await fs.symlink(path.join(source,"..","node_modules"),path.join(root,"node_modules"),"junction");
    if(await fs.stat(path.join(source,"node_modules")).catch(()=>null))
      await fs.symlink(path.join(source,"node_modules"),path.join(server,"node_modules"),"junction");
    const listener=net.createServer();listener.listen(0,"127.0.0.1");await once(listener,"listening");
    const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
    child=spawn(process.execPath,[path.join(server,"server.js")],{cwd:server,env:{
      ...process.env,...env,NODE_ENV:"production",CHATBOT_AUTOSTART:"0",DATA_DIR:data,PORT:String(port),BACKUP_AUTO:"off",
      EINFO_INTERNAL_SERVICE_TOKEN:"isolated-lagekarte-token",KANBAN_COOKIE_SECURE:"0",KANBAN_LOG_DIR:path.join(root,"test-logs")
    },stdio:["ignore","pipe","pipe"]});
    child.stdout.on("data",chunk=>{logs=(logs+chunk).slice(-30000);});
    child.stderr.on("data",chunk=>{logs=(logs+chunk).slice(-30000);});
    const base="http://127.0.0.1:"+port;
    for(let n=0;;n++){
      if(child.exitCode!==null||n>200)assert.fail("Serverstart fehlgeschlagen: "+logs);
      try{if((await fetch(base+"/api/user/master/state",{signal:AbortSignal.timeout(500)})).ok)break;}catch{}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    let cookie;
    async function request(url,{method="GET",body,scope,headers={},expected=200}={}){
      const res=await fetch(base+url,{method,headers:{...headers,...(cookie?{Cookie:cookie}:{}),
        ...(scope?{[scopeHeader]:JSON.stringify(scope)}:{}),...(body?{"Content-Type":"application/json"}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10000)});
      const raw=await res.text();
      if(Array.isArray(expected)?!expected.includes(res.status):res.status!==expected)assert.fail(`${method} ${url}: ${res.status} ${raw}\n${logs.slice(-3000)}`);
      let result;try{result=JSON.parse(raw);}catch{result=raw;}
      return {result,headers:res.headers,status:res.status};
    }
    const login=async name=>{cookie=(await request("/api/user/login",{method:"POST",body:{username:name,password:name+"-123"}})).headers.get("set-cookie").split(";")[0];return cookie;};
    await request("/api/user/master/setup",{method:"POST",body:{password:"ci-master-123",adminUser:"ci-admin",adminPass:"ci-admin-123"}});
    await login("ci-admin");
    await request("/api/user/users",{method:"POST",body:{username:"ci-s2",password:"ci-s2-123",displayName:"CI S2",role:"S2"}});
    await request("/api/user/users",{method:"POST",body:{username:"ci-ltstb",password:"ci-ltstb-123",displayName:"CI LTSTB",role:"LTSTB"}});
    const roles=(await request("/api/user/roles")).result.roles;
    if(!roles.some(r=>r.id==="S1"))await request("/api/user/roles",{method:"PUT",body:{roles:[...roles,{id:"S1",label:"S1",apps:{einsatzboard:"view"}}]}});
    await request("/api/user/users",{method:"POST",body:{username:"ci-s1",password:"ci-s1-123",displayName:"CI S1",role:"S1"}});
    // Kontakte (Config): einer für alle sichtbar, einer nur für LTSTB.
    const publicContact=Number((await request("/api/contacts",{method:"POST",expected:201,body:{display_name:"Eva Leitner",role_function:"Leiter Bereitstellungsraum",
      channels:[{type:"phone",value:"+43 4276 111"},{type:"funk",value:"Florian Feldkirchen 1"}]}})).result.id);
    const hiddenContact=Number((await request("/api/contacts",{method:"POST",expected:201,body:{display_name:"Geheim",visible_roles:["LTSTB"],
      channels:[{type:"phone",value:"+43 4276 999"}]}})).result.id);

    await login("ci-s2");
    const scope=JSON.parse((await request("/api/board")).headers.get(scopeHeader));
    const count=async()=>Object.values((await request("/api/board")).result.columns).reduce((s,c)=>s+c.items.length,0);

    // Ohne Anmeldung bzw. ohne Arbeitsbereich keine Änderung (A07).
    const s2Cookie=cookie;cookie=null;
    await request("/api/lagekarte/links",{expected:401});
    cookie=s2Cookie;
    await request("/api/cards",{method:"POST",body:{title:"ohne Scope",cardKind:"section",mapLink:{lid,geometry:{type:"Polygon",coordinates:[square]}}},expected:428});

    // Ungültige Geometrie: keine Kachel, keine Phantomverknüpfung.
    await request("/api/cards",{method:"POST",scope,expected:400,body:{title:"kaputt",cardKind:"section",
      mapLink:{lid,geometry:{type:"Polygon",coordinates:[[[14,46],[14.1,46.1],[14.1,46],[14,46.1],[14,46]]]}}}});
    await request("/api/cards",{method:"POST",scope,expected:400,body:{title:"Punkt als Abschnitt",cardKind:"section",
      mapLink:{lid,geometry:{type:"Point",coordinates:[14,46]}}}});
    assert.equal(await count(),0);

    // A02: Übernahme als Einsatzabschnitt – genau eine Kachel, Position aus der Fläche.
    const body={title:"EA Nord",cardKind:"section",areaColor:"#c62828",mapLink:{lid,geometry:{type:"Polygon",coordinates:[square]},style:{color:"#c62828",weight:4,fillOpacity:0.2}}};
    const created=(await request("/api/cards",{method:"POST",scope,body})).result;
    assert.equal(created.card.cardKind,"section");
    assert.deepEqual(created.card.mapLink,{lid,mapRevision:1,geometryType:"Polygon"});
    assert.deepEqual([created.card.latitude,created.card.longitude],[46.725,14.09]);
    assert.notEqual(created.card.id,lid,"Kachel-ID ist nicht die Verknüpfungs-ID");
    // A08: Mehrfachklick/Netzwiederholung liefert dieselbe Kachel.
    const replay=(await request("/api/cards",{method:"POST",scope,body})).result;
    assert.equal(replay.card.id,created.card.id);
    assert.equal(await count(),1);
    // Ein zweiter Benutzer kann dieselbe Zeichnung nicht doppelt anlegen.
    await login("ci-ltstb");
    await request("/api/cards",{method:"POST",scope,body,expected:[403,409]});
    await login("ci-s2");
    assert.equal(await count(),1);

    // A03: Grenze verschieben; veraltete Revision wird erkannt, nichts still überschrieben.
    let links=(await request("/api/lagekarte/links")).result.links;
    assert.equal(links.length,1);
    assert.deepEqual({title:links[0].title,color:links[0].color,mapRevision:links[0].mapRevision},{title:"EA Nord",color:"#c62828",mapRevision:1});
    const patched=(await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,body:{mapRevision:1,geometry:{type:"Polygon",coordinates:[moved]}}})).result;
    assert.equal(patched.link.mapRevision,2);
    assert.deepEqual([patched.card.latitude,patched.card.longitude],[46.725,14.1],"aus der Fläche abgeleitete Position folgt");
    await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,body:{mapRevision:1,geometry:{type:"Polygon",coordinates:[square]}},expected:409});
    await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,body:{geometry:{type:"Polygon",coordinates:[square]}},expected:428});
    links=(await request("/api/lagekarte/links")).result.links;
    assert.deepEqual(links[0].geometry.coordinates[0],moved);
    // Unveränderte Geometrie erzeugt keine neue Revision (keine Endlosschleife durch Echos).
    assert.equal((await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,body:{mapRevision:2,geometry:{type:"Polygon",coordinates:[moved]}}})).result.unchanged,true);

    // A04: Umbenennung in ESAS erscheint im Lesemodell der Lagekarte.
    await request(`/api/cards/${created.card.id}`,{method:"PATCH",scope,body:{title:"EA Nord-Ost",revision:patched.card.revision}});
    links=(await request("/api/lagekarte/links")).result.links;
    assert.equal(links[0].title,"EA Nord-Ost");
    assert.equal(links[0].mapRevision,2,"Umbenennung ändert die Geometrierevision nicht");

    // A05: bestehenden Abschnitt verknüpfen – keine Neuanlage, Status/Position unverändert.
    const existing=(await request("/api/cards",{method:"POST",scope,body:{title:"EA Süd",cardKind:"section",columnId:"in-bearbeitung",latitude:46.6,longitude:14.2,location:"Hauptplatz 1"}})).result.card;
    await request("/api/lagekarte/links",{method:"POST",scope,body:{incidentId:existing.id,lid:lid2,geometry:{type:"Polygon",coordinates:[square]}},expected:428});
    const linked=(await request("/api/lagekarte/links",{method:"POST",scope,body:{incidentId:existing.id,revision:existing.revision,lid:lid2,geometry:{type:"Polygon",coordinates:[square]}}})).result;
    assert.equal(linked.card.id,existing.id);
    assert.deepEqual([linked.card.latitude,linked.card.longitude,linked.card.location],[46.6,14.2,"Hauptplatz 1"],"vorhandene Position/Adresse bleibt");
    assert.equal(await count(),2);
    // Dieselbe Zeichnung an eine andere Kachel: abgelehnt.
    await request("/api/lagekarte/links",{method:"POST",scope,expected:409,body:{incidentId:existing.id,revision:linked.card.revision,lid,geometry:{type:"Polygon",coordinates:[square]}}});

    // A07: tatsächliche lesende Rolle – alle drei Schreibmethoden werden verweigert,
    // obwohl Anmeldung, Arbeitsbereich, Revision und Geometrie gültig sind.
    await login("ci-s1");
    assert.equal((await request("/api/lagekarte/links")).result.canEdit,false);
    await request("/api/lagekarte/links",{method:"POST",scope,expected:403,body:{incidentId:existing.id,revision:linked.card.revision,lid:randomUUID(),geometry:{type:"Polygon",coordinates:[square]}}});
    await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,expected:403,body:{mapRevision:2,geometry:{type:"Polygon",coordinates:[moved]}}});
    await request(`/api/lagekarte/links/${lid}`,{method:"DELETE",scope,expected:403});
    await login("ci-s2");
    assert.equal((await request("/api/lagekarte/links")).result.canEdit,true);

    // A09: Verknüpfung aufheben – Kachel bleibt bestehen.
    const unlinked=(await request(`/api/lagekarte/links/${lid2}`,{method:"DELETE",scope})).result;
    assert.equal(unlinked.unlinked,true);
    assert.equal(unlinked.card.mapLink,null);
    assert.equal(await count(),2);
    assert.equal((await request(`/api/lagekarte/links/${lid2}`,{method:"DELETE",scope})).result.unlinked,false,"wiederholtes Aufheben ist harmlos");
    assert.equal((await request("/api/lagekarte/links")).result.links.length,1);

    // „Fläche entfernen“ in der ESAS-Karte: Kachel bleibt, die Kennung meldet den Lagekarten das Entfernen.
    const areaLid=randomUUID();
    const freeArea=(await request("/api/cards",{method:"POST",scope,body:{title:"Bereitstellungsraum",cardKind:"area"}})).result.card;
    await request("/api/lagekarte/links",{method:"POST",scope,body:{incidentId:freeArea.id,revision:freeArea.revision,lid:areaLid,
      geometry:{type:"Polygon",coordinates:[square]},style:{color:"#2563eb",fillColor:"#2563eb",weight:3,fillOpacity:0.2}}});
    assert.deepEqual((await request("/api/lagekarte/links")).result.removed,[]);
    const removedArea=(await request(`/api/lagekarte/links/${areaLid}`,{method:"DELETE",scope,body:{removeDrawing:true}})).result;
    assert.equal(removedArea.card.mapLink,null);
    const afterRemoval=(await request("/api/lagekarte/links")).result;
    assert.deepEqual(afterRemoval.removed,[areaLid]);
    assert.equal(afterRemoval.links.some(l=>l.lid===areaLid),false);
    assert.equal(await count(),3);
    // Der Vermerk bleibt nach dem Leeren der Spalte Erledigt für später geöffnete Lagekarten erhalten.
    await request(`/api/cards/${freeArea.id}/move`,{method:"POST",scope,body:{revision:removedArea.card.revision,from:"neu",to:"erledigt",toIndex:0}});
    await request("/api/cards/erledigt",{method:"DELETE",scope});
    assert.equal(await count(),2);
    assert.deepEqual((await request("/api/lagekarte/links")).result.removed,[areaLid]);

    // A19/A20: Verantwortlicher – manuell, aus der Kontaktdatenbank, Wechsel, Entfernen.
    let card=(await request("/api/board")).result.columns["in-bearbeitung"].items.find(c=>c.id===existing.id);
    card=(await request(`/api/cards/${existing.id}`,{method:"PATCH",scope,body:{revision:card.revision,responsible:{name:"Max Muster",function:"Abschnittsleiter",channel:{type:"phone",value:"0664 1"}}}})).result.card;
    assert.deepEqual(card.responsible,{source:"manual",name:"Max Muster",function:"Abschnittsleiter",channel:{type:"phone",value:"0664 1",label:""}});
    await request(`/api/cards/${existing.id}`,{method:"PATCH",scope,expected:404,body:{revision:card.revision,responsible:{contactId:hiddenContact}}});
    await request(`/api/cards/${existing.id}`,{method:"PATCH",scope,expected:400,body:{revision:card.revision,responsible:{contactId:publicContact,channel:{value:"0800 erfunden"}}}});
    card=(await request(`/api/cards/${existing.id}`,{method:"PATCH",scope,body:{revision:card.revision,responsible:{contactId:publicContact,channel:{value:"Florian Feldkirchen 1"}}}})).result.card;
    assert.deepEqual(card.responsible,{source:"contact",contactId:publicContact,name:"Eva Leitner",function:"Leiter Bereitstellungsraum",channel:{type:"radio",value:"Florian Feldkirchen 1",label:""}});
    assert.equal(card.columnId??"in-bearbeitung","in-bearbeitung");
    // A22: Kontakt wird eingeschränkt – S2 sieht die Kontaktmöglichkeit nicht mehr, Kachel bleibt.
    await login("ci-admin");
    await request(`/api/contacts/${publicContact}`,{method:"POST",body:{display_name:"Eva Leitner",visible_roles:["LTSTB"],channels:[{type:"funk",value:"Florian Feldkirchen 1"}]}});
    await login("ci-s2");
    card=(await request("/api/board")).result.columns["in-bearbeitung"].items.find(c=>c.id===existing.id);
    assert.deepEqual(card.responsible,{source:"contact",name:"Eva Leitner",function:"Leiter Bereitstellungsraum",channel:null,channelHidden:true});
    // Auch Schreibantworten (z. B. Verschieben) legen die verborgene Kontaktmöglichkeit nicht offen.
    const movedCard=(await request(`/api/cards/${existing.id}/move`,{method:"POST",scope,body:{revision:card.revision,from:"in-bearbeitung",to:"neu",toIndex:0}})).result.card;
    assert.equal(movedCard.responsible.channel,null);
    assert.equal(JSON.stringify(movedCard).includes("Florian Feldkirchen 1"),false);
    card=movedCard;
    // Kontakt gelöscht: Kachel und Angaben bleiben, Stammsatz als fehlend gekennzeichnet.
    await login("ci-admin");
    await request(`/api/contacts/${publicContact}`,{method:"DELETE"});
    await login("ci-s2");
    card=(await request("/api/board")).result.columns["neu"].items.find(c=>c.id===existing.id);
    assert.equal(card.responsible.contactMissing,true);
    assert.equal(card.content,"EA Süd");
    card=(await request(`/api/cards/${existing.id}`,{method:"PATCH",scope,body:{revision:card.revision,responsible:null}})).result.card;
    assert.equal(card.responsible,null);

    // Ausdrücklich gesetzte Position bleibt, auch wenn die Fläche danach geändert wird (Codex #1012).
    let first=(await request("/api/board")).result.columns.neu.items.find(c=>c.id===created.card.id);
    first=(await request(`/api/cards/${first.id}`,{method:"PATCH",scope,body:{revision:first.revision,latitude:47.5,longitude:15.5}})).result.card;
    const before=(await request("/api/lagekarte/links")).result.links.find(l=>l.lid===lid);
    const geoAfter=(await request(`/api/lagekarte/links/${lid}`,{method:"PATCH",scope,body:{mapRevision:before.mapRevision,geometry:{type:"Polygon",coordinates:[square]}}})).result.card;
    assert.deepEqual([geoAfter.latitude,geoAfter.longitude],[47.5,15.5]);

    // Historie: eigene Aktionen, kein Statuswechsel durch Zeichenvorgänge.
    const db=await connect("einfo_core");
    try{
      const actions=(await db.query("SELECT action FROM public.incident_history WHERE incident_id=$1 ORDER BY revision",[existing.id])).rows.map(r=>r.action);
      assert.deepEqual(actions,["create","map-link","map-unlink","responsible","responsible","status","responsible"]);
      const firstActions=(await db.query("SELECT action FROM public.incident_history WHERE incident_id=$1 ORDER BY revision",[created.card.id])).rows.map(r=>r.action);
      assert.deepEqual(firstActions,["create","map-geometry","update","update","map-geometry"]);
    }finally{await db.end();}

    // A15: Erledigt leeren archiviert Karte und Metadaten, entfernt sie aber aus dem Lesemodell.
    const responsible={name:"CI Abschnittsleiter",function:"Leiter",channel:{type:"radio",value:"CI Funk"}};
    const withResponsible=(await request(`/api/cards/${created.card.id}`,{method:"PATCH",scope,body:{revision:geoAfter.revision,responsible}})).result.card;
    await request(`/api/cards/${created.card.id}/move`,{method:"POST",scope,body:{revision:withResponsible.revision,from:"neu",to:"erledigt",toIndex:0}});
    await request("/api/cards/erledigt",{method:"DELETE",scope});
    assert.equal((await request("/api/lagekarte/links")).result.links.some(l=>l.lid===lid),false);
    const archivedDb=await connect("einfo_core");
    try {
      const row=(await archivedDb.query("SELECT archived_at,details FROM public.incidents WHERE id=$1",[created.card.id])).rows[0];
      assert.ok(row.archived_at);
      assert.equal(row.details.mapLink.lid,lid);
      assert.equal(row.details.responsible.name,responsible.name);
    } finally { await archivedDb.end(); }
    await login("ci-admin");
    await request("/api/reset",{method:"POST",scope});
    await login("ci-s2");
    const recreated=(await request("/api/cards",{method:"POST",scope,body})).result.card;
    assert.equal(recreated.mapLink.lid,lid);

    // A17: dieselbe Schnittstelle in allen Betriebsarten, ohne eigene Stabslogik.
    const currentScope=async()=>JSON.parse((await request("/api/board")).headers.get(scopeHeader));
    async function linkAndEdit(mode,workScope) {
      const id=randomUUID();
      const card=(await request("/api/cards",{method:"POST",scope:workScope,body:{title:"CI "+mode,cardKind:"section"}})).result.card;
      const link=(await request("/api/lagekarte/links",{method:"POST",scope:workScope,body:{incidentId:card.id,revision:card.revision,lid:id,geometry:{type:"Polygon",coordinates:[square]}}})).result;
      assert.equal(link.card.mapLink.lid,id);
      const edit=(await request(`/api/lagekarte/links/${id}`,{method:"PATCH",scope:workScope,body:{mapRevision:1,geometry:{type:"Polygon",coordinates:[moved]}}})).result;
      assert.equal(edit.link.mapRevision,2);
      assert.deepEqual((await request("/api/lagekarte/links")).result.links.find(l=>l.lid===id).geometry.coordinates,[moved]);
      return id;
    }
    await linkAndEdit("Normalbetrieb",scope);
    await login("ci-ltstb");
    const generation=randomUUID();
    // Lifecycle-Request-ID wird wie beim realen Board über den Header übergeben.
    await request("/api/protocol/stab/hochfahren",{method:"POST",scope,headers:{"X-EINFO-Lifecycle-Request":generation},body:{einsatztitel:"CI Lagekarte",exercise:true}});
    const activeScope=await currentScope();
    await linkAndEdit("Aktiver Stab",activeScope);
    await request("/api/protocol/einsatz/beenden",{method:"POST",scope:activeScope});
    const counts=async()=>{
      const db=await connect("einfo_core");
      try { return (await db.query("SELECT (SELECT count(*) FROM public.einfo_etb) AS etb,(SELECT count(*) FROM public.einfo_etb_candidates) AS candidates,(SELECT count(*) FROM public.protocol_entries) AS gz")).rows[0]; }
      finally { await db.end(); }
    };
    const endedBefore=await counts();
    const endedLid=await linkAndEdit("Beendeter Stab",activeScope);
    assert.deepEqual(await counts(),endedBefore,"Zeichenvorgänge nach Stabsende erzeugen weder ETB noch Geschäftsbuch");
    await login("ci-admin");
    await request("/api/admin/demo-mode",{method:"PUT",scope:activeScope,body:{enabled:true}});
    await linkAndEdit("Demomodus",activeScope);
    await request("/api/admin/demo-mode",{method:"PUT",scope:activeScope,body:{enabled:false}});
    // Initialsetup löscht den aktiven Arbeitsbereich; der Link-Index ist danach frei.
    await request("/api/user/admin/initialsetup",{method:"POST",scope:activeScope,headers:{"X-EINFO-Lifecycle-Request":randomUUID()}});
    const resetScope=await currentScope();
    assert.equal((await request("/api/lagekarte/links")).result.links.length,0);
    const resetCard=(await request("/api/cards",{method:"POST",scope:resetScope,body:{title:"CI nach Initialsetup",cardKind:"section",mapLink:{lid:endedLid,geometry:{type:"Polygon",coordinates:[square]}}}})).result.card;
    assert.equal(resetCard.mapLink.lid,endedLid);
  }finally{
    if(child&&child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await once(child,"exit");}
    await fs.rm(root,{recursive:true,force:true});
    // Wegwerf-Datenbanken und -Rollen entfernen, damit weitere CI-Schritte frisch provisionieren.
    if(env){
      for(const role of [...DATABASE_ROLES].reverse())await admin.query(`DROP DATABASE IF EXISTS "${databaseName(role)}" WITH (FORCE)`);
      for(const prefix of ["CORE","GEO","CONFIG","CHATBOT_GEO","CHATBOT_CONFIG","IMPORT","BACKUP_CORE","BACKUP_CONFIG","BACKUP_GEO"])
        await admin.query(`DROP ROLE IF EXISTS "${env[`EINFO_DB_${prefix}_USER`]}"`);
    }
    await admin.end();
  }
});
