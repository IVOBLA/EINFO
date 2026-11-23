// Regression Übungslauf v1.4: protocol.json war mitten im Lauf leer, die Protokollnummern begannen wieder bei 1
// (die CSV enthielt weiterhin alle Einträge). Der Wächter muss so etwas erkennen – und bei normalem Betrieb schweigen.
import { test, expect } from "@playwright/test";
import { asRole, createProtocolApi, listProtocols, beobachteProtokollIntegritaet, pruefeProtokollVerlauf, sleep, uniq } from "../support/helpers.mjs";

const eintrag = (nr) => ({ id: `id-${nr}`, nr });
const stand = (nrn) => pruefeProtokollVerlauf({ ids: new Map(), maxNr: 0 }, nrn.map(eintrag)).naechster;

test.describe("Protokoll-Integrität @prio1", () => {
  test("Wächter: normaler Zuwachs ist unauffällig", () => {
    const erg = pruefeProtokollVerlauf(stand([1, 2, 3]), [1, 2, 3, 4].map(eintrag));
    expect(erg.problems).toEqual([]);
  });

  test("Wächter erkennt den Verlust aus dem echten Lauf (Liste leer, Nummern beginnen bei 1)", () => {
    const vorher = stand(Array.from({ length: 31 }, (_, i) => i + 1));
    const erg = pruefeProtokollVerlauf(vorher, [{ id: "neu", nr: 1 }]);
    expect(erg.problems.join(" | ")).toMatch(/verschwunden/);
    expect(erg.problems.join(" | ")).toMatch(/springen zurück/);
  });

  test("Wächter erkennt eine leere Liste nach vorhandenen Einträgen und doppelte Nummern", () => {
    const vorher = stand([1, 2, 3]);
    expect(pruefeProtokollVerlauf(vorher, []).problems.join(" | ")).toMatch(/3 bereits gesehene/);
    expect(pruefeProtokollVerlauf(vorher, [eintrag(1), eintrag(2), eintrag(3), { id: "x", nr: 3 }]).problems.join(" | ")).toMatch(/doppelt/);
  });

  test("Live: während Meldungen entstehen, bleibt der Bestand vollständig und die Nummern steigen", async ({ browser }) => {
    const ms = await asRole(browser, "MS");
    const w = beobachteProtokollIntegritaet(ms.api, { intervallMs: 400 });
    try {
      const vorher = (await listProtocols(ms.api)).length;
      const marker = uniq("Integ");
      for (let i = 0; i < 12; i += 1) {
        const r = await createProtocolApi(ms.api, { information: `${marker} ${i}` });
        expect(r.status, `Meldung ${i} angelegt`).toBe(200);
        await sleep(150);
      }
      await sleep(1500);
      expect((await listProtocols(ms.api)).length).toBe(vorher + 12);
    } finally {
      const probleme = await w.stop();
      await ms.close();
      expect(probleme, "Protokoll-Integrität während des Laufs").toEqual([]);
    }
  });
});
