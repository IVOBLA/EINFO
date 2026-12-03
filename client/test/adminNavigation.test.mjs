import test from "node:test";
import assert from "node:assert/strict";
import { getAdminNavButtons, getNavButtons } from "../src/utils/navTargets.js";
import { requestBlankFormPdf } from "../src/utils/blankFormPrint.js";

test("Adminpanel has the four requested navigation buttons in order", () => {
  assert.deepEqual(getAdminNavButtons().map(b => b.key), ["aufgaben", "kontakte", "postfach", "dateien"]);
  assert.deepEqual(getNavButtons("aufgaben").map(b => b.key), ["einsatz", "meldestelle", "kontakte", "postfach", "dateien"]);
  assert.equal(getNavButtons("aufgaben", true).at(-1).key, "admin");
});

test("blank printing calls only the blank print endpoint with no protocol data", async () => {
  const url = "/api/protocol/blank/print/file/protokoll_blank_123.pdf";
  const result = await requestBlankFormPdf(async (path, options) => {
    assert.equal(path, "/api/protocol/blank/print");
    assert.equal(options.method, "POST");
    assert.equal(options.credentials, "include");
    assert.deepEqual(JSON.parse(options.body), {});
    return { ok: true, json: async () => ({ ok: true, fileUrl: url }) };
  });
  assert.equal(result, url);
});

test("blank printing rejects failures and unexpected URLs", async () => {
  await assert.rejects(requestBlankFormPdf(async () => ({
    ok: false, json: async () => ({ error: "FORBIDDEN" }),
  })), /FORBIDDEN/);
  await assert.rejects(requestBlankFormPdf(async () => ({
    ok: true, json: async () => ({ ok: true, fileUrl: "https://example.org/file.pdf" }),
  })), /PDF-Erzeugung/);
});
