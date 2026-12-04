import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {payloadValidationCommand,verifyPayloadManifest} from "../services/restorePayloadValidation.mjs";

const sha256=b=>createHash("sha256").update(b).digest("hex");
test("Config-Restore prüft fehlende, manipulierte und verlinkte Dateiobjekte",async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"restore-file-check-"));
  try{
    const {marker,sql}=payloadValidationCommand("config");
    assert.match(sql,/public\.file_metadata/);
    const id=randomUUID(),bytes=Buffer.from("CI"),objects=path.join(dataDir,"files",".objects");
    await fs.mkdir(objects,{recursive:true});
    const file=path.join(dataDir,"manifest"),payload=path.join(objects,id);
    const ref={id,bytes:String(bytes.length),sha256:sha256(bytes)};
    await fs.writeFile(file,["EINFO_READY_1",marker+"_BEGIN",JSON.stringify(ref),marker+"_END"].join("\n"));
    const check=()=>verifyPayloadManifest({dataDir,role:"config",file,marker});
    await assert.rejects(check(),{status:409});
    await fs.writeFile(payload,bytes);await check();
    await fs.writeFile(payload,"XX");await assert.rejects(check(),{status:409});
    await fs.unlink(payload);await fs.writeFile(path.join(dataDir,"other"),bytes);
    await fs.symlink(path.join(dataDir,"other"),payload);
    await assert.rejects(check(),{status:409});
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});
test("Core-Restore prüft Versionen, verweigert Pfadtraversal und unvollständige Manifeste",async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"restore-core-check-"));
  try{
    const {marker,sql}=payloadValidationCommand("core");
    assert.match(sql,/attachment_backup_pins/);assert.equal(payloadValidationCommand("geo"),null);
    const id=randomUUID(),key="operational-payloads/"+randomUUID(),root=path.join(dataDir,key);
    const bytes=Buffer.from("operativer Anhang"),ref={id,key,version:"2",bytes:String(bytes.length),sha256:sha256(bytes)};
    const file=path.join(dataDir,"manifest");
    const check=()=>verifyPayloadManifest({dataDir,role:"core",file,marker});
    const write=(row,end=true)=>fs.writeFile(file,[marker+"_BEGIN",JSON.stringify(row),...(end?[marker+"_END"]:[])].join("\n"));
    await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,"2-"+id),bytes);
    await write(ref);await check();
    await write({...ref,key:"operational-payloads/../../secret"});await assert.rejects(check(),{status:409});
    await write({...ref,version:"1"});await assert.rejects(check(),{status:409});
    await write(ref,false);await assert.rejects(check(),{status:409});
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});

test("Core database restore also validates the immutable initialsetup archive receipts",async()=>{
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),"core-archive-check-"));
  try{
    const {marker,sql}=payloadValidationCommand("core");assert.match(sql,/initialsetup_history/);assert.match(sql,/manual_archive_history/);
    const id=randomUUID(),name="core-"+id+".zip",bytes=Buffer.from("verified archive");
    const ref={kind:"archive",id,name,bytes:String(bytes.length),sha256:sha256(bytes)},file=path.join(dataDir,"manifest");
    const dir=path.join(dataDir,"archive","operational-core"),target=path.join(dir,name);
    await fs.mkdir(dir,{recursive:true});
    const check=()=>verifyPayloadManifest({dataDir,role:"core",file,marker});
    await fs.writeFile(file,[marker+"_BEGIN",JSON.stringify(ref),marker+"_END"].join("\n"));
    await assert.rejects(check(),{status:409});await fs.writeFile(target,bytes);await check();
    await fs.writeFile(target,"bad");await assert.rejects(check(),{status:409});
  }finally{await fs.rm(dataDir,{recursive:true,force:true});}
});
