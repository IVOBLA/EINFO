import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
const helper=fileURLToPath(new URL("../nginxConfigBackup.sh",import.meta.url));
const bash=spawnSync("bash",["--version"]).status===0;
test("nginx backups stay outside include folders, exact snapshot rollback preserves the symlink",{skip:!bash||process.platform==="win32"},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-nginx-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const enabled=path.join(root,"sites-enabled"), available=path.join(root,"sites-available"), backups=path.join(root,"backups");
  fs.mkdirSync(enabled);fs.mkdirSync(available);
  const original=path.join(available,"einfo.conf"), site=path.join(enabled,"einfo.conf");
  fs.writeFileSync(original,"original config\n",{mode:0o640});
  fs.symlinkSync(original,site);
  const result=spawnSync("bash",["-ec",`
    sudo() { "$@"; }
    source "$1"
    first=$(einfo_nginx_backup "$2" "$3")
    printf 'changed config\\n' > "$2"
    second=$(einfo_nginx_backup "$2" "$3")
    [[ "$first" != "$second" ]]
    einfo_nginx_restore "$2" "$first"
    printf '%s\\n' "$first" "$second"
  `,"test",helper,site,backups],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  const [first,second]=result.stdout.trim().split("\n");
  assert.ok(first.startsWith(backups+"/"));
  assert.equal(fs.readFileSync(first,"utf8"),"original config\n");
  assert.equal(fs.readFileSync(second,"utf8"),"changed config\n");
  assert.equal(fs.readFileSync(site,"utf8"),"original config\n");
  assert.equal(fs.lstatSync(site).isSymbolicLink(),true);
  assert.deepEqual(fs.readdirSync(enabled),["einfo.conf"]);
  assert.equal(fs.statSync(backups).mode&0o777,0o700);
});
test("rollback of failed newly created config removes only that file",{skip:!bash||process.platform==="win32"},t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-nginx-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"new.conf"), other=path.join(dir,"other.conf");
  fs.writeFileSync(file,"new");fs.writeFileSync(other,"keep");
  const result=spawnSync("bash",["-ec",'sudo(){ "$@"; }; source "$1"; einfo_nginx_restore "$2" ""',"test",helper,file],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.equal(fs.existsSync(file),false);
  assert.equal(fs.readFileSync(other,"utf8"),"keep");
});
