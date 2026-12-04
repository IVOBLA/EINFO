import test from "node:test";
import assert from "node:assert/strict";
import {socketOriginAllowed,emitAuthorized,isInternalMapRequest,mapScheduleFetch} from "../utils/realtimeSecurity.mjs";

test("Socket-Origin: eigener Host, explizite Origin, fremde Origin und null",()=>{
  assert.equal(socketOriginAllowed({host:"einsatz.example.at",origin:"https://einsatz.example.at"}),true);
  assert.equal(socketOriginAllowed({host:"einsatz.example.at",origin:"https://other.example.at"},new Set(["https://other.example.at"])),true);
  assert.equal(socketOriginAllowed({host:"einsatz.example.at",origin:"https://evil.example.at"}),false);
  assert.equal(socketOriginAllowed({host:"einsatz.example.at",origin:"null"}),false);
  assert.equal(socketOriginAllowed({host:"einsatz.example.at"}),true);
});
test("Private Events nutzen aktuelle Rechte, keine abgelaufenen oder getrennten Sitzungen",async()=>{
  const seen=[];
  const now=Date.now();
  const socket=(id,lastSeen=now,connected=true)=>({connected,request:{sessionId:String(id),session:{userId:id,lastSeen}},emit:(e,d)=>seen.push([id,e,d])});
  const clients=[socket(1),socket(2),socket(3,now-10000),socket(4,now,false),socket(5)];
  await emitAuthorized(clients,"mailbox:changed",{role:"S2"},{getSession:async token=>{const id=Number(token);if(id===5)throw Error("read");if(id===3)return null;return {user:{role:id===1?"S2":"S3"}}},allowed:user=>user.role==="S2"});
  assert.deepEqual(seen,[[1,"mailbox:changed",{role:"S2"}]]);
});
test("Interne Karte: Loopback ohne Token und korrekter Token von extern abgelehnt",()=>{
  const req=(remoteAddress,token)=>({socket:{remoteAddress},headers:{"x-einfo-map-token":token}});
  assert.equal(isInternalMapRequest(req("127.0.0.1",undefined),"secret"),false);
  assert.equal(isInternalMapRequest(req("192.0.2.1","secret"),"secret"),false);
  assert.equal(isInternalMapRequest(req("::ffff:127.0.0.1","secret"),"secret"),true);
});
test("Scheduler gibt Token ausschließlich an exakt eigenen Kartenpfad, keine Redirects",async()=>{
  const seen=[];
  const fetch=mapScheduleFetch(async (url,opts)=>seen.push([url,opts]),"http://127.0.0.1:4040","secret");
  await fetch("http://127.0.0.1:4040/api/internal/feldkirchen-map?hours=24",{method:"GET"});
  await fetch("https://example.at/api/internal/feldkirchen-map",{method:"GET"});
  await fetch("http://127.0.0.1:4040/api/internal/feldkirchen-map-other",{method:"GET"});
  assert.equal(seen[0][1].headers.get("x-einfo-map-token"),"secret");
  assert.equal(seen[0][1].redirect,"error");
  assert.equal(seen[1][1].headers,undefined);
  assert.equal(seen[2][1].headers,undefined);
});
