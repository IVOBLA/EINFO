import {afterEach,describe,expect,it,vi} from "vitest";

const templates={
  "task_section_first_step.txt":"first {{initialBoardSection}}",
  "task_section_operations.txt":"next {{phaseRequirements}}",
  "initial_board_section.txt":"{{initialBoardItems}}",
  "open_questions_guide.txt":"questions",
  "operations_user_prompt.txt":"normal {{scenarioControl}} {{taskSection}}",
  "operations_user_prompt_experimental.txt":"experimental {{scenarioControl}} {{taskSection}}",
};
vi.mock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{configPool:{query:async()=>({rows:[{settings:templates}]})}}}));
import {buildUserPrompt,resolvePromptTemplate} from "../server/prompts.js";
import {setExperimentalExecution} from "../server/experimental_szenariopack/config/config_loader.js";

describe("operations prompt follows the current exercise engine",()=>{
  afterEach(()=>setExperimentalExecution(false));
  const args={llmInput:{firstStep:false,roles:{active:["S2"]},elapsedMinutes:5,scenarioControl:"EXPERIMENTAL_CONTROL"},compressedBoard:"",compressedAufgaben:"",compressedProtokoll:"",knowledgeContext:"",memorySnippets:[]};
  it("builds normal subsequent prompts without the retired flag",async()=>{
    setExperimentalExecution(false);
    const prompt=await buildUserPrompt(args);
    expect(prompt).toContain("normal");
    expect(prompt).not.toContain("EXPERIMENTAL_CONTROL");
    expect(prompt).toContain("next");
  });
  it("uses the experimental control only during experimental execution",async()=>{
    setExperimentalExecution(true);
    const prompt=await buildUserPrompt(args);
    expect(prompt).toContain("experimental EXPERIMENTAL_CONTROL");
    setExperimentalExecution(false);
    expect(await buildUserPrompt(args)).not.toContain("EXPERIMENTAL_CONTROL");
  });
});

it("korrigiert bekannte S3-Alttexte ohne benutzerdefinierte Zusätze zu ersetzen",()=>{
 const old="S3: Einsatz/Taktik\nEigene Vorgabe";
 const output=resolvePromptTemplate({"test.txt":old},"test.txt",false);
 expect(output).toContain("Einsatztagebuch");
 expect(output).toContain("SKKM S. 39, 43");
 expect(output).toContain("Eigene Vorgabe");
 expect(output).not.toContain("Einsatz/Taktik");
});
