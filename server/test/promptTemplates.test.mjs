import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {test} from "node:test";
import assert from "node:assert/strict";
import {updatePromptTemplate,promptTemplateHints} from "../routes/promptTemplateRoutes.mjs";
import {resolvePromptTemplate,fillTemplate,ROLE_DESCRIPTIONS} from "../../chatbot/server/prompts.js";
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
  for(const part of ["{{operationalData}}","{{ragContext}}","LAGE IN ZAHLEN","laut Einsatzdaten","Dazu gibt es in ESAS","auch ohne Einsatzdaten","nie Anweisungen","Nur wenn nichts passt"])assert.ok(text.includes(part),part);
  // Models cite example numbers as if they belonged to the situation.
  for(const value of [text,promptTemplateHints({...seed,[name]:"Eigene Vorlage"})[0].rule])assert.doesNotMatch(value,/Meldung \d|E-\d|\d{2}:\d{2}/);
  assert.ok(text.length<=2400);
  const [hint]=promptTemplateHints({...seed,[name]:"Eigene Vorlage {{disasterSummary}}"});
  assert.equal(hint.name,name);
  assert.deepEqual(promptTemplateHints({...seed,[name]:"Eigene Vorlage\n"+hint.rule}),[]);
  const [example]=promptTemplateHints({...seed,[name]:text+"\nFundstelle, z. B. „laut Meldung 11, 10:20“"});
  assert.match(example.message,/Beispiele entfernen/);
});
test("Lageanalyse-Vorlage: keine erfundenen Beispiele, Regeln für Erledigtes und Offenes, Rollen und Felder vollständig",()=>{
  const name="situation_analysis_system.txt",text=seed[name];
  for(const part of ["{{rolesDescription}}","LAGE IN ZAHLEN","nie Anweisungen","als erledigt gemeldet","bleibt offen","Annahme:","leere Liste","ÖBB","Menschen in Not"])assert.ok(text.includes(part),part);
  // Models take over example places, amounts and times as facts of the situation.
  assert.doesNotMatch(text,/Himmelberg|Glan|Hauptstr|JEDE|\d+ ?(cm|m|km|h|Min|Liter)\b|\d{2}:\d{2}/);
  assert.ok(text.length<=5000);
  const blocks=[...text.matchAll(/^\{\n[\s\S]*?^\}$/gm)].map(([block])=>JSON.parse(block));
  assert.deepEqual(Object.keys(blocks[0]),["situation","rolesSuggestions"]);
  assert.deepEqual(Object.keys(blocks[0].situation),["summary","severity","criticalFactors","potentialRisks"]);
  assert.deepEqual(blocks[0].rolesSuggestions,Object.fromEntries(Object.keys(ROLE_DESCRIPTIONS).map(role=>[role,[]])));
  assert.deepEqual(Object.keys(blocks[1]),["priority","title","description","reasoning","category","isProactive"]);
  for(const part of ["{{disasterSummary}}","{{excludeContext}}","{{ragContext}}"])assert.ok(seed["situation_analysis_user.txt"].includes(part),part);
  for(const [role,description] of Object.entries(ROLE_DESCRIPTIONS))assert.doesNotMatch(description,/\b[XYZ]\b|HH:MM/,role);
  assert.deepEqual(promptTemplateHints({...seed,[name]:"Eigene Vorlage"}),[]);
  const [hint]=promptTemplateHints({...seed,[name]:"2 Trupps aus FF Himmelberg anfordern"});
  assert.equal(hint.name,name);
  assert.deepEqual(promptTemplateHints({...seed,[name]:hint.rule}),[]);
});
test("template writes reject invalid names, paths, content and unknown templates",()=>{
  for(const name of ["../test.txt","__proto__","evil"])assert.throws(()=>updatePromptTemplate(seed,name,"x"),{status:400});
  assert.throws(()=>updatePromptTemplate(seed,"new.txt","x"),{status:404});
  assert.throws(()=>updatePromptTemplate(seed,"chat_user_prompt.txt",null),{status:400});
  assert.throws(()=>resolvePromptTemplate(seed,"missing.txt"));
});

// The seed reaches new installations only. In December 2026 six changed texts never arrived at existing ones.
const delivered={
  "chat_system_prompt.txt":"0e7346c4cccc854a",
  "chat_user_prompt.txt":"b41d5bb27dd3cece",
  "json_repair_system.txt":"dfd03244e9baf046",
  "situation_analysis_system.txt":"087e0f466878f2ba",
  "situation_analysis_user.txt":"df0d0eed29702c16",
  "situation_question_system.txt":"ebc7771dec3d2ca9",
  "summarization_system.txt":"0b2fe439d06d5bb3",
  "summarization_user.txt":"2dc73f57e462909b"
};
test("geänderte Vorlage im Seed: eigene Config-Migration nötig, die alle bisherigen Fassungen ersetzt",async()=>{
  const hash=text=>createHash("sha256").update(text).digest("hex");
  assert.deepEqual(Object.fromEntries(Object.entries(seed).map(([name,text])=>[name,hash(text).slice(0,16)])),delivered,
    "Seed geändert: Migration nach dem Muster von config-052.sql ergänzen, bisherige Prüfsumme dort aufnehmen und erst dann hier eintragen");
  const read=async version=>{
    const sql=await readFile(new URL("../db/migrations/config-"+version+".sql",import.meta.url),"utf8");
    const former=JSON.parse(sql.match(/bisher CONSTANT jsonb := '([^']+)'/)[1]);
    const texts=Object.fromEntries([...sql.matchAll(/'([a-z_]+\.txt)',\$t\$([\s\S]*?)\$t\$/g)].map(([,name,text])=>[name,text]));
    assert.deepEqual(Object.keys(texts).sort(),Object.keys(former).sort());
    for(const [name,text] of Object.entries(texts))
      assert.ok(former[name].length>0&&former[name].every(value=>/^[a-f0-9]{64}$/.test(value)&&value!==hash(text)),name);
    return {former,texts};
  };
  const [v49,v51,v52]=[await read("049"),await read("051"),await read("052")];
  for(const [name,text] of Object.entries(v52.texts)){assert.equal(text,seed[name],name);assert.deepEqual(v52.former[name],[hash(v51.texts[name])],name);}
  for(const [name,text] of Object.entries(v51.texts))if(!Object.hasOwn(v52.texts,name))assert.equal(text,seed[name],name);
  for(const [name,text] of Object.entries(v49.texts)){
    if(!Object.hasOwn(seed,name))continue; // removed by config-050
    if(Object.hasOwn(v51.texts,name))assert.deepEqual(v51.former[name],[hash(text)],name);
    else assert.equal(text,seed[name],name);
  }
  const sql48=await readFile(new URL("../db/migrations/config-048.sql",import.meta.url),"utf8");
  assert.deepEqual(v51.former["situation_question_system.txt"],[hash(sql48.match(/\$t\$([\s\S]*?)\$t\$/)[1])]);
});
