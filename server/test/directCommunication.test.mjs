import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeDirectCommunication, directCommunicationText, hasDirectCommunication } from "../utils/directCommunication.mjs";
import { requiresOtherRecipientConfirmation, directCommunicationText as clientText } from "../../client/src/utils/protocolRecipients.js";

test("directCommunication: Text, Bereinigung, keine Zukunftszeit", () => {
  const at = new Date(2026, 10, 30, 13, 5).getTime();
  const dc = sanitizeDirectCommunication({ role: "S2", at, by: "Max" });
  assert.equal(dc.text, "Durch S2 direkt kommuniziert 30.11.2026 13:05");
  assert.equal(directCommunicationText(dc), dc.text);
  assert.equal(sanitizeDirectCommunication({ role: "<script>", at }), null);
  assert.equal(sanitizeDirectCommunication(null), null);
  const future = sanitizeDirectCommunication({ role: "S4", at: Date.now() + 3_600_000 });
  assert.ok(future.at <= Date.now());
  assert.ok(hasDirectCommunication({ directCommunication: dc }));
});

test("Client: direkt kommunizierte Ausgangsmeldung braucht keine LtStb-Bestätigung", () => {
  const item = { uebermittlungsart: { aus: true }, ergehtAn: [], ergehtAnText: "bh@ktn.gv.at" };
  assert.equal(requiresOtherRecipientConfirmation(item), true);
  const dc = sanitizeDirectCommunication({ role: "S2", at: new Date(2026, 10, 30, 13, 5).getTime() });
  assert.equal(requiresOtherRecipientConfirmation({ ...item, directCommunication: dc }), false);
  assert.equal(clientText({ directCommunication: dc }), "Durch S2 direkt kommuniziert 30.11.2026 13:05");
});
