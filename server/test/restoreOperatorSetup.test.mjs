import test from "node:test";
import assert from "node:assert/strict";
import {operatorConfig,checkOperator,environmentFile} from "../scripts/checkRestoreOperator.mjs";
import {resolveRestoreOperator} from "../services/restoreOperatorConfig.mjs";

const cfg={host:"127.0.0.1",port:5432,database:"einfo_osm",user:"einfo",password:"runtime"};
const input={user:"einfo_restore",password:"generated-Hex_123"};
const op=operatorConfig(input,cfg);
test("explicit operator is separate, local and bound to target; invalid input rejected",()=>{
  assert.deepEqual(op,{...cfg,...input,sslMode:"disabled"});
  for(const bad of [{...input,user:"einfo"},{...input,user:"postgres"},{...input,password:"a\nB=1"},{...input,password:"a;bad"},{...input,password:""}])
    assert.throws(()=>operatorConfig(bad,cfg));
  for(const change of [{host:"remote.example"},{database:"postgres"},{port:NaN}])
    assert.throws(()=>operatorConfig(input,{...cfg,...change}));
  assert.match(environmentFile(op),/^EINFO_DB_RESTORE_USER=einfo_restore\nEINFO_DB_RESTORE_PASSWORD=generated-Hex_123\nEINFO_DB_RESTORE_HOST=127.0.0.1\nEINFO_DB_RESTORE_PORT=5432\nEINFO_DB_RESTORE_DATABASE=einfo_osm\n$/);
});
function mock({can_create=true,can_own=true,can_set_owner=true,superuser=false,allowed=true,needs_superuser=false,missing_extension=false,connectFails=false}={}) {
  const queries=[],ends=[];
  const connect=(_cfg,db)=>({
    async connect(){if(connectFails)throw new Error("secret driver detail");},
    async query(sql,args){
      queries.push({sql,args,db});
      if(sql.includes("AS can_create"))return {rows:[{can_create,can_own,can_set_owner,superuser}]};
      if(sql.includes("server_version_num"))return {rows:[{server_version_num:"160001"}]};
      if(sql.includes("AS allowed"))return {rows:[{allowed}]};
      return {rows:[{needs_superuser,missing_extension}]};
    },
    async end(){ends.push(db);}
  });
  return {connect,queries,ends};
}
test("read-only check accepts authorized role and closes all connections",async()=>{
  const m=mock({superuser:true,needs_superuser:true});
  assert.deepEqual(await checkOperator(op,m.connect),{superuser:true});
  assert.deepEqual(m.ends,["einfo_osm","postgres"]);
  assert.ok(m.queries.every(q=>/^(SELECT|SHOW)\b/.test(q.sql)));
  assert.deepEqual(m.queries[0].args,["einfo_osm"]);
});
test("CREATEDB, ownership, SET and PostGIS permissions cannot be bypassed",async()=>{
  for(const x of [{can_create:false},{can_own:false},{can_set_owner:false},{allowed:false},{needs_superuser:true},{missing_extension:true}]){
    const m=mock(x);
    await assert.rejects(checkOperator(op,m.connect));
    assert.ok(m.ends.includes("postgres"));
    assert.ok(m.queries.every(q=>/^(SELECT|SHOW)\b/.test(q.sql)));
  }
  const m=mock({connectFails:true});
  await assert.rejects(checkOperator(op,m.connect));
  assert.deepEqual(m.ends,["postgres"]);
});
test("runtime never reuses bound privileged credentials against another target",()=>{
  const env=Object.fromEntries(environmentFile(op).trimEnd().split("\n").map(line=>line.split(/=(.*)/s).slice(0,2)));
  assert.equal(resolveRestoreOperator(cfg,env).user,input.user);
  for(const change of [{host:"remote.example"},{port:5433},{database:"different"}])
    assert.throws(()=>resolveRestoreOperator({...cfg,...change},env),{status:409});
  assert.throws(()=>resolveRestoreOperator(cfg,{...env,EINFO_DB_RESTORE_PORT:undefined}),{status:409});
  assert.throws(()=>resolveRestoreOperator(cfg,{}),{status:409});
  assert.equal(resolveRestoreOperator(cfg,{EINFO_DB_RESTORE_USER:input.user,EINFO_DB_RESTORE_PASSWORD:input.password}).user,input.user);
});


// Read-only against the explicitly named isolated PostGIS CI instance.
test("operator check against PostgreSQL/PostGIS CI", {
  skip:process.env.EINFO_DB_INTEGRATION!=="1"
},async()=>{
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGUSER,"einfo_ci");
  assert.equal(process.env.PGDATABASE,"einfo_ci");
  const {default:pg}=await import("pg");
  const config={host:"127.0.0.1",port:Number(process.env.PGPORT||5432),
    database:"einfo_ci",user:"einfo_ci",password:process.env.PGPASSWORD};
  assert.deepEqual(await checkOperator(config,(c,database)=>new pg.Client({...c,database})),{superuser:true});
});

// Exercise the NUL-separated /proc reader with a realistic, secret-bearing fixture.
test("service data path environment forwards only DATA_DIR, legacy path and HOME",{skip:process.platform!=="linux"},async()=>{
  const {mkdtemp,writeFile,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const {execFileSync}=await import("node:child_process");
  const {fileURLToPath}=await import("node:url");
  const dir=await mkdtemp(join(tmpdir(),"einfo-operator-path-"));
  try {
    const envFile=join(dir,"environ");
    await writeFile(envFile,"DATA_DIR=/srv/einfo data\0EINFO_DB_RESTORE_PASSWORD=secret\0KANBAN_DATA_DIR=~/legacy\0HOME=/home/service\0");
    const script=fileURLToPath(new URL("../../script/restoreOperatorDataRoot.sh",import.meta.url));
    const output=execFileSync("bash",["-c",'source "$1"; read_restore_data_environment "$2"; printf "%s\\n" "${RESTORE_DATA_ENV[@]}"',"bash",script,envFile],{encoding:"utf8"});
    assert.deepEqual(output.trimEnd().split("\n"),["DATA_DIR=/srv/einfo data","KANBAN_DATA_DIR=~/legacy","HOME=/home/service"]);
    assert.ok(!output.includes("secret"));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test("actual DATA_ROOT resolver honors custom, legacy and dotenv paths; managed operator wins over dotenv",{
  skip:process.env.EINFO_DB_INTEGRATION!=="1"
},async()=>{
  const {mkdtemp,mkdir,copyFile,writeFile,rm}=await import("node:fs/promises");
  const {join,resolve}=await import("node:path");
  const {fileURLToPath,pathToFileURL}=await import("node:url");
  const {execFileSync}=await import("node:child_process");
  const serverRoot=fileURLToPath(new URL("../",import.meta.url));
  // Fixture below server/ so that copied loadEnv can resolve workspace dotenv.
  const dir=await mkdtemp(join(serverRoot,".restore-path-test-"));
  try {
    await mkdir(join(dir,"utils"));
    for(const name of ["pdfPaths.mjs","loadEnv.mjs"])
      await copyFile(join(serverRoot,"utils",name),join(dir,"utils",name));
    const moduleUrl=pathToFileURL(join(dir,"utils/pdfPaths.mjs")).href;
    const code=`import {DATA_ROOT} from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify([DATA_ROOT,process.env.EINFO_DB_RESTORE_USER,process.env.EINFO_DB_RESTORE_HOST]));`;
    const env={...process.env};
    for(const key of ["DATA_DIR","KANBAN_DATA_DIR","EINFO_DB_RESTORE_USER","EINFO_DB_RESTORE_PASSWORD","EINFO_DB_RESTORE_HOST","EINFO_DB_RESTORE_PORT","EINFO_DB_RESTORE_DATABASE"])delete env[key];
    const run=extra=>JSON.parse(execFileSync(process.execPath,["--input-type=module","-e",code],{cwd:dir,env:{...env,...extra},encoding:"utf8"}).trim());
    assert.equal(run({DATA_DIR:"/srv/custom",KANBAN_DATA_DIR:"/legacy"})[0],"/srv/custom");
    assert.equal(run({KANBAN_DATA_DIR:"~/legacy",HOME:"/home/service"})[0],"/home/service/legacy");
    await writeFile(join(dir,".env"),"DATA_DIR=relative-data\nEINFO_DB_RESTORE_USER=stale\nEINFO_DB_RESTORE_HOST=remote.example\n");
    assert.deepEqual(run({DATA_DIR:"/srv/custom",EINFO_DB_RESTORE_USER:"managed",EINFO_DB_RESTORE_HOST:"127.0.0.1"}),[resolve(dir,"relative-data"),"managed","127.0.0.1"]);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test("full and follow-up installation stage the isolated worker before restarting the web service", {skip:process.platform!=="linux"},async()=>{
  const {readFile}=await import("node:fs/promises");
  const {spawnSync}=await import("node:child_process");
  const script=await readFile(new URL("../../script/fullinstall.sh",import.meta.url),"utf8");
  const helper=script.match(/^activate_restore_operator\(\) \{\n[\s\S]*?^\}/m)?.[0];
  assert.ok(helper,"shared activation helper exists");
  // Fullsetup configures protected credentials before starting the service,
  // and reloads/restarts an already running service. Follow-up activation
  // is reachable only after a successful config check (or explicit off).
  assert.match(script,/setup_postgres\n  setup_env[\s\S]*?setup_service\nif \[\[ -n "\$RESTORE_OPERATOR_FILE" \]\]; then activate_restore_operator/);
  const followUp=[...script.matchAll(/^if \$ONLY_RESTORE_OPERATOR; then\n[\s\S]*?^fi$/gm)].at(-1)?.[0];
  assert.ok(followUp);
  assert.match(followUp,/configureRestoreOperator\.sh" "\$RESTORE_OPERATOR_FILE" \|\| die/);
  assert.match(followUp,/\n  activate_restore_operator \|\| die[^\n]*\n  exit 0/);
  assert.doesNotMatch(script,/EnvironmentFile=-\/etc\/einfo\/database\/restore\.env/);
  assert.match(script,/Environment=EINFO_DB_RESTORE_SOCKET=\/run\/einfo-restore\.sock/);
  const worker=await readFile(new URL("../../script/installRestoreWorker.sh",import.meta.url),"utf8");
  assert.match(worker,/User=postgres/);
  assert.match(worker,/UnsetEnvironment=/);
  assert.match(worker,/EnvironmentFile=-\/etc\/einfo\/database\/restore\.env/);
  assert.match(worker,/systemctl daemon-reload/);
  for(const code of [0,1]){
    const program=helper+"\n"+'bash() { printf "install-worker\\n"; return '+code+'; }\nsystemctl() { printf "%s\\n" "$*"; return 0; }'+"\nactivate_restore_operator";
    const result=spawnSync("bash",["-c",program],{encoding:"utf8"});
    assert.equal(result.status,code);
    assert.equal(result.stdout,code?"install-worker\n":"install-worker\nrestart kanban-server\n");
  }
});

test("installer requires an actual unprivileged restore status, not merely a listening socket",{skip:process.platform!=="linux"},async()=>{
  const {readFile}=await import("node:fs/promises");
  const {spawnSync}=await import("node:child_process");
  const script=await readFile(new URL("../../script/installRestoreWorker.sh",import.meta.url),"utf8");
  assert.match(script,/systemctl is-active --quiet einfo-restore\.socket\n  verify_restore_worker\nfi/);
  assert.match(script,/if \[\[ -f "\$PRIVATE\/restore\.disabled" \]\]; then\n  systemctl disable --now einfo-restore\.socket\nelse/);
  const helper=script.match(/^verify_restore_worker\(\) \{\n[\s\S]*?^\}/m)?.[0];
  assert.ok(helper);
  assert.match(helper,/runuser -u "\$app_user"/);
  assert.match(helper,/managedRestoreStatus\(\)/);
  for(const status of [0,1]){
    const cmd=helper+"\napp_user=service; ROOT=/test; runuser(){ echo probe; return "+status+"; }; sleep(){ :; }; verify_restore_worker";
    const result=spawnSync("bash",["-c",cmd],{encoding:"utf8"});
    assert.equal(result.status,status);
    assert.equal(result.stdout.trim().split("\n").length,status===0?1:3);
  }
});
