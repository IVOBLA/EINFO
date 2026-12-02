import test from "node:test";
import assert from "node:assert/strict";
import { channelKey, planContactImport } from "../services/contactsImportPlan.js";
const old = { id: "1", display_name: "Gemeinde A", organization: "Gemeinde", visible_roles: ["S1"], is_active: false,
  channels: [{ type: "phone", value: "+43 664 1234567", availability: "office", priority: 1, is_primary: true }] };
test("Normalisierte AT-Nummern und sichere Ergänzung ohne Sichtbarkeitsänderung", () => {
  assert.equal(channelKey(old.channels[0]), channelKey({type:"phone", value:"0664/1234567"}));
  const plan = planContactImport([{ ...old, visible_roles: [], is_active: true,
    channels: [{type:"phone", value:"0664/1234567"}, {type:"email", value:"info@example.at"}] }], [old]);
  assert.equal(plan.updated, 1);
  const next = plan.operations[0].payload;
  assert.deepEqual(next.visible_roles, ["S1"]);
  assert.equal(next.is_active, false);
  assert.equal(next.channels.length, 2);
  assert.equal(next.channels[0].availability, "office");
});
test("Namensgleichheit oder gemeinsam genutzte Nummer allein sind Konflikte", () => {
  const plan = planContactImport([{...old, channels: [{type:"phone",value:"999"}]},
    {display_name:"Andere Gemeinde", channels: old.channels}], [old]);
  assert.equal(plan.conflicts.length, 2);
  assert.equal(plan.operations.length, 0);
});
test("Mehrdeutige Bestandsdubletten werden nicht automatisch überschrieben", () => {
  const plan = planContactImport([old], [old, {...old, id:"2"}]);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.updated, 0);
});
test("Dubletten innerhalb derselben Importdatei werden im Plan berücksichtigt", () => {
  const plan = planContactImport([old, old], []);
  assert.equal(plan.created, 1);
  assert.equal(plan.updated, 1);
  assert.equal(plan.operations[0].id, plan.operations[1].id);
});

test("Eindeutiger Namenstreffer mit fremdem zusätzlichem Kanal bleibt Konflikt", () => {
  const other = {id:"2",display_name:"Andere Stelle",channels:[{type:"email",value:"other@example.at"}]};
  const plan = planContactImport([{...old,channels:[...old.channels,...other.channels]}],[old,other]);
  assert.equal(plan.updated,0);
  assert.equal(plan.conflicts.length,1);
  assert.deepEqual(new Set(plan.conflicts[0].candidateIds),new Set(["1","2"]));
});
