import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {assertDeployRuntimeRestored} from "../../server/utils/deployRuntimeGuard.mjs";
import {User_initStore, User_setupMaster, User_lockMaster, User_authenticateLoose} from "../../server/User_store.mjs";

const helper=fileURLToPath(new URL("../deployRuntimeData.sh",import.meta.url));
const canRun=process.platform==="linux"&&spawnSync("git",["--version"]).status===0&&spawnSync("bash",["--version"]).status===0;
function run(cmd,args,cwd){
  const r=spawnSync(cmd,args,{cwd,encoding:"utf8"});
  assert.equal(r.status,0,r.stderr);
  return r.stdout;
}
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-deploy-data-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const data=path.join(root,"server/data"), git=(...args)=>run("git",args,root);
  fs.mkdirSync(path.join(data,"user"),{recursive:true});
  git("init","-b","main");git("config","user.email","test@example.invalid");git("config","user.name","Test");
  return {root,data,git};
}

test("Git update removing tracked auth files preserves actual administrator login and all runtime data",{skip:!canRun},async t=>{
  const {root,data,git}=fixture(t);
  User_initStore(data);
  t.after(()=>User_lockMaster());
  await User_setupMaster("fixture-master",{username:"admin",password:"deployed-password"});
  User_lockMaster();
  for(const name of ["protocol.csv","conf.json"])fs.writeFileSync(path.join(data,name),"repository defaults");
  fs.writeFileSync(path.join(root,"code.txt"),"old code");
  git("add",".");git("commit","-m","old tree with tracked runtime files");
  git("checkout","-b","incoming");
  git("rm","-r","server/data/user");git("rm","server/data/protocol.csv");
  fs.writeFileSync(path.join(data,"conf.json"),"new defaults");
  fs.writeFileSync(path.join(data,"new-default.json"),"new checkout file");
  fs.writeFileSync(path.join(root,"code.txt"),"new code");
  git("add",".");git("commit","-m","remove tracked credentials");
  git("checkout","main");
  // Existing installation differs from the repository snapshot.
  fs.writeFileSync(path.join(data,"protocol.csv"),"actual current messages");
  fs.writeFileSync(path.join(data,"conf.json"),"site configuration");
  fs.writeFileSync(path.join(data,"untracked.txt"),"actual runtime file");
  fs.writeFileSync(path.join(root,"code.txt"),"local code edit");
  const names=fs.readdirSync(path.join(data,"user"));
  const before=names.map(n=>fs.readFileSync(path.join(data,"user",n)));
  const inode=fs.statSync(data).ino;
  run("bash",["-ec",`
    source "$1"
    trap einfo_deploy_restore_runtime_data EXIT
    einfo_deploy_hold_runtime_data "$2"
    einfo_deploy_prepare_checkout "$2"
    git -C "$2" stash push -m code-only -- . ':(exclude)server/data'
    git -C "$2" merge --ff-only incoming
    einfo_deploy_restore_runtime_data
  `,"test",helper,root],root);
  assert.equal(fs.readFileSync(path.join(root,"code.txt"),"utf8"),"new code");
  assert.equal(fs.statSync(data).ino,inode,"original live directory itself is restored");
  assert.deepEqual(names.map(n=>fs.readFileSync(path.join(data,"user",n))),before);
  assert.equal(fs.readFileSync(path.join(data,"protocol.csv"),"utf8"),"actual current messages");
  assert.equal(fs.readFileSync(path.join(data,"conf.json"),"utf8"),"site configuration");
  assert.equal(fs.readFileSync(path.join(data,"untracked.txt"),"utf8"),"actual runtime file");
  assert.equal(fs.existsSync(path.join(data,"new-default.json")),false);
  assert.equal(fs.readdirSync(path.join(root,"server")).filter(n=>n.startsWith(".deploy-runtime.")).length,0);
  assert.doesNotMatch(git("stash","show","--name-only"),/server\/data/);
  User_initStore(data);
  assert.equal((await User_authenticateLoose("admin","deployed-password")).role,"Admin");
  assert.equal(await User_authenticateLoose("admin","incorrect"),null);
});
test("failure during Git operation restores exact runtime directory via EXIT trap",{skip:!canRun},t=>{
  const {root,data,git}=fixture(t);
  fs.writeFileSync(path.join(data,"actual.txt"),"default");
  git("add",".");git("commit","-m","tracked default");
  fs.writeFileSync(path.join(data,"actual.txt"),"live");
  const result=spawnSync("bash",["-ec",`
    source "$1"
    trap einfo_deploy_restore_runtime_data EXIT
    einfo_deploy_hold_runtime_data "$2"
    einfo_deploy_prepare_checkout "$2"
    git -C "$2" merge --ff-only missing-ref
  `,"test",helper,root],{cwd:root,encoding:"utf8"});
  assert.notEqual(result.status,0);
  assert.equal(fs.readFileSync(path.join(data,"actual.txt"),"utf8"),"live");
  assert.deepEqual(fs.readdirSync(path.join(root,"server")),["data"]);
});
test("symlinked data directory is refused without modifying its target",{skip:!canRun},t=>{
  const {root,data}=fixture(t);
  const target=path.join(root,"external");
  fs.renameSync(data,target);fs.symlinkSync(target,data,"dir");
  fs.writeFileSync(path.join(target,"secret"),"keep");
  const result=spawnSync("bash",["-ec",'source "$1"; einfo_deploy_hold_runtime_data "$2"',"test",helper,root],{cwd:root});
  assert.notEqual(result.status,0);
  assert.equal(fs.readFileSync(path.join(target,"secret"),"utf8"),"keep");
  assert.equal(fs.lstatSync(data).isSymbolicLink(),true);
});

test("interrupted deployment blocks startup and another deployment; original data retained",{skip:!canRun},t=>{
  const {root,data}=fixture(t);
  const server=path.join(root,"server");
  fs.writeFileSync(path.join(data,"real.txt"),"real");
  run("bash",["-ec",'source "$1"; einfo_deploy_hold_runtime_data "$2"',"test",helper,root],root);
  const held=fs.readdirSync(server).find(n=>n.startsWith(".deploy-runtime."));
  assert.ok(held);
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data,"default.txt"),"checkout");
  assert.throws(()=>assertDeployRuntimeRestored(server),/Unterbrochenes Deployment/);
  const retry=spawnSync("bash",["-ec",'source "$1"; einfo_deploy_hold_runtime_data "$2"',"test",helper,root],{cwd:root});
  assert.notEqual(retry.status,0);
  assert.equal(fs.readFileSync(path.join(server,held,"data","real.txt"),"utf8"),"real");
  assert.equal(fs.readFileSync(path.join(data,"default.txt"),"utf8"),"checkout");
});

test("guard is acquired before moving data; parallel command cannot claim it",{skip:!canRun},t=>{
  const {root,data}=fixture(t);
  fs.writeFileSync(path.join(data,"live.txt"),"live");
  run("bash",["-ec",'source "$1"; einfo_deploy_begin_runtime_guard "$2"',"test",helper,root],root);
  const result=spawnSync("bash",["-ec",'source "$1"; einfo_deploy_begin_runtime_guard "$2"',"test",helper,root],{cwd:root});
  assert.notEqual(result.status,0);
  assert.equal(fs.readFileSync(path.join(data,"live.txt"),"utf8"),"live");
  assert.throws(()=>assertDeployRuntimeRestored(path.join(root,"server")),/Unterbrochenes Deployment/);
});

test("configured DATA_DIR or legacy KANBAN_DATA_DIR is rejected before stopping the live service",{skip:!canRun},async t=>{
  const {root}=fixture(t), server=path.join(root,"server");
  const check=fileURLToPath(new URL("../checkDeployDataRoot.mjs",import.meta.url));
  fs.mkdirSync(path.join(server,"utils"));
  for(const name of ["pdfPaths.mjs","loadEnv.mjs"])fs.copyFileSync(fileURLToPath(new URL("../../server/utils/"+name,import.meta.url)),path.join(server,"utils",name));
  fs.symlinkSync(fileURLToPath(new URL("../../node_modules",import.meta.url)),path.join(root,"node_modules"),"dir");
  const env={...process.env};
  delete env.DATA_DIR;delete env.KANBAN_DATA_DIR;
  const runCheck=async extra=>{
    const child=spawn(process.execPath,["-e","setTimeout(()=>{},10000)"],{cwd:server,env:{...env,...extra},stdio:"ignore"});
    try{
      await new Promise((resolve,reject)=>{child.once("spawn",resolve);child.once("error",reject);});
      return spawnSync(process.execPath,[check,root,String(child.pid)],{encoding:"utf8",env});
    }finally{child.kill();}
  };
  assert.equal((await runCheck({})).status,0);
  assert.notEqual((await runCheck({DATA_DIR:"another"})).status,0);
  assert.notEqual((await runCheck({KANBAN_DATA_DIR:"another"})).status,0);
  fs.writeFileSync(path.join(server,".env"),"DATA_DIR=external-data\n");
  assert.notEqual((await runCheck({})).status,0);
  // Dotenv override matches the running server's precedence.
  fs.writeFileSync(path.join(server,".env"),"DATA_DIR=data\n");
  assert.equal((await runCheck({DATA_DIR:"another"})).status,0);
  assert.notEqual(spawnSync(process.execPath,[check,root,"0"]).status,0);
});
