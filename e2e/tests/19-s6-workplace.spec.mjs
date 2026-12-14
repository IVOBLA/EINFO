import {test,expect} from "@playwright/test";
import {user} from "../support/credentials.mjs";
import {BASE_URL,IGNORE_HTTPS,uniq} from "../support/helpers.mjs";
async function login(browser,key){
 const context=await browser.newContext({baseURL:BASE_URL,ignoreHTTPSErrors:IGNORE_HTTPS,viewport:{width:1920,height:1080}});
 const page=await context.newPage(),u=user(key);
 if(key==="S6"){
  // A transient error on the first authorized snapshot must not choose the wrong page.
  let attempts=0;
  await page.route("**/api/workplaces",async route=>{
   if(++attempts===1)return route.fulfill({status:503,body:"Unavailable"});
   return route.continue();
  });
 }
 await page.goto("/user-login");
 await page.locator('input[autocomplete="username"]').fill(u.username);
 await page.locator('input[autocomplete="current-password"]').fill(u.password);
 await page.getByRole("button",{name:"Login",exact:true}).click();
 await expect(page).not.toHaveURL(/user-login/);
 return {context,page};
}
test("S6: Kontaktpflege ohne taktische Bearbeitung @prio1",async({browser})=>{
 test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
 test.setTimeout(180000);
 const admin=await login(browser,"ADMIN");
 let s6;
 try{
  await admin.page.goto("/user-admin");
  await admin.page.getByRole("button",{name:"Zugang & Benutzer"}).click();
  await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  const role=admin.page.getByRole("row").filter({has:admin.page.getByRole("cell",{name:"S6",exact:true})});
  await role.getByRole("button",{name:"Auf SKKM-Standard zurücksetzen"}).click();
  const saveRoles=admin.page.waitForResponse(r=>r.url().endsWith("/api/user/roles")&&r.request().method()==="PUT");
  await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
  expect((await saveRoles).ok()).toBe(true);
  await admin.page.getByRole("button",{name:"Darstellung"}).click();
  await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  const group=admin.page.getByRole("group",{name:"S6 – Kommunikation",exact:true});
  const enabled=group.getByRole("checkbox",{name:"Arbeitsansicht aktivieren"});
  if(!await enabled.isChecked()){
   await enabled.check();
   const saved=admin.page.waitForResponse(r=>r.url().includes("/api/admin/workplaces")&&r.request().method()==="PUT");
   await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
   expect((await saved).ok()).toBe(true);
  }
  await admin.page.goto("/#/gesamt");
  const name=uniq("AP6 Abschnitt");
  await admin.page.getByTitle("Einsatz anlegen").click();
  const form=admin.page.locator("form",{hasText:"Einsatzkachel anlegen"});
  await form.getByLabel("Kachelart").selectOption("section");
  await form.getByLabel("Bezeichnung *",{exact:true}).fill(name);
  await form.getByRole("button",{name:"Anlegen",exact:true}).click();
  await expect(form).toBeHidden();
  s6=await login(browser,"S6");
  await expect(s6.page).toHaveURL(/#\/arbeitsplatz\/S6$/);
  const board=s6.page.getByRole("region",{name:"Einsatzboard",exact:true});
  await expect(board).toBeVisible();
  for(const name of ["PDF","Import","Lagekarte"])await expect(s6.page.locator("header.einsatz-header").getByRole("button",{name,exact:true})).toHaveCount(0);
  await expect(s6.page.locator("#areaFilter")).toBeVisible();
  await board.getByRole("button",{name:"Ausblenden",exact:true}).click();
  await expect(s6.page.locator("#areaFilter,#boardSearch")).toHaveCount(0);
  await s6.page.getByRole("button",{name:"Einsatzboard einblenden",exact:true}).click();
  await expect(s6.page.locator("#areaFilter")).toBeVisible();
  await expect(s6.page.getByTitle("Einsatz anlegen")).toHaveCount(0);
  const overview=s6.page.getByRole("region",{name:"Kontaktübersicht",exact:true});
  await expect(overview).toBeVisible();
  await expect(overview.getByRole("button",{name:/^Handlungsbedarf/})).toHaveAttribute("aria-pressed","true");
  await overview.getByRole("button",{name:"Maximieren",exact:true}).click();
  await expect(s6.page.locator("#areaFilter,#boardSearch")).toHaveCount(0);
  await overview.getByRole("button",{name:"Wiederherstellen",exact:true}).click();
  await expect(s6.page.locator("#boardSearch")).toBeVisible();
  await overview.getByRole("button",{name:/^Kein Kontakt/}).click();
  const row=overview.getByRole("row").filter({hasText:name});
  await expect(row.getByText("Kein Kontakt",{exact:true})).toBeVisible();
  const card=board.locator("li").filter({has:s6.page.getByText(name,{exact:true})});
  await expect(card.getByTitle("Bearbeiten",{exact:true})).toHaveCount(0);
  await row.getByRole("button",{name:new RegExp(name)}).click();
  const info=s6.page.getByRole("dialog",{name:"Einsatz-Info"});
  await expect(info).toBeVisible();
  for(const action of ["Ins ETB übernehmen","Mail senden","Bild anfordern","Drucken","Bearbeiten","In Lagekarte zeigen"])
   await expect(info.getByRole("button",{name:action,exact:true})).toHaveCount(0);
  await info.getByRole("button",{name:"Kontakt erfassen",exact:true}).click();
  await expect(s6.page.getByLabel("Titel",{exact:true})).toBeDisabled();
  await s6.page.getByTestId("edit-responsible-field").getByLabel("Name",{exact:true}).fill("Funkstelle AP6");
  const saved=s6.page.waitForResponse(r=>r.url().endsWith("/responsible")&&r.request().method()==="PATCH");
  await s6.page.getByRole("button",{name:"Speichern",exact:true}).click();
  expect((await saved).ok()).toBe(true);
  await expect(s6.page.getByTestId("info-responsible")).toContainText("Funkstelle AP6");
  await s6.page.getByRole("button",{name:"Schließen",exact:true}).click();
  await expect(row).toHaveCount(0);
  await overview.getByRole("button",{name:/^Kontaktmöglichkeit fehlt/}).click();
  await expect(row).toContainText("Funkstelle AP6");
 }finally{await admin.context.close();await s6?.context.close();}
});
