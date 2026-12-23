import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,utimes,rm} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {describeIndexFiles,writeIndexFiles} from "../utils/knowledgeIndex.mjs";

test("Adminpanel: Zeitpunkt des letzten Ingests, auch bei älterem Index und nach ergänzten Antworten",async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"einfo-index-"));t.after(()=>rm(root,{recursive:true,force:true}));
  const dirs={knowledgeIndexDir:path.join(root,"shipped"),knowledgeIndexLocalDir:path.join(root,"local")};
  const chunks=["a.pdf","a.pdf","b.txt","generated:street_stats","verified_answers"].map((fileName,id)=>({id,fileName,text:"x"}));
  await mkdir(dirs.knowledgeIndexDir);
  await writeFile(path.join(dirs.knowledgeIndexDir,"meta.json"),JSON.stringify({dim:1,chunks}));
  await writeFile(path.join(dirs.knowledgeIndexDir,"ingest_report.json"),"{}");
  const read=async()=>{const {meta,...rest}=await describeIndexFiles(dirs);return rest;};
  assert.deepEqual(await read(),{builtAt:null,files:2,chunks:5},"ausgelieferter Index");
  await writeIndexFiles(dirs,{dim:1,chunks},[]);
  assert.equal((await read()).builtAt,null,"nur um Antworten ergänzte Kopie, kein Ingest");
  const report=path.join(dirs.knowledgeIndexLocalDir,"ingest_report.json"),built=new Date("2026-12-22T10:00:00Z");
  await writeFile(report,"{}");await utimes(report,built,built);
  assert.equal((await read()).builtAt,built.toISOString(),"Index vor dieser Erweiterung");
  await writeIndexFiles(dirs,{dim:1,builtAt:"2026-12-23T08:30:00.000Z",chunks},[]);
  assert.equal((await read()).builtAt,"2026-12-23T08:30:00.000Z");
});
