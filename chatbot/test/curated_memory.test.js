import {describe,it,expect} from "vitest";
import {formatCuratedMemory} from "../server/curated_memory.js";
describe("curated knowledge",()=>{
  it("limits semantic retrieval and marks human assertions as unverified",async()=>{
    const rows=[{subject:"A",content:"Relevant",scope:"user",verified:false},{subject:"B",content:"Unrelated",scope:"role"}];
    const result=await formatCuratedMemory(rows,"Frage",{embed:async()=>[1,0],batch:async()=>[[1,0],[0,1]]});
    expect(result).toContain("Relevant");expect(result).not.toContain("Unrelated");expect(result).toContain('"verifiziert":false');
  });
});
