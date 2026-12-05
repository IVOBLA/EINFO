import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {prepareSystemPackageFiles} from "../services/systemPackageFiles.mjs";

test("file publication preserves previous bytes and rejects unexpected new-file conflicts",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"einfo-package-files-"));
  try{
    const dataDir=path.join(dir,"data"),filesRoot=path.join(dir,"staged"),workDir=path.join(dataDir,"backups","work");
    const object="files/.objects/"+randomUUID();
    const entries=Object.entries({"custom.txt":"new-data",[object]:"new-object"}).map(([path,content])=>({path,content,size:Buffer.byteLength(content),sha256:createHash("sha256").update(content).digest("hex")}));
    await fs.mkdir(path.dirname(workDir),{recursive:true});
    await fs.mkdir(path.join(filesRoot,"files",".objects"),{recursive:true});
    await fs.writeFile(path.join(dataDir,"custom.txt"),"old-data");
    for(const e of entries)await fs.writeFile(path.join(filesRoot,e.path),e.content);
    await fs.writeFile(path.join(filesRoot,".esas-backup.json"),JSON.stringify({entries}));
    const files=await prepareSystemPackageFiles({dataDir,filesRoot,workDir});
    assert.equal(await fs.readFile(path.join(dataDir,"custom.txt"),"utf8"),"old-data");
    assert.equal(files.count,2);
    await fs.mkdir(path.join(dataDir,"files",".objects"),{recursive:true});
    await fs.writeFile(path.join(dataDir,object),"unexpected");
    await assert.rejects(files.publish(),{code:"EEXIST"});
    assert.equal(await fs.readFile(path.join(dataDir,object),"utf8"),"unexpected");
    assert.equal(await fs.readFile(path.join(workDir,"previous","custom.txt"),"utf8"),"old-data");
    assert.equal(await fs.readFile(path.join(dataDir,"custom.txt"),"utf8"),"new-data");
    assert.equal(await fs.readFile(path.join(workDir,"incoming",object),"utf8"),"new-object");
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(workDir,"plan.json"),"utf8")).plan,[{rel:"custom.txt",hadOld:true},{rel:object,hadOld:false}]);
    await assert.rejects(prepareSystemPackageFiles({dataDir,filesRoot,workDir:workDir+"-again"}),{status:409});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
