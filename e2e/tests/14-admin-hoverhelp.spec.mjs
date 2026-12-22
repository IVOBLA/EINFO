// AP8: Hoverhelp und Panel-Hilfe im Adminpanel – Maus, Tastatur, Touch und schmale Bildschirme.
import {test,expect} from "@playwright/test";
import {asRole} from "../support/helpers.mjs";

async function openArea(page){
  await page.goto("/user-admin");
  await page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
  await page.getByRole("button",{name:"Alle aufklappen"}).click();
}

test("Hoverhelp erklärt Controls per Maus und F1, Panel-Hilfe zeigt alle Pflichtabschnitte",async({browser})=>{
  test.skip(process.env.E2E_NO_SERVER==="1","Benötigt laufenden Server");
  const admin=await asRole(browser,"ADMIN");
  try{
    const page=admin.page;
    await openArea(page);
    const field=page.getByRole("spinbutton",{name:"Standard-Aufgabenfrist (Minuten)"});
    const tip=page.getByRole("tooltip");
    // Nachladende Bereiche können das Feld unter dem Mauszeiger verschieben und
    // die Hilfe schließen. Dann wie ein Anwender erneut darüberfahren.
    await expect(async()=>{
      await page.mouse.move(2,2);
      await field.hover();
      await expect(tip).toContainText("Standard-Aufgabenfrist",{timeout:2000});
    }).toPass({timeout:20000});
    await expect(tip).toContainText("0–10080 Minuten");
    // Tooltip blockiert nichts: das Feld bleibt bedienbar
    await field.fill("31");
    await page.mouse.move(2,2);
    await expect(tip).toHaveCount(0);
    // Tastatur: F1 schaltet die Hilfe des fokussierten Controls um, Esc schließt
    await field.focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("F1");
    await expect(page.getByRole("tooltip")).toContainText("Standard-Aufgabenfrist");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // Panel-Hilfe
    await page.getByRole("button",{name:"Ausführliche Hilfe: Einsatzparameter"}).click();
    const dialog=page.getByRole("dialog",{name:"Hilfe: Einsatzparameter"});
    for(const heading of ["Zweck","Funktionsweise","Voraussetzungen","Einrichtung","Auswirkungen","Betriebsabhängigkeiten","Empfehlungen","Fehlerbehebung","Sicherheit","Bedienelemente in diesem Abschnitt"])
      await expect(dialog.getByRole("heading",{name:new RegExp("^"+heading)})).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    // Ungespeicherte Testeingabe verwerfen
    await page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:/Abbrechen/}).click();
  }finally{
    await admin.close();
  }
});

test("Touch: langes Drücken zeigt die Hilfe, ohne die Funktion auszulösen; Hilfe bleibt im Bild",async({browser})=>{
  test.skip(process.env.E2E_NO_SERVER==="1","Benötigt laufenden Server");
  const admin=await asRole(browser,"ADMIN",{viewport:{width:390,height:844}});
  try{
    const page=admin.page;
    await openArea(page);
    const collapse=page.getByRole("button",{name:"Alle einklappen"});
    const section=page.locator("main section > div > button[aria-controls]",{hasText:"Einsatzparameter"}).first();
    await expect(section).toHaveAttribute("aria-expanded","true");
    await collapse.dispatchEvent("pointerdown",{pointerType:"touch",isPrimary:true,bubbles:true});
    await page.waitForTimeout(800);
    await collapse.dispatchEvent("pointerup",{pointerType:"touch",isPrimary:true,bubbles:true});
    await collapse.dispatchEvent("click",{bubbles:true});
    const tip=page.getByRole("tooltip");
    await expect(tip).toContainText("Alle einklappen");
    await expect(section).toHaveAttribute("aria-expanded","true"); // Funktion wurde NICHT ausgelöst
    const box=await tip.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y+box.height).toBeLessThanOrEqual(844);
  }finally{
    await admin.close();
  }
});
