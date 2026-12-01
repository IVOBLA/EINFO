import test from "node:test";
import assert from "node:assert/strict";
import { onInitialSetup, runInitialSetupHooks } from "../utils/initialSetupHooks.mjs";

test("unkritischer Hook-Fehler wird nur protokolliert", async () => {
  const off = onInitialSetup(() => { throw new Error("egal"); });
  try { await runInitialSetupHooks({}); } finally { off(); }
});

test("kritischer Hook-Fehler bricht ab, alle Hooks laufen trotzdem", async () => {
  let later = false;
  const a = onInitialSetup(() => { throw new Error("Board kaputt"); }, { critical: true });
  const b = onInitialSetup(() => { later = true; });
  try {
    await assert.rejects(() => runInitialSetupHooks({}), /Initialsetup unvollständig: Board kaputt/);
    assert.equal(later, true);
  } finally { a(); b(); }
});
