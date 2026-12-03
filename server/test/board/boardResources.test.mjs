import test from "node:test";
import assert from "node:assert/strict";
import {cardKind, isBrigadeVehicle, planAssignment} from "../../utils/boardResources.mjs";

const v1 = {id:"1", label:"TLF", ort:"FF A", available:true};
const v2 = {id:"2", label:"KLF", ort:"FF A", available:true};
const makeCard = (id, kind, assignedVehicles = []) => ({id, cardKind:kind, assignedVehicles});
const makeBoard = (target, source, targetCol = "neu") => ({columns:{
  neu:{items:targetCol === "neu" ? [target] : []},
  "in-bearbeitung":{items:[...(targetCol === "in-bearbeitung" ? [target] : []), ...(source ? [source] : [])]},
  erledigt:{items:targetCol === "erledigt" ? [target] : []}
}});
test("Legacy-Kacheln bleiben kompatibel; freier Bereich ist eigenständige Kachelart", () => {
  assert.equal(cardKind({isArea:false}), "incident");
  assert.equal(cardKind({isArea:true}), "section");
  assert.equal(cardKind({isArea:true,cardKind:"area"}), "area");
});
for (const kind of ["incident","section","area"]) {
  test("alle Fahrzeuge der Feuerwehr auf " + kind, () => {
    const target = makeCard("target",kind);
    const plan = planAssignment(makeBoard(target), [v1,v2], target.id);
    assert.equal(plan.target.card,target);
    assert.deepEqual(plan.changes.map(c => c.vehicle.id),["1","2"]);
    assert.deepEqual(target.assignedVehicles,[]);
  });
}
test("bereits zugewiesene Fahrzeuge erfordern bestätigte Quellkachel", () => {
  const target = makeCard("target","area");
  const source = makeCard("source","incident",["1"]);
  const board = makeBoard(target,source);
  assert.equal(planAssignment(board,[v1,v2],target.id).status,409);
  assert.equal(planAssignment(board,[v1,v2],target.id,{"1":"wrong"}).status,409);
  const plan = planAssignment(board,[v1,v2],target.id,{"1":"source"});
  assert.equal(plan.changes[0].source.card,source);
  assert.deepEqual(source.assignedVehicles,["1"]);
});
test("einzelnes Fahrzeug aus Bereich verschieben, Rest unberührt", () => {
  const source = makeCard("source","area",["1","2"]);
  const target = makeCard("target","incident");
  const result = planAssignment(makeBoard(target,source),[v1],target.id,{"1":source.id});
  assert.deepEqual(result.changes.map(c => c.vehicle.id),["1"]);
  assert.deepEqual(source.assignedVehicles,["1","2"]);
});
test("Sammelzuordnung ist idempotent und dedupliziert", () => {
  const target = makeCard("target","area",["1"]);
  assert.deepEqual(planAssignment(makeBoard(target),[v1,v2,v2],target.id).changes.map(c=>c.vehicle.id),["2"]);
});
test("nicht verfügbare Fahrzeuge führen zum atomaren Abbruch", () => {
  const target = makeCard("target","section");
  assert.equal(planAssignment(makeBoard(target),[v1,{...v2,available:false}],target.id).status,409);
  assert.deepEqual(target.assignedVehicles,[]);
});
test("erledigte Kacheln und leere Gruppen ablehnen", () => {
  const target = makeCard("target","area");
  assert.equal(planAssignment(makeBoard(target,null,"erledigt"),[v1],target.id).status,409);
  assert.equal(planAssignment(makeBoard(target),[],target.id).status,404);
});
test("Fahrzeugklone sind keine zusätzlichen Fahrzeuge der Feuerwehr", () => {
  assert.equal(isBrigadeVehicle(v1),true);
  assert.equal(isBrigadeVehicle({...v1,cloneOf:"original"}),false);
  assert.equal(isBrigadeVehicle({...v1,isClone:true}),false);
});
