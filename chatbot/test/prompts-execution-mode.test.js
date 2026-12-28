import {describe,expect,it,vi} from "vitest";

const templates={
  "task_section_first_step.txt":"first {{initialBoardSection}}",
  "task_section_operations.txt":"next {{phaseRequirements}}",
  "initial_board_section.txt":"{{initialBoardItems}}",
  "open_questions_guide.txt":"questions",
  "operations_user_prompt.txt":"normal {{scenarioControl}} {{taskSection}}",
};
vi.mock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{configPool:{query:async()=>({rows:[{settings:templates}]})}}}));
import {buildUserPrompt,resolvePromptTemplate} from "../server/prompts.js";

describe("operations prompt uses the scenario control of ESAS",()=>{
  const args={llmInput:{firstStep:false,roles:{active:["S2"]},elapsedMinutes:5,scenarioControl:"FREMDE_STEUERUNG"},compressedBoard:"",compressedAufgaben:"",compressedProtokoll:"",knowledgeContext:"",memorySnippets:[]};
  it("ignores a control text supplied by the caller",async()=>{
    const prompt=await buildUserPrompt(args);
    expect(prompt).toContain("normal");
    expect(prompt).not.toContain("FREMDE_STEUERUNG");
    expect(prompt).toContain("next");
  });
});

it("korrigiert bekannte S3-Alttexte ohne benutzerdefinierte Zusätze zu ersetzen",()=>{
 const old="S3: Einsatz/Taktik\nEigene Vorgabe";
 const output=resolvePromptTemplate({"test.txt":old},"test.txt");
 expect(output).toContain("Einsatztagebuch");
 expect(output).toContain("SKKM S. 39, 43");
 expect(output).toContain("Eigene Vorgabe");
 expect(output).not.toContain("Einsatz/Taktik");
});
