// Alarmzeit aus dem Einsatz-Feed: österreichische Wandzeit ohne Zonenangabe
// muss unabhängig von der Zeitzone des Server-Prozesses als Europe/Vienna gelten.
import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const module=fileURLToPath(new URL("../utils/fetcherInput.mjs",import.meta.url));
const cases=[
  ["21.12.2026 08:29:23","2026-12-21T07:29:23.000Z"], // Winterzeit +1 h
  ["15.07.2026 08:29","2026-07-15T06:29:00.000Z"],    // Sommerzeit +2 h
  ["29.03.2026 03:30","2026-03-29T01:30:00.000Z"],    // nach Umstellung auf Sommerzeit
  ["25.10.2026 03:30:00","2026-10-25T02:30:00.000Z"], // nach Umstellung auf Winterzeit
  [" 01.01.2027 00:00 ","2026-12-31T23:00:00.000Z"],  // Leerzeichen, Jahreswechsel
];
for(const tz of ["UTC","Europe/Vienna","America/New_York","Asia/Tokyo"]){
  test(`parseAT liest Feed-Zeit als Europe/Vienna (Prozess-TZ ${tz})`,()=>{
    const code=`import {parseAT,normalizeUpdatedField} from ${JSON.stringify(module)};
      console.log(JSON.stringify(${JSON.stringify(cases)}.map(([s])=>[parseAT(s),normalizeUpdatedField(s)])));`;
    const run=spawnSync(process.execPath,["--input-type=module","-e",code],{env:{...process.env,TZ:tz},encoding:"utf8"});
    assert.equal(run.status,0,run.stderr);
    const result=JSON.parse(run.stdout);
    cases.forEach(([input,expected],i)=>{
      assert.equal(result[i][0],expected,`parseAT(${input})`);
      assert.equal(result[i][1],expected,`normalizeUpdatedField(${input})`);
    });
  });
}
test("parseAT lehnt ungültige Eingaben ab",async()=>{
  const {parseAT}=await import("../utils/fetcherInput.mjs");
  for(const v of [null,"","2026-12-21T08:29:23","21.12.26 08:29","21.12.2026"])assert.equal(parseAT(v),null);
});
