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
