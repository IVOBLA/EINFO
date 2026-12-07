import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {assertDeployRuntimeRestored} from "../../server/utils/deployRuntimeGuard.mjs";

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

test("Git update removing tracked legacy auth files preserves original runtime directory",{skip:!canRun},async t=>{
  const {root,data,git}=fixture(t);
  for(const name of ["User_master.json","User_users.enc.json","User_authIndex.json"])fs.writeFileSync(path.join(data,"user",name),JSON.stringify({fixture:name}));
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

test("startup-resolved data root, not edited dotenv contents, determines deployment admission",{skip:!canRun},async t=>{
  const {root}=fixture(t), server=path.join(root,"server");
  const helper=fileURLToPath(new URL("../checkDeployDataRoot.mjs",import.meta.url));
  fs.mkdirSync(path.join(server,"utils"));
  for(const name of ["pdfPaths.mjs","loadEnv.mjs","deployRuntimeGuard.mjs"])fs.copyFileSync(fileURLToPath(new URL("../../server/utils/"+name,import.meta.url)),path.join(server,"utils",name));
  fs.symlinkSync(fileURLToPath(new URL("../../node_modules",import.meta.url)),path.join(root,"node_modules"),"dir");
  const env={...process.env};
  delete env.DATA_DIR;delete env.KANBAN_DATA_DIR;
  const marker=path.join(server,".deploy-runtime-identity.json");
  const runChild=async(extra,code,fn)=>{
    const child=spawn(process.execPath,["--input-type=module","-e",code],{cwd:server,env:{...env,...extra},stdio:["ignore","pipe","ignore"]});
    try{
      await new Promise((resolve,reject)=>{
        child.stdout.once("data",resolve);
        child.once("error",reject);
        child.once("exit",()=>reject(Error("child ended before readiness")));
      });
      const check=()=>spawnSync(process.execPath,[helper,root,String(child.pid)],{encoding:"utf8",env});
      await fn(check,child);
    }finally{child.kill();}
  };
  const code=`import {DATA_ROOT} from "./utils/pdfPaths.mjs";
    import {publishDeployRuntimeIdentity} from "./utils/deployRuntimeGuard.mjs";
    publishDeployRuntimeIdentity(process.cwd(),DATA_ROOT);
    process.stdout.write("ready");setTimeout(()=>{},10000);`;
  await runChild({},code,async check=>{
    assert.equal(check().status,0);
    // Editing dotenv after startup cannot change the recorded live path.
    fs.writeFileSync(path.join(server,".env"),"DATA_DIR=external-data\n");
    assert.equal(check().status,0);
  });
  await runChild({},code,async check=>{
    assert.notEqual(check().status,0);
    fs.writeFileSync(path.join(server,".env"),"DATA_DIR=data\n");
    assert.notEqual(check().status,0,"path recorded at startup remains external");
  });
  fs.unlinkSync(path.join(server,".env"));
  for(const extra of [{DATA_DIR:"another"},{KANBAN_DATA_DIR:"another"}]){
    await runChild(extra,code,async check=>assert.notEqual(check().status,0));
  }
  // A stale record from a different process cannot authorize a stop.
  await runChild({},"process.stdout.write('ready');setTimeout(()=>{},10000)",async check=>assert.notEqual(check().status,0));
  fs.unlinkSync(marker);
  await runChild({},"process.stdout.write('ready');setTimeout(()=>{},10000)",async check=>assert.notEqual(check().status,0));
  assert.notEqual(spawnSync(process.execPath,[helper,root,"0"]).status,0);
  const offline=(workdir=server,uid=String(process.getuid()))=>
    spawnSync(process.execPath,[helper,root,"0",workdir,uid],{encoding:"utf8",env});
  assert.notEqual(offline().status,0,"a missing record cannot prove the previously used path");
  await runChild({},code,async(_check,child)=>{
    assert.notEqual(offline().status,0,"a live recorded process contradicts stopped systemd state");
    const exited=new Promise(resolve=>child.once("exit",resolve));
    child.kill();
    await exited;
    assert.equal(offline().status,0);
    assert.notEqual(offline(root).status,0);
    assert.notEqual(offline(server,String(process.getuid()+1)).status,0);
  });
  await runChild({DATA_DIR:"external-data"},code,async(_check,child)=>{
    const exited=new Promise(resolve=>child.once("exit",resolve));
    child.kill();
    await exited;
    assert.notEqual(offline().status,0,"a stopped service last using external data stays protected");
  });
});

test("whole-deployment lock also blocks a concurrent skip-git invocation",{skip:!canRun},async t=>{
  const {root}=fixture(t);
  const scriptDir=path.join(root,"script");fs.mkdirSync(scriptDir);
  for(const name of ["deploy.sh","deployRuntimeData.sh"])fs.copyFileSync(fileURLToPath(new URL("../"+name,import.meta.url)),path.join(scriptDir,name));
  const lock=path.join(root,".git","einfo-deploy.lock");
  const child=spawn("flock",["-n",lock,"bash","-c","echo locked; sleep 2"],{stdio:["ignore","pipe","ignore"]});
  try{
    await new Promise((resolve,reject)=>{child.stdout.once("data",resolve);child.once("error",reject);child.once("exit",()=>reject(Error("lock failed")));});
    const result=spawnSync("bash",[path.join(scriptDir,"deploy.sh"),"--skip-git","--dry-run"],{cwd:root,encoding:"utf8",env:{...process.env,HOME:root}});
    assert.equal(result.status,75,result.stderr);
    assert.match(result.stderr,/anderes EINFO-Deployment/);
  }finally{child.kill();}
});

test("normal deployment ignores generated build changes, but skip-build preserves the existing confirmation", {skip:!canRun}, t=>{
  const {root,data,git}=fixture(t);
  const dist=path.join(root,"server/dist");
  fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist,"index.html"),"tracked client");
  fs.writeFileSync(path.join(data,"runtime"),"tracked default");
  fs.writeFileSync(path.join(root,"code.txt"),"source");
  git("add",".");git("commit","-m","test tracked build");
  fs.writeFileSync(path.join(dist,"index.html"),"generated");
  fs.writeFileSync(path.join(data,"runtime"),"actual state");
  const status=skip=>run("bash",["-ec",'source "$1"; einfo_deploy_code_status "$2" "$3" --porcelain',"test",helper,root,skip],root);
  assert.equal(status("false"),"");
  assert.match(status("true"),/server\/dist\/index.html/);
  fs.writeFileSync(path.join(root,"code.txt"),"local source change");
  assert.match(status("false"),/code.txt/);
  assert.doesNotMatch(status("false"),/server\/data|server\/dist/);
});
