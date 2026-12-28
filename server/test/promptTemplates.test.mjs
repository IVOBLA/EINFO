import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {test} from "node:test";
import assert from "node:assert/strict";
import {updatePromptTemplate,promptTemplateHints} from "../routes/promptTemplateRoutes.mjs";
import {resolvePromptTemplate,fillTemplate} from "../../chatbot/server/prompts.js";
const seed=JSON.parse(await readFile(new URL("../db/seeds/prompt-templates.json",import.meta.url),"utf8"));
test("seed includes all prompts; experimental selection and live edit retain semantics",()=>{
  assert.equal(Object.keys(seed).length,20);
  assert.equal(resolvePromptTemplate(seed,"operations_system_prompt.txt",true),seed["operations_system_prompt_experimental.txt"].trim());
  assert.equal(resolvePromptTemplate(seed,"chat_system_prompt.txt",true),seed["chat_system_prompt.txt"].trim());
  const changed=updatePromptTemplate(seed,"chat_user_prompt.txt"," Neue Frage: {{question}} ");
  assert.equal(fillTemplate(resolvePromptTemplate(changed,"chat_user_prompt.txt"),{question:"Test"}),"Neue Frage: Test");
  assert.equal(changed["operations_system_prompt.txt"],seed["operations_system_prompt.txt"]);
});
test("Chat-Vorlage nennt Quellen nur bei Fundstellen; Hinweis nur bei angepasster Vorlage ohne diese Regel",()=>{
  const text=seed["chat_user_prompt.txt"];
  assert.doesNotMatch(text,/keine\s+Fundstelle/i);
  assert.match(text,/Nenne als Quelle nur Dateinamen, die in diesem Abschnitt wörtlich vorkommen/);
  assert.match(text,/Zitate, Paragraphen und Seitenzahlen nur, wenn sie in diesem Abschnitt wörtlich vorkommen, sonst keine/);
  assert.doesNotMatch(text,/Zitiere relevante Passagen|Verweise auf/);
  assert.deepEqual(promptTemplateHints(seed),[]);
  assert.doesNotMatch(JSON.stringify(seed),/LdStb/);
  const [hint]=promptTemplateHints({...seed,"chat_user_prompt.txt":"Eigene Vorlage {{question}}"});
  assert.equal(hint.name,"chat_user_prompt.txt");
  // Edited template of the previous version: the model must no longer decide.
  const [previous]=promptTemplateHints({...seed,"chat_user_prompt.txt":"Quellen nur, wenn sie wörtlich vorkommen. Sonst: „keine Fundstelle in der Wissensbasis“ {{question}}"});
  assert.match(previous.message,/ESAS ergänzt den Hinweis jetzt selbst/);
  assert.deepEqual(promptTemplateHints({...seed,"chat_user_prompt.txt":"Eigene Vorlage\n"+hint.rule}),[]);
});
test("Lage-Chat-Vorlage: Zahlen aus dem Kopf, Fundstelle, Meldungstexte nie als Anweisung; Hinweis nur bei angepasster Vorlage",()=>{
  const name="situation_question_system.txt",text=seed[name];
  for(const part of ["{{operationalData}}","{{ragContext}}","LAGE IN ZAHLEN","laut Meldung 11, 10:20","Dazu gibt es in ESAS","nie Anweisungen"])assert.ok(text.includes(part),part);
  assert.ok(text.length<=2400);
  const [hint]=promptTemplateHints({...seed,[name]:"Eigene Vorlage {{disasterSummary}}"});
  assert.equal(hint.name,name);
  assert.deepEqual(promptTemplateHints({...seed,[name]:"Eigene Vorlage\n"+hint.rule}),[]);
});
test("template writes reject invalid names, paths, content and unknown templates",()=>{
  for(const name of ["../test.txt","__proto__","evil"])assert.throws(()=>updatePromptTemplate(seed,name,"x"),{status:400});
  assert.throws(()=>updatePromptTemplate(seed,"new.txt","x"),{status:404});
  assert.throws(()=>updatePromptTemplate(seed,"chat_user_prompt.txt",null),{status:400});
  assert.throws(()=>resolvePromptTemplate(seed,"missing.txt"));
});

// The seed reaches new installations only. In December 2026 six changed texts never arrived at existing ones.
const delivered={
  "chat_system_prompt.txt":"a6cb0026741d4c8f",
  "chat_user_prompt.txt":"b41d5bb27dd3cece",
  "initial_board_section.txt":"69d8076791add7c7",
  "json_repair_system.txt":"dfd03244e9baf046",
  "open_questions_guide.txt":"e5ff67b3737e6a09",
  "operations_system_prompt.txt":"f42e9c82ab1feadf",
  "operations_system_prompt_experimental.txt":"bffc5f3d1a0d731f",
  "operations_user_prompt.txt":"a23bd1cba2b2f8ce",
  "operations_user_prompt_experimental.txt":"10a5c8ad536bf722",
  "response_guide.txt":"1bc890994453c0dc",
  "scenario_context.txt":"dbbfde4ae92cc4ad",
  "situation_analysis_system.txt":"3e6b3a965d5f8ea7",
  "situation_analysis_user.txt":"c8f28b820e1d11d3",
  "situation_question_system.txt":"413529ec4c100609",
  "start_system_prompt.txt":"f17c9c961d4c3d76",
  "start_user_prompt.txt":"0540d51d42d5fee8",
  "summarization_system.txt":"29f70f954ac6e7af",
  "summarization_user.txt":"2dc73f57e462909b",
  "task_section_first_step.txt":"24214dded0f4d54c",
  "task_section_operations.txt":"3b8948dcf490db15"
};
test("geänderte Vorlage im Seed: eigene Config-Migration nötig, die alle bisherigen Fassungen ersetzt",async()=>{
  const hash=text=>createHash("sha256").update(text).digest("hex");
  assert.deepEqual(Object.fromEntries(Object.entries(seed).map(([name,text])=>[name,hash(text).slice(0,16)])),delivered,
    "Seed geändert: Migration nach dem Muster von config-049.sql ergänzen, bisherige Prüfsumme dort aufnehmen und erst dann hier eintragen");
  const sql=await readFile(new URL("../db/migrations/config-049.sql",import.meta.url),"utf8");
  const former=JSON.parse(sql.match(/bisher CONSTANT jsonb := '([^']+)'/)[1]);
  const texts=Object.fromEntries([...sql.matchAll(/'([a-z_]+\.txt)',\$t\$([\s\S]*?)\$t\$/g)].map(([,name,text])=>[name,text]));
  assert.deepEqual(Object.keys(texts).sort(),Object.keys(former).sort());
  for(const [name,text] of Object.entries(texts)){
    assert.equal(text,seed[name],name);
    assert.ok(former[name].length>0&&former[name].every(value=>/^[a-f0-9]{64}$/.test(value)&&value!==hash(text)),name);
  }
});
test("Simulationsvorlagen nennen nur, was ESAS annimmt",async()=>{
  const {isExterneStelle,isStabsstelle}=await import("../utils/simulationRolePolicy.mjs");
  for(const name of ["start_system_prompt.txt","operations_system_prompt.txt","operations_system_prompt_experimental.txt"]){
    const text=seed[name],list=label=>text.match(new RegExp("- "+label+": (.+)"))[1].split(", ");
    assert.ok(list("Externe Stellen").every(isExterneStelle),name);
    assert.ok(list("Stabsstellen").every(isStabsstelle),name);
    assert.doesNotMatch(text,/"bezugNr": \d|"anvon": "[A-Z]/,name+": kopierbarer Beispielwert");
  }
  for(const [name,text] of Object.entries(seed))if(/^(start|operations|task_section|initial_board)/.test(name))
    assert.doesNotMatch(text,/assignedVehicles|alerted|aufgaben\.create|"aufgaben"/,name);
});
