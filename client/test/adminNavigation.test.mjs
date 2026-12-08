import test from "node:test";
import assert from "node:assert/strict";
import { getAdminNavButtons, getNavButtons } from "../src/utils/navTargets.js";
import { requestBlankFormPdf } from "../src/utils/blankFormPrint.js";

test("Adminpanel has the four requested navigation buttons in order", () => {
  assert.deepEqual(getAdminNavButtons().map(b => b.key), ["aufgaben", "kontakte", "postfach", "dateien"]);
  assert.deepEqual(getNavButtons("aufgaben").map(b => b.key), ["einsatz", "meldestelle", "kontakte", "postfach", "dateien", "protokolle"]);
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
  // Dateiname, wie ihn der Server tatsächlich erzeugt (Zeitstempel + UUID) – war abgelehnt: „PDF-Erzeugung fehlgeschlagen“
  const real = "/api/protocol/blank/print/file/protokoll_blank_1796725065963_0f8a1c2e-3b4d-4e5f-8a9b-0c1d2e3f4a5b.pdf";
  assert.equal(await requestBlankFormPdf(async () => ({ ok: true, json: async () => ({ ok: true, fileUrl: real }) })), real);
});

test("blank printing rejects failures and unexpected URLs", async () => {
  await assert.rejects(requestBlankFormPdf(async () => ({
    ok: false, json: async () => ({ error: "FORBIDDEN" }),
  })), /FORBIDDEN/);
  await assert.rejects(requestBlankFormPdf(async () => ({
    ok: true, json: async () => ({ ok: true, fileUrl: "https://example.org/file.pdf" }),
  })), /PDF-Erzeugung/);
});

test("task editability follows the selected assigned role, not the union of roles", async () => {
  const { initRolePolicy, canEditApp, canEditAppForRole } = await import("../src/auth/roleUtils.js");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ roles: [
      { id: "Admin", apps: { aufgabenboard: "view" } },
      { id: "S1", apps: { aufgabenboard: "edit" } },
      { id: "S2", apps: { aufgabenboard: "none" } },
      { id: "S3", apps: { aufgabenboard: "edit" } },
      { id: "S4", apps: { aufgabenboard: "edit" } },
    ] }),
  });
  const user = { role: "Admin", roles: ["Admin", "S1", "S2", "S3"] };
  try {
    assert.equal(canEditAppForRole("aufgabenboard", "S1", user), false, "before policy load");
    await initRolePolicy();
    assert.equal(canEditApp("aufgabenboard", user), true, "shared app permissions still use union");
    for (const [role, expected] of [
      ["Admin", false], ["S1", true], ["S2", false], ["S3", true],
      ["admin", false], ["S4", false], ["", false], ["S1", true],
    ]) {
      assert.equal(canEditAppForRole("aufgabenboard", role, user), expected, role);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
