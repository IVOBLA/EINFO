// Entscheidet, ob ein PR die Playwright-Funktionstests braucht. Die Tests starten den Chatbot nicht
// (CHATBOT_AUTOSTART=0, EINFO_AI_ENABLED=0); reine Chatbot-, Wissensbasis- und Doku-Änderungen betreffen sie nicht.
// Aufruf: git diff --name-only … | node e2e/support/playwright-relevance.mjs   -> run=true|false
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const always=/^(?:server|client|modules|e2e)\//;
const ignored=/^(?:chatbot|docs|claude)\/|\.md$/i;
export const relevantFiles=files=>files.filter(file=>always.test(file)||!ignored.test(file));
// Ohne lesbare Dateiliste laufen die Tests immer.
export const needsPlaywright=files=>!files.length||relevantFiles(files).length>0;

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const files=readFileSync(0,"utf8").split("\n").map(line=>line.trim()).filter(Boolean);
  const relevant=relevantFiles(files);
  console.error(files.length+" geänderte Dateien, davon "+relevant.length+" für die Funktionstests relevant");
  console.log("run="+needsPlaywright(files));
}
