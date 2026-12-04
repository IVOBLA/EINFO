import test from "node:test";
import assert from "node:assert/strict";
import {WEB_SEARCH_DEFAULTS as defaults,cleanWebSearchConfig} from "../utils/webSearchConfig.mjs";
test("web search policy rejects unexpected keys, credentials and unsupported settings",()=>{
  assert.deepEqual(cleanWebSearchConfig(defaults),defaults);
  for(const patch of [{ollamaApiKey:"secret"},{maxResults:100},{provider:"other"},{searxngUrl:"file:///etc/passwd"},
    {searxngUrl:"https://name:secret@example.invalid"},{sources:[{...defaults.sources[0],secret:"x"}]}])
    assert.throws(()=>cleanWebSearchConfig({...defaults,...patch}),{status:400});
});

test("Web search API is admin-only, audits actor and does not accept secrets",async t=>{
  const {default:express}=await import("express");
  const {createAdminWebSearchRoutes}=await import("../routes/adminWebSearch.js");
  let current=defaults,actor,offline=false;
  const store={get:async()=>{if(offline)throw Error("offline");return current;},
    update:async(transform,id)=>{if(offline)throw Error("offline");actor=id;return current=transform(current);}};
  const app=express();
  app.use(express.json());
  app.use((req,_res,next)=>{req.user={id:42,roles:[req.get("x-role")||"S3"]};next();});
  app.use("/web",createAdminWebSearchRoutes({store}));
  const server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url="http://127.0.0.1:"+server.address().port+"/web/config";
  const admin={"x-role":"Admin","Content-Type":"application/json"};
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url,{headers:admin})).status,200);
  const put=config=>fetch(url,{method:"PUT",headers:admin,body:JSON.stringify({config})});
  assert.equal((await put({...defaults,ollamaApiKey:"secret"})).status,400);
  assert.equal(actor,undefined);
  assert.equal((await put({...defaults,maxResults:3})).status,200);
  assert.equal(actor,42);
  assert.equal(current.maxResults,3);
  offline=true;
  assert.equal((await fetch(url,{headers:admin})).status,503);
  assert.equal((await put(defaults)).status,503);
});
