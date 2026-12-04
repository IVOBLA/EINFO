import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import createThesaurusRouter,{validateThesaurus} from "../routes/thesaurus.js";

test("Thesaurus: validiert, Admin-only, SQL-Fehler ohne Fallback, leere Liste möglich",async()=>{
  let data={entries:[{kurz:"TLF",text:"Tanklöschfahrzeug"}]},actor,offline=false;
  const store={get:async()=>{if(offline)throw Error("offline");return data;},
    update:async(fn,id)=>{if(offline)throw Error("offline");actor=id;return data=fn(data);}};
  const requireAdmin=(req,res,next)=>{if(req.get("X-Admin")!=="yes")return res.sendStatus(403);req.user={id:42};next();};
  const app=express();app.use(express.json());app.use("/api/thesaurus",createThesaurusRouter({store,requireAdmin}));
  const server=await new Promise(r=>{const s=app.listen(0,"127.0.0.1",()=>r(s));});
  const url="http://127.0.0.1:"+server.address().port+"/api/thesaurus";
  const put=(body,admin=true)=>fetch(url,{method:"PUT",headers:{"Content-Type":"application/json","X-Admin":admin?"yes":"no"},body:JSON.stringify(body)});
  try{
    assert.deepEqual(await (await fetch(url)).json(),data);
    assert.equal((await put({entries:[]},false)).status,403);
    assert.equal((await put({entries:[{kurz:"",text:"x"}]})).status,400);
    assert.equal((await put({entries:[{kurz:"A",text:"x"},{kurz:"a",text:"x"}]})).status,400);
    assert.equal((await put({entries:[{kurz:"X",text:" x "}]})).status,200);
    assert.equal(actor,42);assert.deepEqual(data,{entries:[{kurz:"X",text:"x"}]});
    assert.equal((await put({entries:[]})).status,200);
    offline=true;assert.equal((await fetch(url)).status,503);
    assert.equal((await put({entries:[]})).status,503);
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test("Thesaurus begrenzt Textlängen und Zeilenanzahl",()=>{
  assert.throws(()=>validateThesaurus({entries:Array(2001).fill({kurz:"X",text:"y"})}),{status:400});
  assert.throws(()=>validateThesaurus([{kurz:"x".repeat(41),text:"y"}]),{status:400});
  assert.throws(()=>validateThesaurus([{kurz:"x",text:"y".repeat(2001)}]),{status:400});
});
