import {readFile} from "node:fs/promises";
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
