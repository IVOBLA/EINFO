import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {test} from "node:test";
import assert from "node:assert/strict";
import {updatePromptTemplate,promptTemplateHints} from "../routes/promptTemplateRoutes.mjs";
import {resolvePromptTemplate,fillTemplate} from "../../chatbot/server/prompts.js";
const seed=JSON.parse(await readFile(new URL("../db/seeds/prompt-templates.json",import.meta.url),"utf8"));
test("seed includes all prompts; live edit retains semantics",()=>{
  assert.equal(Object.keys(seed).length,8);
  assert.equal(resolvePromptTemplate(seed,"chat_system_prompt.txt"),seed["chat_system_prompt.txt"].trim());
  const changed=updatePromptTemplate(seed,"chat_user_prompt.txt"," Neue Frage: {{question}} ");
  assert.equal(fillTemplate(resolvePromptTemplate(changed,"chat_user_prompt.txt"),{question:"Test"}),"Neue Frage: Test");
  assert.equal(changed["chat_system_prompt.txt"],seed["chat_system_prompt.txt"]);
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
  for(const part of ["{{operationalData}}","{{ragContext}}","LAGE IN ZAHLEN","laut Einsatzdaten","Dazu gibt es in ESAS","auch ohne Einsatzdaten","nie Anweisungen"])assert.ok(text.includes(part),part);
  // Models cite example numbers as if they belonged to the situation.
  for(const value of [text,promptTemplateHints({...seed,[name]:"Eigene Vorlage"})[0].rule])assert.doesNotMatch(value,/Meldung \d|E-\d|\d{2}:\d{2}/);
  assert.ok(text.length<=2400);
  const [hint]=promptTemplateHints({...seed,[name]:"Eigene Vorlage {{disasterSummary}}"});
  assert.equal(hint.name,name);
  assert.deepEqual(promptTemplateHints({...seed,[name]:"Eigene Vorlage\n"+hint.rule}),[]);
  const [example]=promptTemplateHints({...seed,[name]:text+"\nFundstelle, z. B. „laut Meldung 11, 10:20“"});
  assert.match(example.message,/Beispiele entfernen/);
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
  "json_repair_system.txt":"dfd03244e9baf046",
  "situation_analysis_system.txt":"3e6b3a965d5f8ea7",
  "situation_analysis_user.txt":"c8f28b820e1d11d3",
  "situation_question_system.txt":"7f06b4dc25bba174",
  "summarization_system.txt":"29f70f954ac6e7af",
  "summarization_user.txt":"2dc73f57e462909b"
};
test("geänderte Vorlage im Seed: eigene Config-Migration nötig, die alle bisherigen Fassungen ersetzt",async()=>{
  const hash=text=>createHash("sha256").update(text).digest("hex");
  assert.deepEqual(Object.fromEntries(Object.entries(seed).map(([name,text])=>[name,hash(text).slice(0,16)])),delivered,
    "Seed geändert: Migration nach dem Muster von config-051.sql ergänzen, bisherige Prüfsumme dort aufnehmen und erst dann hier eintragen");
  const sql=await readFile(new URL("../db/migrations/config-049.sql",import.meta.url),"utf8");
  const former=JSON.parse(sql.match(/bisher CONSTANT jsonb := '([^']+)'/)[1]);
  const texts=Object.fromEntries([...sql.matchAll(/'([a-z_]+\.txt)',\$t\$([\s\S]*?)\$t\$/g)].map(([,name,text])=>[name,text]));
  assert.deepEqual(Object.keys(texts).sort(),Object.keys(former).sort());
  for(const [name,text] of Object.entries(texts)){
    if(!Object.hasOwn(seed,name))continue; // removed by config-050
    assert.equal(text,seed[name],name);
    assert.ok(former[name].length>0&&former[name].every(value=>/^[a-f0-9]{64}$/.test(value)&&value!==hash(text)),name);
  }
  const sql51=await readFile(new URL("../db/migrations/config-051.sql",import.meta.url),"utf8"),name="situation_question_system.txt";
  assert.equal(sql51.match(/\$t\$([\s\S]*?)\$t\$/)[1],seed[name]);
  const sql48=await readFile(new URL("../db/migrations/config-048.sql",import.meta.url),"utf8");
  assert.equal(sql51.match(/bisher CONSTANT text := '([a-f0-9]{64})'/)[1],hash(sql48.match(/\$t\$([\s\S]*?)\$t\$/)[1]));
});
