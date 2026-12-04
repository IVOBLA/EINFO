import test from "node:test";
import assert from "node:assert/strict";
import {validateMailInbox,publicMailInbox} from "../services/configMailInboxStore.mjs";
import {readAndEvaluateInbox} from "../utils/mailEvaluator.mjs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const config={enabled:false,mode:"filesystem",pollSeconds:60,limit:50,allowedFrom:[],deleteAfterRead:false,quietLogMinutes:60,
 imap:{host:"",port:993,user:"",secure:true,mailbox:"INBOX",rejectUnauthorized:true},pop3:{host:"",port:995,user:"",secure:true,rejectUnauthorized:true}};
test("Mailabruf validiert Betriebsparameter und gibt niemals Passwörter aus",()=>{
 assert.deepEqual(validateMailInbox(config),config);
 assert.throws(()=>validateMailInbox({...config,pollSeconds:0}),{status:400});
 assert.throws(()=>validateMailInbox({...config,allowedFrom:["bad@a@b"]}),{status:400});
 assert.throws(()=>validateMailInbox({...config,imap:{...config.imap,user:"a\r\nPASS x"}}),{status:400});
 const shown=publicMailInbox({...config,imap:{...config.imap,pass:"secret"},pop3:{...config.pop3,pass:""}});
 assert.equal(shown.imap.passwordSet,true);assert.equal(shown.pop3.passwordSet,false);
 assert.equal(JSON.stringify(shown).includes("secret"),false);
});
test("Automatik: Quelldatei erst nach dauerhaftem Spool; bis Quittung erneut verarbeitbar",async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"inbox-spool-"));
 const pending=new Map(),seen=new Set(),file=path.join(dir,"mail.eml");
 let fail=true;
 const trackerFactory=async()=>({file:"memory:test",has:id=>seen.has(id),mark:id=>{seen.add(id);pending.delete(id);},save:async()=>{},
   stage:async(id,raw)=>{if(fail)throw Error("DB offline");pending.set(id,Buffer.from(raw).toString("utf8"));},
   queued:async()=>[...pending].map(([id,raw])=>({id,raw,file:null})),identity:id=>"scope:"+id,
   acknowledge:async id=>{pending.delete(id);seen.add(id);}
 });
 const run=()=>readAndEvaluateInbox({mailDir:dir,useImap:false,usePop3:false,deleteAfterRead:true,requireTrackerSave:true,deferMark:true,trackerFactory});
 try{
   await fs.writeFile(file,"From: x@y.at\nSubject: Meldung\n\nTest");
   await assert.rejects(run(),/DB offline/);await fs.access(file);
   fail=false;
   const one=await run();assert.equal(one.mails.length,1);await assert.rejects(fs.access(file),{code:"ENOENT"});
   assert.equal(pending.size,1);
   const retry=await run();assert.equal(retry.mails[0]._inboxKey,one.mails[0]._inboxKey);
   await retry.acknowledge(retry.mails[0]._inboxId);
   assert.equal(pending.size,0);assert.equal((await run()).mails.length,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
