// Auftrag 2.5 (11.12.2026): „Eingang durch Stabsstelle“ auf allen Einstiegen verifizieren.
// Der Vermerk „Durch <Stabsstelle> direkt kommuniziert <Datum Zeit>“ wird nur vom Server gesetzt.
import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {staffIncomingCommunication} from "../utils/directCommunication.mjs";
import {msCanCompleteChannel} from "../utils/protocolCoreEdit.mjs";
import {sheetHtml} from "../utils/protocolSheetHtml.mjs";
import {createOperationalProtocolIntake} from "../services/operationalProtocolIntake.mjs";

const at = new Date(2026, 11, 10, 15, 30).getTime();   // Ortszeit des Servers
const ein = {uebermittlungsart: {ein: true}};

test("Benutzer mit mehreren Rollen: erste Stabsstelle der Anmeldung; MS/LtStb/EL beteiligt → kein Vermerk", () => {
  assert.equal(staffIncomingCommunication(ein, ["S2", "S3"], {now: at}).role, "S2");
  assert.equal(staffIncomingCommunication(ein, ["S3", "S2"], {now: at}).role, "S3");
  assert.equal(staffIncomingCommunication(ein, ["s5"], {now: at}).role, "S5");
  for (const roles of [["S2", "MS"], ["MELDESTELLE", "S4"], ["EL", "S2"], ["S6", "LTSTB"]])
    assert.equal(staffIncomingCommunication(ein, roles, {now: at}), null, roles.join("+"));
  assert.equal(staffIncomingCommunication(ein, [], {now: at}), null);
});

test("Ausdruck (Formularfuß am PDF): Vermerk statt Unterschriftslinie, LtStb-Bestätigung hat Vorrang", () => {
  const dc = staffIncomingCommunication(ein, ["S2"], {now: at});
  const html = sheetHtml({infoTyp: "Info", information: "Telefonat mit Bauhof", uebermittlungsart: {ein: true}, directCommunication: dc}, "S2", 5, null);
  assert.match(html, /Durch S2 direkt kommuniziert 10\.12\.2026 15:30/);
  assert.doesNotMatch(html, /class="ea-sign"/);
  const confirmed = sheetHtml({infoTyp: "Info", directCommunication: dc,
    otherRecipientConfirmation: {confirmed: true, by: "Huber", byRole: "LTSTB", at}}, "S2", 5, null);
  assert.doesNotMatch(confirmed, /direkt kommuniziert/);
});

test("Meldestelle kann beim Stabsstellen-Eingang den Kanal ergänzen, beim E-Mail-Direktversand nicht", () => {
  const dc = staffIncomingCommunication(ein, ["S2"], {now: at});
  assert.equal(msCanCompleteChannel({directCommunication: dc}), true);
  assert.equal(msCanCompleteChannel({directCommunication: {...dc, via: "mail"}}), false);
});

test("Eingang aus einer Aufgabe (Aufgabenboard) erhält den Vermerk wie das Formular", async () => {
  const scope = {id: "active", generation: randomUUID()}, taskId = randomUUID();
  let created;
  const domain = {atomic: async (_o, fn) => fn({protocol: {findIntakeReplay: async () => null,
    async createIntake(command) { created = command; return {entry: {id: "x", gz: 9, details: {zu: ""}}, replayed: false}; }},
  tasks: {get: async () => ({responsible_id: "S2"}), linkFromProtocol: async () => {}}})};
  const intake = createOperationalProtocolIntake({domain, getDefaultDueMinutes: async () => 30});
  const payload = {datum: "2026-12-10", zeit: "15:30", uebermittlungsart: {ein: true, kanalNr: "Telefon"}, anvon: "Von: Bauhof Musterort",
    infoTyp: "Info", information: "Rückruf Bauhof", massnahmen: [], ergehtAn: [], meta: {}};
  await intake.create({scope, payload, actor: {id: 3, label: "S2"}, actorRole: "S2", requestKey: randomUUID(),
    originTask: {taskId, roleId: "S2"},
    staffDirectCommunication: input => staffIncomingCommunication(input, ["S2"], {now: at, by: "S2"})});
  assert.equal(created.input.details.directCommunication.text, "Durch S2 direkt kommuniziert 10.12.2026 15:30");
  assert.equal(created.input.details.directCommunication.via, "eingang");
  // Die Stabsstelle setzt den Kanal bei ihrem eigenen Eingang selbst; er wird nicht verworfen.
  assert.match(JSON.stringify(created.input), /Telefon/);
});

test("Ausgang einer Stabsstelle bleibt bestätigungspflichtig (kein Vermerk)", () => {
  assert.equal(staffIncomingCommunication({uebermittlungsart: {aus: true}}, ["S2"], {now: at}), null);
});
