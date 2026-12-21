import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parse } from "@babel/parser";

const source = readFileSync(new URL("../src/pages/User_AdminPanel.jsx", import.meta.url), "utf8");
const { program } = parse(source, { sourceType: "module", plugins: ["jsx"] });
const component = program.body.find(node => node.type === "ExportDefaultDeclaration").declaration;
const functions = component.body.body.filter(node => node.type === "FunctionDeclaration");
const refreshCode = ["loadWorkerConfig", "refresh"].map(name => {
  const declaration = functions.find(node => node.id.name === name);
  return declaration ? source.slice(declaration.start, declaration.end) : "";
}).join("\n");

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function harness({ reply, fetchFailure = false } = {}) {
  const roles = deferred();
  const worker = deferred();
  const state = { benchmark: null, locked: false, loading: false };
  const requests = [];
  const refresh = runInNewContext(refreshCode + "\nrefresh", {
    AbortController, workerConfigRequest: { current: null },
    get: path => { requests.push(path); return roles.promise; },
    fetch: async (path, options) => {
      requests.push(path);
      assert.equal(options.credentials, "include");
      assert.equal(options.cache, "no-store");
      if (fetchFailure) throw new Error("offline");
      await worker.promise;
      return reply || {
        ok: true, headers: new Headers({"X-ESAS-KI-Benchmark":"available"}),
        json: async () => ({config:{enabled:true, intervalMs:30000}})
      };
    },
    setBenchmarkState: value => { state.benchmark = value; },
    setWorkerConfig: value => { state.worker = value; },
    setWorkerConfigDraft: value => { state.draft = value; },
    setLoading: value => { state.loading = value; },
    setLocked: value => { state.locked = value; },
    setErr: value => { state.error = value; },
  });
  return { refresh, roles, worker, state, requests };
}

test("die Modulerkennung beginnt unabhängig von der entsperrungspflichtigen Rollenabfrage", async () => {
  const h = harness();
  const pending = h.refresh();
  try {
    assert.ok(h.requests.includes("/api/user/admin/worker/config"), "Worker-Konfiguration muss bereits angefordert sein");
    assert.ok(h.requests.includes("/roles"));
    h.roles.reject(Object.assign(new Error("MASTER_LOCKED"), {status:423}));
    h.worker.resolve();
    await pending;
    assert.equal(h.state.locked, true);
    assert.equal(h.state.benchmark, "available");
    assert.equal(h.state.worker.intervalMs, 30000);
    assert.equal(h.state.loading, false);
  } finally {
    h.roles.reject(Object.assign(new Error("MASTER_LOCKED"), {status:423}));
    h.worker.resolve();
    await pending;
  }
});

test("fehlendes oder nicht zugängliches Modul bleibt auch bei Master-Lock ausgeblendet", async () => {
  for (const options of [{reply:{ok:true,headers:new Headers(),json:async()=>({config:{}})}},{reply:{ok:false}},{fetchFailure:true}]) {
    const h = harness(options);
    const pending = h.refresh();
    h.roles.reject(Object.assign(new Error("MASTER_LOCKED"),{status:423}));
    h.worker.resolve();
    await pending;
    assert.ok(h.requests.includes("/api/user/admin/worker/config"));
    assert.equal(h.state.locked,true);
    assert.equal(h.state.benchmark,null);
    assert.equal(h.state.loading,false);
  }
});

test("Katalog bleibt lesbar, Änderungen bleiben bis zur bestätigten Entsperrung blockiert", () => {
  const opening = source.match(/<BenchmarkAdminPanel\s+id=\{[^}]+\}\s+locked=\{([^}]+)\}/);
  assert.ok(opening);
  const isLocked = (locked, loading, demoMasterLocked) => runInNewContext(opening[1], {locked, loading, demoMasterLocked});
  assert.equal(isLocked(true,false,false),true);
  assert.equal(isLocked(false,true,false),true);
  assert.equal(isLocked(false,false,null),true);
  assert.equal(isLocked(false,false,true),true);
  assert.equal(isLocked(false,false,false),false);
});
