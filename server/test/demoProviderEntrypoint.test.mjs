import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

test("Production HTML entry and alternate entry both mount DemoModeProvider around authenticated pages",async()=>{
  const html=await readFile(new URL("../../client/index.html",import.meta.url),"utf8");
  assert.match(html,/src="\/src\/AufgMain\.jsx"/);
  for(const entry of ["AufgMain.jsx","main.jsx"]){
    const source=await readFile(new URL("../../client/src/"+entry,import.meta.url),"utf8");
    assert.match(source,/import DemoModeProvider from "\.\/components\/DemoModeProvider\.jsx"/);
    assert.match(source,/<User_SessionGate[^]*?<DemoModeProvider[^>]*>\{node\}<\/DemoModeProvider><\/User_SessionGate>/);
    assert.match(source,/withAuth\(<User_AdminPanel\/>\)/);
  }
});
