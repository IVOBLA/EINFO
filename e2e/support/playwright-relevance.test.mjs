import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {neededSuites,SUITES} from "./playwright-relevance.mjs";

const chatbotOnly=["chatbot/server/rag/query_router.js","chatbot/knowledge/rollen_LtStb.json","chatbot/knowledge_index/meta.json",
  "docs/AENDERUNGEN_SEIT_V1_4.md","docs/ESAS_Hilfe_Admin.docx","claude/notiz.txt","AGENTS.md","server/test/x.test.mjs"];
test("reine Chatbot-, Wissensbasis- und Doku-Änderungen brauchen keine Suite",()=>assert.deepEqual(neededSuites(chatbotOnly),[]));
test("nur die betroffenen Suiten",()=>{
  for(const [file,expected] of [
    ["client/src/components/BenchmarkAdminPanel.jsx",["regression"]],["client/src/components/admin/adminHelpPanels.js",["regression"]],
    ["modules/ki-benchmark/repository.mjs",["regression"]],["server/db/migrations/config-047.sql",["regression"]],
    [".github/workflows/einfo-playwright.yml",["regression"]],["e2e/tests/11-admin-config.spec.mjs",["regression"]],
    ["e2e/tests/16-s1-workplace.spec.mjs",["workplace-s1"]],["e2e/tests/18-workplace-layout.spec.mjs",["workplace-s3"]],["e2e/fixtures/testlauf-v14.json",["exercise-replay"]],
    ["server/services/configWorkplaces.mjs",["regression","workplace-s1","workplace-s3","workplace-s6"]],
    ["server/routes/checklistRoutes.mjs",["regression","checklists"]]])
    assert.deepEqual(neededSuites([...chatbotOnly,file]),expected,file);
});
test("gemeinsamer Code, Pakete und Unbekanntes lösen alle Suiten aus; ohne Liste auch",()=>{
  for(const file of ["server/server.js","server/routes/protocol.js","client/src/App.jsx","e2e/support/helpers.mjs","package.json","package-lock.json","script/deploy.sh","neu.txt"])
    assert.deepEqual(neededSuites([...chatbotOnly,file]),SUITES,file);
  assert.deepEqual(neededSuites([]),SUITES);
});
test("Aufruf wie im Workflow",()=>{
  const run=input=>execFileSync(process.execPath,[fileURLToPath(new URL("./playwright-relevance.mjs",import.meta.url))],{input,encoding:"utf8",stdio:["pipe","pipe","ignore"]});
  assert.equal(run(chatbotOnly.join("\n")+"\n"),"skip="+SUITES.join(" ")+"\n");
  assert.equal(run("server/server.js\n"),"skip=\n");
  assert.equal(run(""),"skip=\n");
});
test("Workflow: jeder Schritt hängt an der Vorab-Prüfung, die Matrix selbst nicht",()=>{
  const text=readFileSync(new URL("../../.github/workflows/einfo-playwright.yml",import.meta.url),"utf8");
  assert.doesNotMatch(text,/^\s+paths(?:-ignore)?:/m);
  const matrix=text.slice(text.indexOf("\n  functional:"));
  assert.doesNotMatch(matrix,/^    if:/m);
  assert.match(matrix,new RegExp("suite: \\["+SUITES.join(", ")+"\\]"));
  const steps=matrix.slice(matrix.indexOf("\n    steps:")).split(/\n      - /).slice(1);
  assert.ok(steps.length>10);
  for(const step of steps)assert.match(step,/if: \$\{\{ .*!contains\(needs\.changes\.outputs\.skip, matrix\.suite\) \}\}/,step.split("\n")[0]);
});
