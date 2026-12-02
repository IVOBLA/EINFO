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

test("Archivierungsphase bricht vor späteren Hooks ab", async () => {
  let later = false;
  const a = onInitialSetup(() => { throw new Error("Archiv nicht schreibbar"); }, {critical:true,phase:"before"});
  const b = onInitialSetup(() => { later = true; }, {phase:"before"});
  try {
    await assert.rejects(runInitialSetupHooks({}, "before"), /Archiv nicht schreibbar/);
    assert.equal(later,false);
  } finally { a(); b(); }
});
