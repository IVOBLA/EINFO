import test from "node:test";
import assert from "node:assert/strict";
import {
  contactsToCsv,
  contactsToJson,
  normalizeImportRecord,
  parseContactsCsv,
  parseContactsImport,
  parseCsv,
} from "../services/contactsTransfer.js";

const sample = [
  {
    id: 1,
    display_name: "Abfallwirtschaft Feldkirchen",
    role_function: "Abfallwirtschaft",
    organization: "Stadtgemeinde Feldkirchen",
    notes: "Zeile 1; mit \"Zitat\"\nZeile 2",
    is_active: true,
    visible_roles: [],
    visibility: "full",
    channels: [
      { id: 7, type: "phone", value: "+4342762511232", label: "Büro", priority: 1, is_primary: true },
      { id: 8, type: "email", value: "umwelt@feldkirchen.at", label: "E-Mail", priority: 2, is_primary: false },
    ],
  },
  {
    display_name: "Bergrettung",
    role_function: "",
    organization: "",
    notes: "",
    is_active: false,
    visible_roles: ["S1", "LTSTB"],
    channels: [],
  },
];

test("CSV-Export -> Import ist verlustfrei (Umlaute, ; \" und Zeilenumbruch in Feldern)", () => {
  const csv = contactsToCsv(sample);
  assert.ok(csv.startsWith("﻿"), "BOM für Excel");
  const back = parseContactsCsv(csv);
  assert.equal(back.length, 2);
  assert.deepEqual(back, sample.map(normalizeImportRecord));
});

test("JSON-Export -> Import ist verlustfrei", () => {
  const back = parseContactsImport(contactsToJson(sample), { fileName: "x.json" });
  assert.deepEqual(back, sample.map(normalizeImportRecord));
});

test("JSON-Import: nacktes Array im API-Format, alte Felder unmasked/masked werden zu 'Sichtbar für'", () => {
  const legacy = [
    { display_name: "A", unmasked_roles: [], masked_roles: [], channels: [] },
    { display_name: "B", unmasked_roles: ["s1"], masked_roles: ["S2", "S1"], channels: [] },
  ];
  const r = parseContactsImport(JSON.stringify(legacy), { fileName: "kontakte.json" });
  assert.deepEqual(r[0].visible_roles, []);
  assert.deepEqual(r[1].visible_roles, ["S1", "S2"]);
});

test("CSV-Import: Komma als Trennzeichen, deutsche Werte, Kanaltyp aus Wert ableitbar", () => {
  const csv = "Name,Aktiv,Sichtbar für,Kanal1 Wert,Kanal2 Typ,Kanal2 Wert,Kanal2 Primär\nTest,nein,\"S1, S2\",x@y.at,Telefon,0664 123,ja\n";
  const [r] = parseContactsCsv(csv);
  assert.equal(r.display_name, "Test");
  assert.equal(r.is_active, false);
  assert.deepEqual(r.visible_roles, ["S1", "S2"]);
  assert.deepEqual(r.channels.map((c) => [c.type, c.value, c.is_primary]), [["email", "x@y.at", false], ["phone", "0664 123", true]]);
});

test("CSV: Formel-Injektion wird entschärft, Telefonnummern bleiben", () => {
  const csv = contactsToCsv([{ display_name: "=HYPERLINK(1)", channels: [{ type: "phone", value: "+43 1 234", priority: 1 }] }]);
  const row = parseCsv(csv)[1];
  assert.equal(row[0], "'=HYPERLINK(1)");
  assert.equal(row[7], "+43 1 234");
  assert.equal(parseContactsCsv(csv)[0].display_name, "=HYPERLINK(1)");
});

test("Ungültige Dateien werden abgelehnt", () => {
  assert.throws(() => parseContactsImport("{kaputt", { fileName: "a.json" }), /invalid_json/);
  assert.throws(() => parseContactsImport(JSON.stringify({ foo: 1 }), { format: "json" }), /invalid_format/);
  assert.throws(() => parseContactsCsv("Funktion;Organisation\nx;y"), /csv_missing_name_column/);
});

test("Erreichbarkeit und expliziter Prüfnachweis bleiben in CSV und JSON erhalten", () => {
  const c = {display_name:"Bereitschaft",channels:[{type:"phone",value:"+436641234567",
    availability:"on_call",verified_at:"2026-12-01",verification_source:"Offizielle Auskunft"},
    {type:"phone",value:"123",label:"Bereitschaft bestätigt"}]};
  for (const back of [parseContactsCsv(contactsToCsv([c])), parseContactsImport(contactsToJson([c]),{format:"json"})]) {
    assert.equal(back[0].channels[0].availability,"on_call");
    assert.equal(back[0].channels[0].verified_at,"2026-12-01");
    assert.equal(back[0].channels[1].availability,"unknown");
    assert.equal(back[0].channels[1].verified_at,null);
  }
  assert.equal(normalizeImportRecord({display_name:"X",channels:[{type:"phone",value:"123",verified_at:"2026-02-31",verification_source:"Auskunft"}]}).channels[0].verified_at,null);
});
