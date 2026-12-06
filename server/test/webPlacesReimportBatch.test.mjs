import test from "node:test";
import assert from "node:assert/strict";
import {webPlacesInsert} from "../services/webPlacesReimport.mjs";

test("web places reimport inserts a whole batch in one parameterized statement",()=>{
  const rows=Array.from({length:250},(_,i)=>({name:"Ort "+i,street:"Hauptplatz",lat:46+i/1000,lon:14+i/1000}));
  const [sql,values]=webPlacesInsert(rows);
  assert.equal(values.length,250*16);
  assert.equal((sql.match(/public\.ST_MakePoint/g)||[]).length,250);
  assert.match(sql,/ON CONFLICT DO NOTHING$/);
  assert.ok(!/\$4001\b/.test(sql));
  // Point order is (lon,lat) for every row, matching the previous single-row SQL.
  assert.match(sql,/ST_MakePoint\(\$10,\$9\)/);
  assert.match(sql,/ST_MakePoint\(\$26,\$25\)/);
  assert.equal(values[8],46);assert.equal(values[9],14);
  assert.equal(values[16+8],46.001);assert.equal(values[16+9],14.001);
});
