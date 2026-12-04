import {test,expect} from "@playwright/test";
import {asRole} from "../support/helpers.mjs";

test("LLM- und Prompt-Konfiguration bleibt bei ausgeschaltetem Chatbot nutzbar",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const task="/api/llm/task-config",prompt="/api/llm/prompt-templates/chat_system_prompt.txt";
  let oldModel,oldPrompt;
  try{
    const config=await admin.api.get("/api/admin/llm-tasks");
    expect(config.ok()).toBeTruthy();
    oldModel=(await config.json()).tasks.chat.model;
    expect((await s2.api.get("/api/admin/llm-tasks")).status()).toBe(403);
    expect((await s2.api.post(task,{data:{taskType:"chat",updates:{model:"forbidden"}}})).status()).toBe(403);
    expect((await admin.api.post(task,{data:{taskType:"chat",updates:{model:"ci-model:latest"}}})).ok()).toBeTruthy();
    const changed=await admin.api.get("/api/admin/llm-tasks");
    expect((await changed.json()).tasks.chat.model).toBe("ci-model:latest");
    const response=await admin.api.get(prompt);
    expect(response.ok()).toBeTruthy();
    oldPrompt=(await response.json()).content;
    expect((await s2.api.put(prompt,{data:{content:"forbidden"}})).status()).toBe(403);
    expect((await admin.api.put(prompt,{data:{content:"CI Prompt"}})).ok()).toBeTruthy();
    expect((await (await admin.api.get(prompt)).json()).content).toBe("CI Prompt");
  }finally{
    if(oldModel!==undefined)expect((await admin.api.post(task,{data:{taskType:"chat",updates:{model:oldModel}}})).ok()).toBeTruthy();
    if(oldPrompt!==undefined)expect((await admin.api.put(prompt,{data:{content:oldPrompt}})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});
