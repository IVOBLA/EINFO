import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
const require=createRequire(new URL("../../server/package.json",import.meta.url));
let dotenvDir;
try { dotenvDir=path.dirname(require.resolve("dotenv/package.json")); } catch {}
test("port resolver uses the server's actual dotenv loader and precedence",{skip:!dotenvDir},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"einfo-port-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for(const p of ["script","server/utils","server/node_modules"])fs.mkdirSync(path.join(root,p),{recursive:true});
  for(const [source,dest] of [["../resolveNginxPort.mjs","script/resolveNginxPort.mjs"],["../../server/utils/loadEnv.mjs","server/utils/loadEnv.mjs"]])
    fs.copyFileSync(fileURLToPath(new URL(source,import.meta.url)),path.join(root,dest));
  fs.symlinkSync(dotenvDir,path.join(root,"server/node_modules/dotenv"),process.platform==="win32"?"junction":"dir");
  const env={...process.env};delete env.PORT;
  const exec=()=>spawnSync(process.execPath,[path.join(root,"script/resolveNginxPort.mjs")],{cwd:path.join(root,"server"),env,encoding:"utf8"});
  assert.equal(exec().stdout,"4040");
  env.PORT="4000";
  fs.writeFileSync(path.join(root,"server/.env"),'PORT="4041"\n');
  assert.equal(exec().stdout,"4041");
  fs.writeFileSync(path.join(root,"server/.env"),"PORT=4042 # comment\n");
  assert.equal(exec().stdout,"4042");
  fs.writeFileSync(path.join(root,"server/dot.env"),"PORT=4043\n");
  assert.equal(exec().stdout,"4043");
  fs.writeFileSync(path.join(root,"server/dot.env"),"PORT=99999\n");
  assert.notEqual(exec().status,0);
});
