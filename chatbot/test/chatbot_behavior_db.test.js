import {test,expect} from "vitest";
import {CONFIG} from "../server/config.js";
import {readChatbotBehavior,runWithChatbotBehavior} from "../server/chatbot_behavior_db.js";
import {defaultChatbotBehavior} from "../../server/utils/chatbotBehaviorConfig.mjs";
const read=settings=>async()=>({rows:[{settings}]});
test("AI request scopes use isolated settings, not stale global state",async()=>{
  const outside=CONFIG.rag.topK;
  const first={...defaultChatbotBehavior,ragTopK:3,defaultSeed:77};
  const second={...defaultChatbotBehavior,ragTopK:8,defaultSeed:99};
  await Promise.all([
    runWithChatbotBehavior(async()=>{await Promise.resolve();expect(CONFIG.rag.topK).toBe(3);expect(CONFIG.defaultSeed).toBe(77);},read(first)),
    runWithChatbotBehavior(async()=>{await Promise.resolve();expect(CONFIG.rag.topK).toBe(8);expect(CONFIG.defaultSeed).toBe(99);},read(second)),
  ]);
  expect(CONFIG.rag.topK).toBe(outside);
});
test("unavailable or malformed policy rejects AI work",async()=>{
  await expect(readChatbotBehavior(read({}))).rejects.toMatchObject({status:503});
  await expect(runWithChatbotBehavior(()=>{throw Error("must not execute");},async()=>{throw Error("offline");})).rejects.toMatchObject({status:503});
});
