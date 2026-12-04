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

test("Session policy round-trips with revision, validation and Admin role restriction",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const url="/api/user/session-policy";
  let original;
  try{
    const initial=await admin.api.get(url);
    expect(initial.ok()).toBeTruthy();
    original=(await initial.json()).config;
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{...original,idleMinutes:0}})).status()).toBe(400);
    const response=await admin.api.put(url,{data:{...original,idleMinutes:original.idleMinutes+1,sweepSeconds:30}});
    expect(response.ok()).toBeTruthy();
    const updated=(await response.json()).config;
    expect(updated.revision).toBe(original.revision+1);
    expect((await admin.api.put(url,{data:original})).status()).toBe(409);
    expect((await (await admin.api.get(url)).json()).config).toEqual(updated);
    const me=(await (await s2.api.get("/api/user/me")).json()).session;
    expect(Math.abs(me.idleTimeoutMs-updated.idleMinutes*60000)).toBeLessThan(100);
  }finally{
    if(original){
      const current=(await (await admin.api.get(url)).json()).config;
      expect((await admin.api.put(url,{data:{...original,revision:current.revision}})).ok()).toBeTruthy();
    }
    await Promise.all([admin.close(),s2.close()]);
  }
});
