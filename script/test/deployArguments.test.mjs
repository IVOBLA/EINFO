import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const deploy = fileURLToPath(new URL('../deploy.sh', import.meta.url));
const runtime = fileURLToPath(new URL('../deployRuntimeData.sh', import.meta.url));
const canRun = process.platform === 'linux' && spawnSync('bash', ['--version']).status === 0;
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'einfo-deploy-args-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.join(root, 'script');
  fs.mkdirSync(script);
  fs.copyFileSync(deploy, path.join(script, 'deploy.sh'));
  fs.copyFileSync(runtime, path.join(script, 'deployRuntimeData.sh'));
  fs.writeFileSync(path.join(script, 'fullinstall.sh'), '#!/bin/bash\nprintf "%s\\n" "$@"\n');
  const moduleDir=path.join(root,'modules','ki-benchmark');
  fs.mkdirSync(moduleDir,{recursive:true});
  fs.writeFileSync(path.join(moduleDir,'install.sh'),'#!/bin/bash\nprintf "benchmark:%s\\n" "$@"\n');

  const config = path.join(root, 'deploy.conf');
  fs.writeFileSync(config, 'GIT_BRANCH=from-config\nSERVICE_NAME=custom-service\nPORT=4050\n');
  const env = { ...process.env, HOME: root, CONFIG_FILE: config, GIT_BRANCH: 'from-env' };
  delete env.EINFO_DEPLOY_EXEC_SOURCE_DIR;
  return (...args) => spawnSync('bash', [path.join(script, 'deploy.sh'), ...args], { env, encoding: 'utf8' });
}

test('fullsetup forwards existing installer options, aliases and literal argument values without reading deploy.conf', {skip: !canRun}, t => {
  const run = fixture(t);
  const args = ['--ohne-ki', '--mit-geo', '--ohne-hydro', '--mit-whisper',
    '-r', '/tmp/repo with spaces.bundle', '-b', 'test-branch', '--token-file', '/tmp/test token',
    '--domain', 'example.invalid', '--lan', '10.0.0.0/8', '--pbf', '/tmp/data.pbf',
    '--ki-profil', 'minimal', '--chat-model', '--fullsetup', '--sim-model', 'test-model',
    '--whisper-model', 'small', '--whisper-models', 'tiny,base', '--install-dir', '/home/bfkdo/ESAS', '--bundesland', 'AT-6', '--mit-ddns', '--ddclient-config', '/tmp/ddclient config',
    '--fail2ban-ignore', '198.51.100.0/24,2001:db8::/32', '--backup-recovery-key', '/tmp/recovery key.asc', '-y'];
  const result = run('--fullsetup', ...args);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split('\n'), args.map((x,i) => i === 4 ? '--repo' : i === 6 ? '--branch' : x));
  assert.notEqual(run('--fullsetup', '--repo').status, 0);
  assert.notEqual(run('--fullsetup', '--bundesland').status, 0);
  assert.notEqual(run('--fullsetup', '--install-dir').status, 0);
  assert.notEqual(run('--fullsetup', '--whisper-models').status, 0);
  assert.notEqual(run('--fullsetup', '--ddclient-config').status, 0);
  assert.notEqual(run('--fullsetup', '--fail2ban-ignore').status, 0);
  assert.notEqual(run('--fullsetup', '--backup-recovery-key').status, 0);
  assert.equal(run('--fullsetup', '--help').stdout, '--help\n');
});

test('fullsetup accepts all recovery arguments with literal paths', {skip: !canRun}, t => {
  const run = fixture(t);
  const options = ['--ohne-ki','--recovery-package','/tmp/full package.tar','--recovery-bootstrap',
    '/tmp/private info.json','--recovery-sha256','a'.repeat(64),'--domain','example.invalid'];
  const result = run('--fullsetup', ...options);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trimEnd().split('\n'),options);
  for (const flag of ['--recovery-package','--recovery-bootstrap','--recovery-sha256']){
    assert.notEqual(run('--fullsetup', flag).status, 0);
  }
});

test('historic help lists all preserved update arguments and the new entry point', {skip: !canRun}, t => {
  const run = fixture(t);
  for (const alias of ['-h', '--help']) {
    const result = run(alias);
    assert.equal(result.status, 0, result.stderr);
    for (const param of ['-h, --help','-r, --repo','-b, --branch','-s, --skip-git','-n, --skip-build',
      '-c, --chatbot','--hydro','--skip-hydro','-x, --setup-nginx','-d, --dry-run','--fullsetup','--mit-benchmark','--ohne-benchmark']) {
      assert.ok(result.stdout.includes(param), param);
    }
  }
});

test('historic combinations and deploy.conf defaults work without applying updates', {skip: !canRun}, t => {
  const run = fixture(t);
  for (const args of [
    ['-d','-s','-n','-c','-x','-b','release','-r','/tmp/local.bundle','--hydro'],
    ['--dry-run','--skip-git','--skip-build','--chatbot','--setup-nginx','--branch','release','--repo','/tmp/local.bundle','--hydro']
  ]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Branch:\s+release/);
    assert.match(result.stdout, /Service:\s+custom-service/);
    assert.match(result.stdout, /Port:\s+4050/);
    assert.match(result.stdout, /Chatbot Service neu starten/);
    assert.match(result.stdout, /Nginx prüfen/);
    assert.match(result.stdout, /Einzugsgebiete neu aufbauen \(--hydro\)/);
    assert.doesNotMatch(result.stdout, /3\. Git pull|5\. Client bauen/);
  }
  const defaults = run('--dry-run', '--skip-hydro');
  assert.equal(defaults.status, 0, defaults.stderr);
  assert.match(defaults.stdout, /Branch:\s+from-config/);
  assert.match(defaults.stdout, /3\. Git pull/);
  assert.match(defaults.stdout, /5\. Client bauen/);
  assert.doesNotMatch(defaults.stdout, /5b\./);
  assert.notEqual(run('--unknown-option').status, 0);
});

test('saved GitHub token is isolated from repository URLs and other remotes', {skip: !canRun}, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'einfo-token-test-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const token = path.join(root,'.einfo-github-token');
  fs.writeFileSync(token,'synthetic-token\n',{mode:0o600});
  const source = fs.readFileSync(deploy,'utf8');
  const fn = source.slice(source.indexOf('git_with_creds() {'),source.indexOf('\nlog_info()'));
  const check = (repo) => spawnSync('bash',['-c',fn+'\nlog_error(){ echo "$*" >&2; }\ngit(){ printf "%s|%s|%s\\n" "${GIT_CRED_USER:-}" "${GIT_CRED_PASS:-}" "$*"; }\ngit_with_creds fetch "$GIT_REPO_URL"'],{
    encoding:'utf8',env:{...process.env,CONFIG_FILE:path.join(root,'deploy.conf'),DEPLOY_TMP_DIR:root,GIT_REPO_URL:repo}
  });
  const exact=check('https://github.com/IVOBLA/EINFO.git');
  assert.equal(exact.status,0,exact.stderr);
  assert.match(exact.stdout,/^x-access-token\|synthetic-token\|/);
  const unrelated=check('https://github.com/other/repo.git');
  assert.equal(unrelated.status,0);
  assert.match(unrelated.stdout,/^\|\|/);
  fs.chmodSync(token,0o644);
  assert.notEqual(check('https://github.com/IVOBLA/EINFO.git').status,0);
});

test('fullsetup cannot report success when any requested component failed', {skip: !canRun}, () => {
  const source=fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  const start=source.indexOf('verify_requested_components() {');
  const end=source.indexOf('\nverify_requested_components\n',start);
  assert.ok(start>=0 && end>start);
  const fn=source.slice(start,end);
  const run=(env)=>spawnSync('bash',['-c',fn+'\ndie(){ echo "$*" >&2; exit 1; }\nverify_requested_components'],{
    encoding:'utf8',env:{...process.env,WITH_GEO:'1',WITH_HYDRO:'1',WITH_WHISPER:'1',GEO_STATUS:'installiert',HYDRO_STATUS:'geladen (12 Gewässer)',WHISPER_STATUS:'installiert (tiny)',...env}
  });
  assert.equal(run({}).status,0);
  for(const status of ['GEO_STATUS','HYDRO_STATUS','WHISPER_STATUS']) assert.notEqual(run({[status]:'FEHLER'}).status,0,status);
  assert.equal(run({WITH_GEO:'0',WITH_HYDRO:'0',WITH_WHISPER:'0',GEO_STATUS:'nicht installiert',HYDRO_STATUS:'nicht geladen',WHISPER_STATUS:'nicht installiert'}).status,0);
});

test('all installer modes reuse a unique checkout and reject ambiguous paths', {skip: !canRun}, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'einfo-install-dir-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  const source = fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  const fn = source.match(/^resolve_install_dir\(\) \{\n[\s\S]*?^\}/m)?.[0];
  assert.ok(fn);
  const run=(mode='',dir='',serviceDir='')=>spawnSync('bash',['-c',fn+'\ndie(){ echo "$*" >&2; exit 1; }\nsystemctl(){ printf "%s\\n" "$SERVICE_WORKDIR"; }\nresolve_install_dir\nprintf "%s\\n" "$APP_DIR"'],{
    encoding:'utf8',env:{...process.env,APP_HOME:root,APP_DIR:dir,SERVICE_WORKDIR:serviceDir,ONLY_HYDRO:String(mode==='hydro'),
      ONLY_MODELS:String(mode==='models'),ONLY_WHISPER:String(mode==='whisper'),ONLY_RESTORE_OPERATOR:String(mode==='restore')}
  });
  const esas=path.join(root,'ESAS'),legacy=path.join(root,'kanban');
  assert.equal(run().stdout.trim(),esas);
  assert.notEqual(run('whisper').status,0);
  fs.mkdirSync(path.join(legacy,'.git'),{recursive:true});
  assert.equal(run().stdout.trim(),legacy);
  assert.equal(run('', '', path.join(legacy,'server')).stdout.trim(),legacy);
  for(const mode of ['hydro','models','whisper','restore']){
    const result=run(mode);assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),legacy);
  }
  fs.mkdirSync(path.join(esas,'.git'),{recursive:true});
  assert.notEqual(run().status,0);
  assert.equal(run('',esas).stdout.trim(),esas);
  assert.equal(run('',legacy).stdout.trim(),legacy);
  for(const mode of ['hydro','models','whisper','restore']){
    assert.notEqual(run(mode).status,0);
    assert.equal(run(mode,esas).stdout.trim(),esas);
    assert.equal(run(mode,legacy).stdout.trim(),legacy);
    assert.notEqual(run(mode,path.join(root,'missing')).status,0);
    assert.notEqual(run(mode,'/tmp').status,0);
  }
  assert.ok(fs.existsSync(esas) && fs.existsSync(legacy));
  fs.rmSync(esas,{recursive:true});fs.rmSync(legacy,{recursive:true});
  const custom=path.join(root,'custom');fs.mkdirSync(path.join(custom,'.git'),{recursive:true});
  assert.equal(run('', '', path.join(custom,'server')).stdout.trim(),custom);
  assert.equal(run('hydro', '', path.join(custom,'server')).stdout.trim(),custom);
  assert.notEqual(run('', '', path.join(root,'unknown','server')).status,0);
  assert.notEqual(run('', '', '/tmp/server').status,0);
});

test('Whisper installer switches to application home before dropping privileges', {skip: !canRun}, t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'einfo-whisper-cwd-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const caller=path.join(root,'root-only'),home=path.join(root,'application-home');
  fs.mkdirSync(caller,{mode:0o700});fs.mkdirSync(home);
  const source=fs.readFileSync(path.join(path.dirname(deploy),'install_whisper.sh'),'utf8');
  const fn=source.match(/^as_app\(\) \{[^\n]*\}/m)?.[0];
  assert.ok(fn);
  const program=fn+'\nsudo(){ [[ "$PWD" == "$APP_HOME" && "$1" == -u && "$2" == "$APP_USER" && "$3" == -H ]] || return 91; shift 3; "$@"; }\nas_app \'printf "%s\\n" "$PWD"\'\nprintf "%s\\n" "$PWD"';
  const result=spawnSync('bash',['-c',program],{cwd:caller,encoding:'utf8',env:{...process.env,APP_HOME:home,APP_USER:'bfkdo'}});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n'),[home,caller]);
});

test('Bundesland import requires an unambiguous valid administrative boundary', {skip: !canRun || spawnSync('jq',['--version']).status !== 0}, t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'einfo-region-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source=fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  const fn=source.match(/^select_region_boundary\(\) \{\n[\s\S]*?^\}/m)?.[0];
  assert.ok(fn);
  const input=path.join(root,'boundaries.json');
  const polygon={type:'Polygon',coordinates:[[[9,46],[10,46],[10,47],[9,46]]]};
  const entry=(iso,name,geometry=polygon,level='4')=>({type:'Feature',properties:{admin_level:level,'ISO3166-2':iso,name},geometry});
  function run(features) {
    fs.writeFileSync(input,JSON.stringify({type:'FeatureCollection',features}));
    return spawnSync('bash',['-c',fn+'\nselect_region_boundary "$1"','test',input],{
      encoding:'utf8',env:{...process.env,BUNDESLAND:'AT-8',REGION_NAME:'Vorarlberg'}
    });
  }
  const valid=entry('AT-8','Vorarlberg');
  const exact=run([entry('AT-7','Vorarlberg'),entry(null,'Vorarlberg'),valid]);
  assert.equal(exact.status,0,exact.stderr);assert.deepEqual(JSON.parse(exact.stdout).features,[valid]);
  assert.equal(run([entry(null,'Vorarlberg')]).status,0);
  for(const features of [[],[entry('AT-7','Vorarlberg')],[valid,valid],[entry(null,'Vorarlberg'),entry(null,'Vorarlberg')],[entry('AT-8','Vorarlberg',{type:'Point',coordinates:[9,46]})],[entry('AT-8','Vorarlberg',polygon,'6')]])
    assert.notEqual(run(features).status,0);
  assert.doesNotMatch(source,/area_opt=\(-b/);
});

test("only generated Hydro working files are ignored by git, not pipeline code", {skip:!canRun||spawnSync('git',['--version']).status!==0},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'einfo-hydro-git-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.copyFileSync(path.join(path.dirname(deploy),'..','.gitignore'),path.join(root,'.gitignore'));
  assert.equal(spawnSync('git',['init','-q'],{cwd:root}).status,0);
  const run=(p)=>spawnSync('git',['check-ignore','-q',p],{cwd:root}).status;
  assert.equal(run('feldkirchen-adressen/postgis_pipeline/tmp/hydro/source.gpkg'),0);
  assert.equal(run('feldkirchen-adressen/postgis_pipeline/09_load_hydro_static.sh'),1);
  assert.equal(run('feldkirchen-adressen/postgis_pipeline/unexpected-file.sql'),1);
});

test('existing HTTPS is verified through TLS and never silently downgraded to LAN', {skip: !canRun || spawnSync('jq',['--version']).status !== 0}, t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'einfo-https-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const conf=path.join(root,'einsatz.conf');
  fs.writeFileSync(conf,'server_name _ einsatztest.example.invalid;\nssl_certificate /fixture/fullchain.pem;\n');
  const source=fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  const functions=['verify_https_domain','existing_https_domain','setup_web'].map(name=>{
    const fn=source.match(new RegExp('^'+name+'\\(\\) \\{\\n[\\s\\S]*?^\\}','m'))?.[0];
    assert.ok(fn,name); return fn;
  }).join('\n').replace('/etc/nginx/sites-enabled/einsatz.conf',conf);
  const run=valid=>spawnSync('bash',['-c',`set -euo pipefail
${functions}
nginx(){ return 0; }
systemctl(){ if [[ "$*" == 'enable --now nginx' ]]; then NGINX_RUNNING=1; fi; [[ "$NGINX_RUNNING" == 1 ]]; }
reconcile_upstream(){ [[ "$NGINX_RUNNING" == 1 ]]; }
harden_nginx(){ [[ "$NGINX_RUNNING" == 1 ]]; }
ufw(){ [[ "$*" != *4040* ]] || { echo "Unexpected LAN access" >&2; exit 24; }; return 0; }
ok(){ :; }
die(){ echo "$*" >&2; exit 1; }
curl(){
  [[ "$*" == *'--resolve einsatztest.example.invalid:443:127.0.0.1 https://einsatztest.example.invalid/api/user/master/state' ]] || return 29
  [[ "$*" == *'--noproxy '* && "$*" != *' -k '* && "$*" != *'--insecure'* ]] || return 30
  [[ "$*" == *'--retry 4 --retry-delay 1 --retry-max-time 15 --retry-connrefused'* ]] || return 31
  [[ "$VALID" == 1 ]] || return 60
  echo '{"hasMaster":true}'
}
setup_web
printf '%s' "$DOMAIN"
`],{encoding:'utf8',env:{...process.env,VALID:String(valid),DOMAIN:'',APP_PORT:'4040',NGINX_RUNNING:'0'}});
  const valid=run(1);assert.equal(valid.status,0,valid.stderr);assert.equal(valid.stdout,'einsatztest.example.invalid');
  const invalid=run(0);assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/kein HTTP-Fallback/);
  assert.doesNotMatch(invalid.stderr,/Unexpected LAN access/);
});

test('hydro-only installer persists the exact imported region only after success', {skip:!canRun},t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'einfo-hydro-region-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'.git'));
  const config=path.join(root,'import.env');fs.writeFileSync(config,'test');
  const source=fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  const start=source.lastIndexOf('if $ONLY_HYDRO; then');
  const end=source.indexOf('\nfi',start);
  assert.ok(start>=0&&end>start);
  const branch=source.slice(start,end+3).replace('/etc/einfo/database/import.env',config);
  const run=status=>spawnSync('bash',['-c',`set -euo pipefail
apt-get(){ :; }
setup_hydro(){ HYDRO_STATUS="$TEST_HYDRO_STATUS"; }
systemctl(){ :; }
geo_region_config(){ printf '%s|%s|%s|%s\\n' "$@"; }
ok(){ :; }
die(){ echo "$*" >&2; exit 1; }
${branch}`],{encoding:'utf8',env:{...process.env,ONLY_HYDRO:'true',APP_DIR:root,TEST_HYDRO_STATUS:status,
    BUNDESLAND:'AT-6',REGION_NAME:'Steiermark',PBF_BBOX:'bbox-fixture'}});
  const successful=run('geladen (12 Gewässer)');
  assert.equal(successful.status,0,successful.stderr);
  assert.equal(successful.stdout.trim(),'set|AT-6|Steiermark|bbox-fixture');
  const failed=run('FEHLER');assert.notEqual(failed.status,0);assert.equal(failed.stdout,'');
});

test('benchmark deploy flags use only the offline module lifecycle, with non-mutating dry run', {skip:!canRun}, t=>{
  const run=fixture(t);
  for(const [flag,action] of [['--mit-benchmark','install'],['--ohne-benchmark','remove']]){
    const real=run(flag);
    assert.equal(real.status,0,real.stderr);assert.equal(real.stdout.trim(),'benchmark:'+action);
    for(const args of [[flag,'--dry-run'],['-d',flag]]){
      const dry=run(...args);
      assert.equal(dry.status,0,dry.stderr);assert.match(dry.stdout,new RegExp('DRY-RUN: KI-Benchmark '+action));
      assert.doesNotMatch(dry.stdout,/benchmark:/);
    }
    const full=run('--fullsetup','--ohne-ki',flag);
    assert.equal(full.status,0,full.stderr);assert.deepEqual(full.stdout.trim().split('\n'),['--ohne-ki',flag]);
  }
  for(const args of [['--mit-benchmark','--ohne-benchmark'],['--mit-benchmark','--skip-git'],['--skip-git','--ohne-benchmark']]){
    const result=run(...args);assert.notEqual(result.status,0);assert.doesNotMatch(result.stdout,/benchmark:/);
  }
});

test('fullsetup accepts explicit module choices but refuses conflicting, recovery and only-mode combinations', {skip:!canRun}, ()=>{
  const installer=path.join(path.dirname(deploy),'fullinstall.sh');
  const help=spawnSync('bash',[installer,'--help'],{encoding:'utf8'});
  assert.equal(help.status,0,help.stderr);assert.match(help.stdout,/--mit-benchmark/);assert.match(help.stdout,/--ohne-benchmark/);
  for(const args of [['--mit-benchmark','--ohne-benchmark'],['--mit-benchmark','--nur-hydro'],['--ohne-benchmark','--recovery-package','fixture.tar']]){
    const result=spawnSync('bash',[installer,...args],{encoding:'utf8'});
    assert.notEqual(result.status,0);assert.match(result.stderr,/Benchmark/);
  }
  const source=fs.readFileSync(installer,'utf8');
  const serviceStep=source.match(/  systemctl daemon-reload\n  if \[\[ -n "\$BENCHMARK_ACTION" \]\]; then[\s\S]*?  verify_core_services/)?.[0];
  assert.ok(serviceStep);
  for(const [action,success,expected] of [
    ['',true,['daemon-reload','enable --now kanban-server','enable --now kanban-wms','verify']],
    ['install',true,['daemon-reload','benchmark install','enable --now kanban-server','enable --now kanban-wms','verify']],
    ['remove',true,['daemon-reload','benchmark remove','enable --now kanban-server','enable --now kanban-wms','verify']],
    ['remove',false,['daemon-reload','benchmark remove']]]){
    const program='set -euo pipefail\nsystemctl(){ printf "%s\\n" "$*"; }\nbash(){ printf "benchmark %s\\n" "$2"; [[ "$SUCCESS" == true ]]; }\nverify_core_services(){ echo verify; }\ndie(){ exit 19; }\n'+serviceStep;
    const result=spawnSync('bash',['-c',program],{encoding:'utf8',env:{...process.env,BENCHMARK_ACTION:action,RECOVERY_PACKAGE:'',APP_DIR:'/fixture',SUCCESS:String(success)}});
    assert.equal(result.status===0,success,result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'),expected);
  }
});

test('fresh deployment retries only a refused HTTPS listener, with one checked reload and one restart', {skip:!canRun||spawnSync('jq',['--version']).status!==0},()=>{
  const source=fs.readFileSync(path.join(path.dirname(deploy),'fullinstall.sh'),'utf8');
  assert.match(source,/verify_https_domain "\$DOMAIN" after-deploy \|\| die/);
  const fn=source.match(/^verify_https_domain\(\) \{\n[\s\S]*?^\}/m)[0];
  const check=(first,second='ok',mode='after-deploy',syntax=0,third=second)=>spawnSync('bash',['-c',`set -euo pipefail
${fn}
warn(){ :; }
tail(){ :; }
ss(){ [[ "$*" == "-tanp sport = :443" ]] && echo ports; }
nginx(){ [[ "$*" == '-t' ]] && return "$SYNTAX"; return 1; }
systemctl(){
  if [[ "$*" == "is-active --quiet nginx" ]]; then return 0; fi
  if [[ "$*" == "restart nginx" ]]; then echo restart >&2; FIRST="$THIRD"; return 0; fi
  [[ "$*" == "reload nginx" ]] || return 1
  echo reload >&2
  FIRST="$SECOND"
}
curl(){
  echo check >&2
  [[ "$*" == *'--resolve einfo.example.invalid:443:127.0.0.1 https://einfo.example.invalid/api/user/master/state' && "$*" != *'--insecure'* && "$*" != *' -k '* ]] || return 29
  case "$FIRST" in
    ok) echo '{"hasMaster":false}';;
    malformed) echo '{"hasMaster":42}';;
    *) return "$FIRST";;
  esac
}
verify_https_domain einfo.example.invalid "$MODE"
`],{env:{...process.env,FIRST:first,SECOND:second,MODE:mode,SYNTAX:String(syntax),THIRD:third},encoding:'utf8'});
  const retry=check('7');
  assert.equal(retry.status,0,retry.stderr);
  assert.equal(retry.stderr,'check\nreload\ncheck\n');
  const restarted=check('7','7','after-deploy',0,'ok');
  assert.equal(restarted.status,0,restarted.stderr);
  assert.equal(restarted.stderr,'check\nreload\ncheck\nports\nrestart\ncheck\n');
  const closed=check('7','7');
  assert.notEqual(closed.status,0);
  assert.equal(closed.stderr,'check\nreload\ncheck\nports\nrestart\ncheck\n');
  for(const reason of ['60','22','malformed']){
    const failed=check('7',reason);
    assert.notEqual(failed.status,0);
    assert.equal(failed.stderr,'check\nreload\ncheck\n');
  }
  for(const failed of [check('60'),check('22'),check('malformed'),check('7','ok',''),check('7','ok','after-deploy',1)]){
    assert.notEqual(failed.status,0);assert.equal(failed.stderr,'check\n');
  }
});
