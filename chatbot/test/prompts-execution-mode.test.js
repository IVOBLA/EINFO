import {expect,it,vi} from "vitest";
vi.mock("../server/database_registry.js",()=>({chatbotDatabaseRegistry:{}}));
import {resolvePromptTemplate} from "../server/prompts.js";

it("korrigiert bekannte S3-Alttexte ohne benutzerdefinierte Zusätze zu ersetzen",()=>{
 const old="S3: Einsatz/Taktik\nEigene Vorgabe";
 const output=resolvePromptTemplate({"test.txt":old},"test.txt");
 expect(output).toContain("Einsatztagebuch");
 expect(output).toContain("SKKM S. 39, 43");
 expect(output).toContain("Eigene Vorgabe");
 expect(output).not.toContain("Einsatz/Taktik");
});
