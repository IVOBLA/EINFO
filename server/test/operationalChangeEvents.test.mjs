import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {coreChangeEvents} from "../utils/operationalChangeEvents.mjs";
const board=url=>coreChangeEvents({url}).find(([name])=>name==="operational:changed")?.[1].board;
test("Meldungen und Aufgaben melden: Einsatzboard unverändert",()=>{
  for(const url of ["/api/protocol","/api/protocol/","/api/protocol/12","/api/protocol/12/finalize","/api/protocol/12/ms-done",
    "/api/aufgaben","/api/aufgaben/abc/status","/api/aufgaben/reorder","/api/aufgaben/ensure","/api/aufgaben/S2/x/files"])
    assert.equal(board(url),false,url);
});
test("alle übrigen und unbekannten Änderungen laden das Einsatzboard neu",()=>{
  for(const url of ["","/api/cards","/api/cards/1/move","/api/vehicles","/api/protocol/stab/hochfahren","/api/protocol/einsatz/beenden",
    "/api/user/admin/initialsetup","/api/admin/demo-mode","/api/operational/ai-actions/1/resolve","/api/incidents/1/uploads","/api/aufgabenneu"]){
    assert.equal(coreChangeEvents({url}).length,2,url);
    assert.equal(board(url),undefined,url);
  }
});
test("eine Bearbeitungssperre aktualisiert nur die Meldungsliste",()=>{
  assert.deepEqual(coreChangeEvents({url:"/api/protocol/7/lock",nr:7,ts:1}),[["protocol:changed",{nr:7,ts:1}]]);
});
test("Meldungs- und Aufgabenbefehle nehmen keine Board-Sperre",()=>{
  // Schlägt an, sobald einer dieser Befehle das Einsatzboard ändert: dann muss auch board:false entfallen.
  for(const name of ["operationalProtocolCommands","operationalProtocolIntake","operationalTaskCommands"]){
    const source=fs.readFileSync(new URL("../services/"+name+".mjs",import.meta.url),"utf8");
    assert.doesNotMatch(source,/\bboard\s*:\s*true|\btx\.(?:incidents|units|resources)\b/,name);
  }
});
