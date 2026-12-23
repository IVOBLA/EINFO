import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {casesFor,separateCases,standardCases} from "../catalog.mjs";
import {exerciseData,makeSnapshot} from "../operationalExercise.mjs";
import {answerOperationalQuestion} from "../../../server/utils/operationalContext.mjs";

const {rules}=JSON.parse(await readFile(new URL("../../../server/db/seeds/filtering_rules.json",import.meta.url),"utf8"));
const normal=text=>text.normalize("NFC").toLocaleLowerCase("de-AT");

test("Lagefragen mit Einsatzdaten und mit Wissensbasis: je 40 eigene Fälle, bisherige Gruppen unverändert",()=>{
  assert.equal(separateCases.length,80);
  const operational=casesFor("situation-question","operational-quick"),knowledge=casesFor("situation-question","knowledge-full");
  assert.deepEqual([operational.length,knowledge.length,casesFor("situation-question","full").length],[40,40,standardCases.filter(c=>c.task==="situation-question").length]);
  assert.equal(new Set([...standardCases,...separateCases].map(c=>c.id)).size,standardCases.length+80);
  const chat=standardCases.filter(c=>c.task==="chat");
  assert.deepEqual(knowledge.map(c=>[c.prompt,c.criterion]),chat.map(c=>[c.prompt,c.criterion]));
  assert.deepEqual(casesFor("chat","knowledge-full"),chat);
});
test("Einsatzdaten-Fälle gehen ans Sprachmodell, und alle Pflichtangaben stehen im Material",()=>{
  const snapshot=makeSnapshot("M");
  for(const {id,prompt,context,expectedFacts} of casesFor("situation-question","operational-full")){
    const data=exerciseData(snapshot,context.role),options={role:context.role,budget:12000,rules};
    assert.equal(answerOperationalQuestion(data,[prompt],options).kind,"context",id);
    const text=normal(answerOperationalQuestion(data,[prompt],{...options,allowDirect:false}).text);
    for(const fact of expectedFacts)assert.ok(text.includes(normal(fact)),id+": "+fact);
  }
});
