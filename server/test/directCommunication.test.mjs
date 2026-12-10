import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeDirectCommunication, directCommunicationText, hasDirectCommunication } from "../utils/directCommunication.mjs";
import { requiresOtherRecipientConfirmation, directCommunicationText as clientText } from "../../client/src/utils/protocolRecipients.js";

test("directCommunication: Text, Bereinigung, keine Zukunftszeit", () => {
  // feste Zeit in der Vergangenheit + explizites "now": unabhängig von Uhrzeit/Zeitzone des Testrechners (Codex #832)
  const at = new Date(2025, 10, 30, 13, 5).getTime();
  const now = at + 60_000;
  const dc = sanitizeDirectCommunication({ role: "S2", at, by: "Max" }, { now });
  assert.equal(dc.at, at);
  assert.equal(dc.text, "Durch S2 direkt kommuniziert 30.11.2025 13:05");
  assert.equal(directCommunicationText(dc), dc.text);
  assert.equal(sanitizeDirectCommunication({ role: "<script>", at }), null);
  assert.equal(sanitizeDirectCommunication(null), null);
  const future = sanitizeDirectCommunication({ role: "S4", at: now + 3_600_000 }, { now });
  assert.equal(future.at, now);                                   // Zukunftszeit -> "jetzt"
  assert.ok(hasDirectCommunication({ directCommunication: dc }));
});

test("Client: direkt kommunizierte Ausgangsmeldung braucht keine LtStb-Bestätigung", () => {
  const item = { uebermittlungsart: { aus: true }, ergehtAn: [], ergehtAnText: "bh@ktn.gv.at" };
  assert.equal(requiresOtherRecipientConfirmation(item), true);
  const at = new Date(2025, 10, 30, 13, 5).getTime();
  const dc = sanitizeDirectCommunication({ role: "S2", at }, { now: at + 60_000 });
  assert.equal(requiresOtherRecipientConfirmation({ ...item, directCommunication: dc }), false);
  assert.equal(clientText({ directCommunication: dc }), "Durch S2 direkt kommuniziert 30.11.2025 13:05");
  // ohne gespeicherten Text: aus der Zeit berechnet
  assert.equal(clientText({ directCommunication: { role: "S3", at } }), "Durch S3 direkt kommuniziert 30.11.2025 13:05");
});

test("Eingang durch Stabsstelle: direkt kommuniziert, keine LtStb-Bestätigung, MS ergänzt Kanal", async () => {
  const { staffIncomingCommunication } = await import("../utils/directCommunication.mjs");
  const { msCanCompleteChannel, msCanEditCoreFields } = await import("../utils/protocolCoreEdit.mjs");
  const at = new Date(2026, 11, 10, 15, 30).getTime();
  const ein = { uebermittlungsart: { ein: true } };
  const dc = staffIncomingCommunication(ein, ["S4"], { now: at, by: "Anna" });
  assert.equal(dc.role, "S4");
  assert.equal(dc.via, "eingang");
  assert.equal(dc.text, "Durch S4 direkt kommuniziert 10.12.2026 15:30");   // derselbe Text wie bei E-Mail
  assert.equal(directCommunicationText(dc), dc.text);
  // greift nicht für Meldestelle, LtStb, Ausgänge oder Ein+Aus
  assert.equal(staffIncomingCommunication(ein, ["MS"], { now: at }), null);
  assert.equal(staffIncomingCommunication(ein, ["LTSTB"], { now: at }), null);
  assert.equal(staffIncomingCommunication(ein, ["S3", "LTSTBSTV"], { now: at }), null);
  assert.equal(staffIncomingCommunication({ uebermittlungsart: { aus: true } }, ["S2"], { now: at }), null);
  assert.equal(staffIncomingCommunication({ uebermittlungsart: { ein: true, aus: true } }, ["S2"], { now: at }), null);
  // Kanal: bei E-Mail fix, beim Stabsstellen-Eingang ergänzt ihn die Meldestelle
  assert.equal(msCanCompleteChannel({ directCommunication: dc }), true);
  const mail = sanitizeDirectCommunication({ role: "S2", at }, { now: at });
  assert.equal(mail.via, "mail");
  assert.equal(msCanCompleteChannel({ directCommunication: mail }), false);
  // Inhalt ist wie bei einer bestätigten Meldung für die Meldestelle gesperrt
  assert.equal(msCanEditCoreFields({ directCommunication: dc }), false);
});
