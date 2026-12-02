import test from "node:test";
import assert from "node:assert/strict";
import {validateRestoreTarget} from "../services/manualDatabaseBackup.js";
test("DB-Restore darf aktive und Systemdatenbanken nicht als Ziel verwenden",()=>{
  const cfg={database:"einfo_osm"};
  for(const name of ["","einfo_osm","postgres","template0","template1","postgresql://host/db","x y"])
    assert.throws(()=>validateRestoreTarget(cfg,name));
  assert.equal(validateRestoreTarget(cfg,"einfo_restore"),"einfo_restore");
});
