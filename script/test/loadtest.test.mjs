import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {aggregateRows, approvedScope, nginxDomain, pinnedScope} from "../../e2e/support/installed-load-target.mjs";

const script = fileURLToPath(new URL("../loadtest.sh", import.meta.url));
const reporter = fileURLToPath(new URL("../loadtest-report.py", import.meta.url));
const run = args => spawnSync("bash", [script, ...args], {encoding: "utf8", input: ""});

test("load runner requires explicit approval for every noninteractive write mode", () => {
  const help = run(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--backup-both/);
  for (const args of [[], ["--unknown"], ["--normal", "--output"], ["--normal", "--base-url", "https://example.invalid"]]) {
    assert.equal(run(args).status, 2);
  }
  for (const mode of ["normal", "large", "endurance", "peak", "backup-normal", "backup-large",
    "backup-matrix", "all", "backup-internal", "backup-external", "backup-both"]) {
    const result = run(["--" + mode]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Schreibfreigabe fehlt/);
  }
});

test("nginx host discovery requires a unique HTTPS upstream for the installed port", () => {
  const block = (name, port, listener) =>
    `server { listen ${listener}; server_name ${name}; location / { proxy_pass http://127.0.0.1:${port}; } }`;
  const http = block("http.invalid", 4040, "80");
  const other = block("backup.invalid", 4041, "443 ssl");
  const target = block("einfo.invalid", 4040, "[::]:443 ssl");
  assert.equal(nginxDomain(http + other + target, 4040), "einfo.invalid");
  assert.throws(() => nginxDomain(http + other, 4040), /HTTPS-vHost/);
  assert.throws(() => nginxDomain(target + block("second.invalid", 4040, "443 ssl"), 4040), /HTTPS-vHost/);
});

test("operational mode, exercise identity and pinned generation restrict writes", async () => {
  const exercise = {scenario_id: "exercise", generation: "generation", exercise: true, active: true, workspace_status: "active", permitted: true};
  const db = row => ({query: async () => ({rows: [row]})});
  const status = {scenarioId: exercise.scenario_id, generation: exercise.generation, active: true};
  const scope = await approvedScope(db(exercise), status, "active");
  pinnedScope(JSON.stringify(scope), scope);
  assert.throws(() => pinnedScope(JSON.stringify({...scope, generation: "replacement"}), scope), /gewechselt/);
  await assert.rejects(approvedScope(db({...exercise, exercise: false}), status, "active"), /freigegebener/);
  await assert.rejects(approvedScope(db({...exercise, permitted: false}), status, "active"), /freigegebener/);
  await assert.rejects(approvedScope(db(exercise), status, "idle"), /Stabszustand/);
  const idle = {...exercise, active: false, generation: null, exercise: false, workspace_status: "planned"};
  const idleStatus = {...status, active: false, generation: null};
  await approvedScope(db(idle), idleStatus, "idle");
  await assert.rejects(approvedScope(db({...idle, workspace_status: "ended"}), idleStatus, "idle"), /freigegebener/);
  await assert.rejects(approvedScope(db(exercise), {...status, generation: "elsewhere"}, "active"), /widersprechen/);
});

test("an interrupted runner produces a ZIP with only diagnostic artifacts", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "einfo-report-"));
  try {
    const directory = path.join(root, "EINFO-Lasttest-mock-normal");
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, "profile"), "normal baseline idle\n");
    fs.writeFileSync(path.join(directory, "playwright-raw.log"), "secret-cookie");
    const result = spawnSync("python3", [reporter, directory, "143"], {encoding: "utf8"});
    assert.equal(result.status, 143, result.stderr);
    const zip = directory + ".zip";
    const names = spawnSync("python3", ["-m", "zipfile", "-l", zip], {encoding: "utf8"});
    assert.equal(names.status, 0, names.stderr);
    assert.match(names.stdout, /summary\.json/);
    assert.match(names.stdout, /journal-integrity\.json/);
    assert.doesNotMatch(names.stdout, /playwright-raw\.log/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "summary.json"), "utf8")).interrupted, true);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test("load database reads return whole rows and usable ETB timestamps", async () => {
  // system_audit besitzt eine Spalte „result“: Ein gleichnamiger Alias aggregierte nur diese Spalte.
  assert.doesNotMatch(aggregateRows("SELECT id,result FROM public.system_audit"), /json_agg\(result\)/);
  const {etbRows} = await import("../../e2e/support/journal-integrity.mjs");
  const row = {nr: 1, sender: "S3", information: "Test", registered_at: "2026-12-24T08:55:35.000Z", event_time: "2026-12-24T08:50:00.000Z"};
  const fromPg = {...row, registered_at: new Date(row.registered_at), event_time: new Date(row.event_time)};
  assert.deepEqual(etbRows([row]), etbRows([fromPg]));
  assert.ok(JSON.stringify(etbRows([row])).includes("24.12.2026"));
});
