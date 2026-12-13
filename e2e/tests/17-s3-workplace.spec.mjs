import {test,expect} from "@playwright/test";
import {user} from "../support/credentials.mjs";
import {BASE_URL,IGNORE_HTTPS,uniq,listAufgaben,createProtocolUI} from "../support/helpers.mjs";

// All mutations, including login, config, cards and task/unit DnD, go through
// the existing GUI. API requests below only observe persistence.
async function login(browser,key,viewport={width:1920,height:1080}){
  const context=await browser.newContext({baseURL:BASE_URL,ignoreHTTPSErrors:IGNORE_HTTPS,viewport,locale:"de-AT",timezoneId:"Europe/Vienna"});
  await context.route(url=>url.origin!==new URL(BASE_URL).origin,route=>route.abort());
  const page=await context.newPage(),u=user(key);
  await page.goto("/user-login");
  await page.locator('input[autocomplete="username"]').fill(u.username);
  await page.locator('input[autocomplete="current-password"]').fill(u.password);
  await page.getByRole("button",{name:"Login",exact:true}).click();
  await expect(page).not.toHaveURL(/user-login/);
  return {context,page,api:context.request};
}
test("S3: Arbeitsplatz aktivieren, öffnen, Gesamtansicht und direkter Zugriff @prio1",async({browser},testInfo)=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
  const admin=await login(browser,"ADMIN"),s3=await login(browser,"S3"),viewer=await login(browser,"VIEWER");
  try{
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
    const group=admin.page.getByRole("group",{name:"S3 – Einsatz"});
    const enabled=group.getByRole("checkbox",{name:"Arbeitsansicht aktivieren"});
    await expect(enabled).toBeEnabled();
    if(!await enabled.isChecked()){
      await enabled.check();
      const saved=admin.page.waitForResponse(r=>r.url().includes("/api/admin/workplaces")&&r.request().method()==="PUT");
      await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
      expect((await saved).ok()).toBeTruthy();
    }
    await s3.page.goto("/");
    await expect(s3.page).toHaveURL(/#\/arbeitsplatz\/S3$/);
    await expect(s3.page.getByRole("region",{name:"Einsatzboard",exact:true})).toBeVisible();
    await expect(s3.page.getByRole("region",{name:"S3-Aufgaben"})).toBeVisible();
    await s3.page.getByRole("button",{name:"Zur Einsatzübersicht"}).click();
    await expect(s3.page).toHaveURL(/#\/gesamt$/);
    await s3.page.getByRole("link",{name:"Zum Arbeitsplatz S3 – Einsatz"}).click();
    await expect(s3.page).toHaveURL(/#\/arbeitsplatz\/S3$/);
    await viewer.page.goto("/#/arbeitsplatz/S3");
    await expect(viewer.page).toHaveURL(/#\/gesamt$/);
    await testInfo.attach("S3-1920x1080",{body:await s3.page.screenshot(),contentType:"image/png"});
  }finally{await Promise.all([admin.context.close(),s3.context.close(),viewer.context.close()]);}
});
