import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("CI contacts guard preserves an existing data directory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-guard-"));
  try {
    const file = path.join(dir, "protocol.json");
    const original = '[{"nr":42}]';
    fs.writeFileSync(file, original);
    const result = spawnSync(process.execPath, [fileURLToPath(new URL("./start-server.mjs", import.meta.url))], {
      env: { ...process.env, GITHUB_ACTIONS: "true", E2E_CORE_SQL:"1", E2E_CI_CONTACTS_DB: "1", E2E_PERF_FIXTURE: "0", E2E_DATA_DIR: dir },
      encoding: "utf8", timeout: 10000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires a fresh isolated GitHub Actions test server/);
    assert.equal(fs.readFileSync(file, "utf8"), original);
    assert.deepEqual(fs.readdirSync(dir), ["protocol.json"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("SQL browser and load fixtures require an isolated SQL database",()=>{
  for(const extra of [{E2E_CI_CONTACTS_DB:"0",E2E_PERF_FIXTURE:"0"},{E2E_CI_CONTACTS_DB:"0",E2E_PERF_FIXTURE:"1"},{E2E_CORE_SQL:"0",E2E_CI_CONTACTS_DB:"1",E2E_PERF_FIXTURE:"1"}]){
    const result=spawnSync(process.execPath,[fileURLToPath(new URL("./start-server.mjs",import.meta.url))],{
      env:{...process.env,GITHUB_ACTIONS:"true",E2E_CORE_SQL:"1",...extra},encoding:"utf8",timeout:10000
    });
    assert.equal(result.status,1);
    assert.match(result.stderr,/Core browser and load tests require a fresh isolated SQL CI database/);
  }
});
