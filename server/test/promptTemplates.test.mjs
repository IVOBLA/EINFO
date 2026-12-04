import {readFile} from "node:fs/promises";
import {test} from "node:test";
import assert from "node:assert/strict";
import {updatePromptTemplate} from "../routes/promptTemplateRoutes.mjs";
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
test("template writes reject invalid names, paths, content and unknown templates",()=>{
  for(const name of ["../test.txt","__proto__","evil"])assert.throws(()=>updatePromptTemplate(seed,name,"x"),{status:400});
  assert.throws(()=>updatePromptTemplate(seed,"new.txt","x"),{status:404});
  assert.throws(()=>updatePromptTemplate(seed,"chat_user_prompt.txt",null),{status:400});
  assert.throws(()=>resolvePromptTemplate(seed,"missing.txt"));
});
