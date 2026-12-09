import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { user } from "../support/credentials.mjs";
import { BASE_URL, expectInOverview, listProtocols } from "../support/helpers.mjs";

const SIZE = { width: 1920, height: 1080 };
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));
function timestamp(ms) {
  const n = Math.max(0, Math.round(ms));
  return [Math.floor(n / 3600000), Math.floor(n / 60000) % 60, Math.floor(n / 1000) % 60]
    .map(x => String(x).padStart(2, "0")).join(":") + "." + String(n % 1000).padStart(3, "0");
}

async function record(browser, testInfo, id, action) {
  const dir = testInfo.outputPath(id);
  await fs.mkdir(dir, { recursive: true });
  const context = await browser.newContext({
    baseURL: BASE_URL, viewport: SIZE, locale: "de-AT", timezoneId: "Europe/Vienna",
    recordVideo: { dir, size: SIZE },
  });
  const origin = new URL(BASE_URL).origin;
  await context.route(url => url.origin !== origin, route => route.abort());
  await context.addInitScript(() => {
    // A non-interactive cursor marker for the recorded browser page only.
    window.addEventListener("pointermove", e => {
      let marker = document.getElementById("video-help-pointer");
      if (!marker) {
        marker = document.createElement("div");
        marker.id = "video-help-pointer";
        Object.assign(marker.style, {
          position: "fixed", zIndex: "2147483647", pointerEvents: "none", width: "28px",
          height: "28px", border: "3px solid #d73535", borderRadius: "50%",
          background: "#ffffff66", transform: "translate(-50%, -50%)",
        });
        document.documentElement.append(marker);
      }
      marker.style.left = e.clientX + "px";
      marker.style.top = e.clientY + "px";
    }, true);
  });
  const page = await context.newPage();
  const video = page.video();
  const started = performance.now();
  const cues = [];
  let success = false;
  const step = async (text, fn, hold = 3500) => {
    const start = performance.now() - started;
    await fn();
    await wait(hold);
    cues.push({ start, end: performance.now() - started, text });
  };
  try {
    await action(page, context.request, step);
    success = true;
  } finally {
    await context.request.post("/api/user/logout").catch(() => {});
    await context.close();
    if (success) {
      await video.saveAs(path.join(dir, id + ".webm"));
      await video.delete();
      await fs.writeFile(path.join(dir, id + ".vtt"), "WEBVTT\n\n" + cues.map(c =>
        timestamp(c.start) + " --> " + timestamp(c.end) + "\n" + c.text + "\n").join("\n"));
    } else {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}

async function click(locator) {
  await locator.hover();
  await wait(350);
  await locator.click();
}
async function fill(locator, value) {
  await click(locator);
  await locator.fill(value);
}

test("01 – Anmeldung und Navigation (Pilot)", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "01-anmeldung", async (page, api, step) => {
    const account = user("S4");
    await step("Übung: Anmeldung als Sachgebiet S4. Nur fiktive Testdaten.", async () => {
      await page.goto("/user-login");
      await expect(page.getByRole("heading", { name: "Anmeldung" })).toBeVisible();
    });
    await step("Benutzername und persönliches Passwort eingeben. Das Passwort bleibt verdeckt.", async () => {
      await fill(page.locator('input[autocomplete="username"]'), account.username);
      await fill(page.locator('input[autocomplete="current-password"]'), account.password);
    });
    await step("Login öffnet das Aufgabenboard der eigenen Stabsstelle.", async () => {
      await click(page.getByRole("button", { name: "Login", exact: true }));
      await expect(page.getByRole("heading", { name: "Aufgaben" })).toBeVisible();
      await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue("S4");
    });
    await step("Rechts unten führt M zur Meldestelle. Sichtbare Funktionen hängen von den Rollenrechten ab.", async () => {
      await click(page.getByRole("button", { name: "Zur Meldestelle" }));
      await expect(page).toHaveURL(/#\/protokoll/);
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeVisible();
    });
    await step("Die Schaltfläche i öffnet die PDF-Bedienungsanleitung.", async () => {
      await page.getByRole("link", { name: "Hilfe – Meldestelle/Protokoll" }).hover();
    });
  });
});

test("05 – Neue eingehende Meldung (Pilot)", async ({ browser }, testInfo) => {
  await record(browser, testInfo, "05-meldestelle", async (page, api, step) => {
    const account = user("MS");
    const login = await api.post("/api/user/login", { data: { username: account.username, password: account.password } });
    expect(login.ok()).toBe(true);
    await step("Übung: Die Meldestelle erfasst eine eingehende Information.", async () => {
      await page.goto("/#/protokoll");
      await expect(page.getByRole("button", { name: "+ Eintrag anlegen" })).toBeEnabled();
    });
    await step("Mit + Eintrag anlegen öffnen Sie das Meldeformular. Die Protokollnummer vergibt ESAS beim Speichern.", async () => {
      await click(page.getByRole("button", { name: "+ Eintrag anlegen" }));
      await expect(page.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
    });
    await step("Info, Von, Kanal und Richtung Eingang erfassen; Datum und Zeit prüfen.", async () => {
      await page.locator('input[name="infoTyp"][value="Information"]').check();
      await fill(page.locator('input[name="anvonName"]'), "FF Musterort");
      await fill(page.locator('input[name="kanalNr"]'), "Funk");
      await page.locator('input[name="richtung"][value="ein"]').check();
    });
    const text = "ÜBUNG: Wasser steigt am fiktiven Übungsobjekt. Sandsäcke werden benötigt.";
    await step("Unter Information/Auftrag die Meldung kurz, eindeutig und vollständig eintragen.", async () => {
      const area = page.locator('textarea[name="information"]');
      await fill(await area.count() ? area : page.locator('[contenteditable="true"]').first(), text);
    });
    await step("Unter ergeht an die zuständigen Sachgebiete S2 und S4 auswählen.", async () => {
      await page.locator('input[name="ergehtAn"][value="S2"]').check();
      await page.locator('input[name="ergehtAn"][value="S4"]').check();
    });
    await step("Meldung speichern. In der Meldungsübersicht wird der Eintrag mit seiner Nummer angezeigt.", async () => {
      const post = page.waitForResponse(r => r.url().endsWith("/api/protocol") && r.request().method() === "POST");
      await click(page.getByRole("button", { name: "Speichern", exact: true }));
      expect((await post).ok()).toBe(true);
      await page.goto("/#/protokoll");
      await expectInOverview(page, text);
      const entry = (await listProtocols(api)).find(e => e.information === text);
      expect(entry).toBeTruthy();
      expect(entry.ergehtAn).toEqual(expect.arrayContaining(["S2", "S4"]));
    });
  });
});
