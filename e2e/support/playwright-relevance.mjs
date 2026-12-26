// Entscheidet, welche Playwright-Suiten ein PR braucht. Die Tests starten den Chatbot nicht (CHATBOT_AUTOSTART=0,
// EINFO_AI_ENABLED=0). Unbekannte Dateien lösen immer alle Suiten aus; der nächtliche Lauf prüft ohnehin alles.
// Aufruf: git diff --name-only … | node e2e/support/playwright-relevance.mjs   -> skip=<nicht nötige Suiten>
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

export const SUITES=["regression","workplace-s1","workplace-s3","workplace-s6","checklists","exercise-replay"];
const workplaces=["workplace-s1","workplace-s3","workplace-s6"];
// Erste zutreffende Regel gilt.
const rules=[
  // Ohne Wirkung auf die Funktionstests: Chatbot, Doku, Unit-Tests, Shell-Prüfungen und die übrige CI.
  [/^(?:chatbot|docs|claude)\/|^(?:server|client|script)\/test\/|^modules\/[^/]+\/test\/|\.(?:md|docx|pdf)$|^\.github\/workflows\/einfo-ci\.yml$/i,[]],
  // Einzelne Suiten
  [/^e2e\/tests\/16-/,["workplace-s1"]],
  [/^e2e\/tests\/1[78]-/,["workplace-s3"]],
  [/^e2e\/tests\/19-|^client\/src\/.*s6ContactOverview/i,["workplace-s6"]],
  [/^e2e\/tests\/21-/,["checklists"]],
  [/^e2e\/(?:tests\/03[bc]-|fixtures\/testlauf|playwright\.testlauf\.config|support\/(?:testlauf|laufzeit|ergebnis-reporter))/,["exercise-replay"]],
  [/^e2e\/tests\//,["regression"]],
  // Adminbereiche mit eigener Suite
  [/^client\/src\/components\/Workplace|^server\/(?:services|utils)\/(?:configW|w)orkplace/,["regression",...workplaces]],
  [/checklist/i,["regression","checklists"]],
  // Adminpanel, optionales Modul, Datenbankmigrationen, KI-Vorlagen und dieser Workflow: Kernsuite genügt.
  [/^modules\/|^client\/src\/components\/(?:admin\/|benchmark|LLMModelManager|[^/]*AdminPanel\.jsx$)|^client\/scripts\//i,["regression"]],
  [/^server\/db\/(?:migrations|seeds|registry\.mjs|migrations\.mjs)|^server\/routes\/promptTemplateRoutes\.mjs$/,["regression"]],
  [/^\.github\/workflows\/einfo-playwright\.yml$|^e2e\/support\/playwright-relevance/,["regression"]]
];
export function neededSuites(files){
  if(!files.length)return [...SUITES]; // Ohne lesbare Dateiliste laufen alle Tests.
  const needed=new Set(files.flatMap(file=>(rules.find(([pattern])=>pattern.test(file))??[null,SUITES])[1]));
  return SUITES.filter(suite=>needed.has(suite));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const files=readFileSync(0,"utf8").split("\n").map(line=>line.trim()).filter(Boolean);
  const needed=neededSuites(files);
  console.error(files.length+" geänderte Dateien, nötige Suiten: "+(needed.join(", ")||"keine"));
  console.log("skip="+SUITES.filter(suite=>!needed.includes(suite)).join(" "));
}
