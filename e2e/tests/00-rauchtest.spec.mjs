import { test, expect } from "@playwright/test";
import { asRole, createProtocolUI, expectInOverview, listProtocols, assertProtocolShape } from "../support/helpers.mjs";

test("Rauchtest: Login, Protokoll per UI anlegen, in Übersicht sichtbar @prio1", async ({ browser }) => {
  const s = await asRole(browser, "S2");
  const res = await createProtocolUI(s.page, { infoTyp: "Lagemeldung", richtung: "ein" });
  expect(res.ok, JSON.stringify(res)).toBe(true);
  await expectInOverview(s.page, res.information);
  const all = await listProtocols(s.api);
  const e = all.find((x) => x.information === res.information);
  expect(assertProtocolShape(e, { richtung: "ein" })).toEqual([]);
  expect(s.problems).toEqual([]);
  await s.close();
});
