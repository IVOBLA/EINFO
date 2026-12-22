import {test} from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {needsPlaywright} from "./playwright-relevance.mjs";

const chatbotOnly=["chatbot/server/rag/query_router.js","chatbot/knowledge/rollen_LtStb.json","chatbot/knowledge_index/meta.json",
  "docs/AENDERUNGEN_SEIT_V1_4.md","docs/ESAS_Hilfe_Admin.docx","claude/notiz.txt","AGENTS.md"];
test("reine Chatbot-, Wissensbasis- und Doku-Änderungen brauchen keine Funktionstests",()=>{
  assert.equal(needsPlaywright(chatbotOnly),false);
});
test("Server, Client, Module, E2E, Pakete und Workflow lösen immer aus; ohne Liste auch",()=>{
  for(const file of ["server/routes/x.mjs","client/src/App.jsx","client/public/Hilfe.pdf","modules/ki-benchmark/NUC.md","e2e/README.md",
    "package.json","package-lock.json","script/deploy.sh",".github/workflows/einfo-playwright.yml"])
    assert.equal(needsPlaywright([...chatbotOnly,file]),true,file);
  assert.equal(needsPlaywright([]),true);
});
test("Aufruf wie im Workflow",()=>{
  const run=input=>execFileSync(process.execPath,[fileURLToPath(new URL("./playwright-relevance.mjs",import.meta.url))],{input,encoding:"utf8",stdio:["pipe","pipe","ignore"]});
  assert.equal(run(chatbotOnly.join("\n")+"\n"),"run=false\n");
  assert.equal(run("server/index.js\n"),"run=true\n");
  assert.equal(run(""),"run=true\n");
});
test("Workflow: jeder Schritt hängt an der Vorab-Prüfung, die Matrix selbst nicht",()=>{
  const text=readFileSync(new URL("../../.github/workflows/einfo-playwright.yml",import.meta.url),"utf8");
  assert.doesNotMatch(text,/^\s+paths(?:-ignore)?:/m);
  const matrix=text.slice(text.indexOf("\n  functional:"));
  assert.doesNotMatch(matrix,/^    if:/m);
  const steps=matrix.slice(matrix.indexOf("\n    steps:")).split(/\n      - /).slice(1);
  assert.ok(steps.length>10);
  for(const step of steps)assert.match(step,/if: .*needs\.changes\.outputs\.run != 'false'/,step.split("\n")[0]);
});
