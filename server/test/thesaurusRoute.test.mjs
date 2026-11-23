import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import createThesaurusRouter from "../routes/thesaurus.js";

test("Thesaurus liegt im konfigurierten Verzeichnis und liefert Defaults", async () => {
  const confDir = fs.mkdtempSync(path.join(os.tmpdir(), "thes-"));
  const app = express();
  app.use("/api/thesaurus", createThesaurusRouter({ confDir }));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const j = await (await fetch(`http://127.0.0.1:${server.address().port}/api/thesaurus`)).json();
    assert.ok(j.entries.some((e) => e.kurz === "TLF"));
    assert.ok(fs.existsSync(path.join(confDir, "thesaurus.json")));
  } finally { server.close(); }
});
