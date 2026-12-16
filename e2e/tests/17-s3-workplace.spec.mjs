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
async function drag(page,source,target){
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  // Kompakte Aufgabenkachel: erst darüberfahren (Vorschau klappt auf), dann Position erneut lesen.
  await source.hover();
  await source.click({trial:true});
  const a=await source.boundingBox(),b=await target.boundingBox();
  expect(a).toBeTruthy();expect(b).toBeTruthy();
  await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
  await page.mouse.down();
  await page.mouse.move(a.x+a.width/2+12,a.y+a.height/2,{steps:4});
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:20});
  for(let i=0;i<2;i++){
    const current=await target.boundingBox();expect(current).toBeTruthy();
    await page.mouse.move(current.x+current.width/2,current.y+current.height/2,{steps:4});
  }
  await page.mouse.up();
}
async function configureBoardRight(admin,level){
  await admin.page.goto("/user-admin");
  await admin.page.getByRole("button",{name:"Zugang & Benutzer"}).click();
  await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  const row=admin.page.getByRole("row").filter({has:admin.page.getByRole("cell",{name:"S3",exact:true})});
  const board=row.locator("select").first();
  if(await board.inputValue()!==level){
    if(level==="edit")await row.getByRole("button",{name:"Auf SKKM-Standard zurücksetzen"}).click();
    else await board.selectOption(level);
    const saved=admin.page.waitForResponse(r=>r.url().endsWith("/api/user/roles")&&r.request().method()==="PUT");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    expect((await saved).ok()).toBeTruthy();
  }
}
test("S3: Arbeitsplatz aktivieren, öffnen, Gesamtansicht und direkter Zugriff @prio1",async({browser},testInfo)=>{
  test.setTimeout(180_000);
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
  const admin=await login(browser,"ADMIN"),s3=await login(browser,"S3"),viewer=await login(browser,"VIEWER");
  try{
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Darstellung"}).click();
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
    await expect(s3.page.getByRole("navigation",{name:"Arbeitsansicht"})).toHaveCount(0);
    await expect(s3.page).toHaveURL(/#\/arbeitsplatz\/S3$/);
    await expect(s3.page.getByRole("region",{name:"Einsatzboard",exact:true})).toBeVisible();
    await expect(s3.page.getByRole("region",{name:"Einsatzboard",exact:true}).getByRole("region",{name:"Kräfteübersicht",exact:true})).toHaveCount(0);
    // Fixture is explicitly read-only. The workspace must not extend it.
    await expect(s3.page.getByTitle("Einsatz anlegen")).toHaveCount(0);
    await configureBoardRight(admin,"edit");
    await s3.page.reload();
    await expect(s3.page.getByTitle("Einsatz anlegen")).toBeVisible();
    const board=s3.page.getByRole("region",{name:"Einsatzboard",exact:true});
    const area=uniq("AP3 Abschnitt"),brigade=uniq("FF AP3"),unit=uniq("TLF AP3"),task=uniq("AP3 Aufgabe");
    await s3.page.getByTitle("Einsatz anlegen").click();
    const cardForm=s3.page.locator("form",{hasText:"Einsatzkachel anlegen"});
    await cardForm.getByLabel("Kachelart").selectOption("section");
    await cardForm.getByLabel("Bezeichnung").fill(area);
    await cardForm.getByRole("button",{name:"Anlegen",exact:true}).click();
    await expect(cardForm).toBeHidden();
    await board.getByRole("button",{name:"+ Einheit",exact:true}).click();
    const form=s3.page.locator("form",{hasText:"Einheit anlegen"});
    await form.getByLabel("Ort",{exact:true}).fill(brigade);
    await form.getByLabel("Name",{exact:true}).fill(unit);
    await form.getByLabel("Mannschaft",{exact:true}).fill("4");
    await form.getByRole("button",{name:"Anlegen",exact:true}).click();
    await expect(form).toBeHidden();
    const card=board.locator("li").filter({has:s3.page.getByText(area,{exact:true})});
    await drag(s3.page,board.getByRole("button",{name:"Gesamte Feuerwehr "+brigade+" zuordnen"}),card.getByText(area,{exact:true}));
    await expect.poll(async()=>{
      const snapshot=await (await s3.api.get("/api/board")).json();
      return Object.values(snapshot.columns).flatMap(c=>c.items).find(c=>c.content===area)?.assignedVehicles.length;
    }).toBe(1);
    const tasks=s3.page.getByRole("region",{name:"S3-Aufgaben"});
    await tasks.getByRole("button",{name:"+ Neu",exact:true}).click();
    const taskForm=s3.page.locator("form").filter({has:s3.page.getByRole("button",{name:"Anlegen",exact:true})});
    await taskForm.locator("label",{hasText:"Titel"}).locator("input").fill(task);
    await taskForm.getByRole("button",{name:"Anlegen",exact:true}).click();
    const taskCard=tasks.locator(".sortable-card").filter({hasText:task});
    await drag(s3.page,taskCard.locator("h3"),tasks.locator('section[id="In Bearbeitung"]'));
    await expect.poll(async()=> (await listAufgaben(s3.api,"S3")).find(t=>t.title===task)?.status).toBe("In Bearbeitung");
    await s3.page.getByRole("button",{name:"ETB öffnen",exact:true}).click();
    await expect(s3.page.getByRole("dialog",{name:"Einsatztagebuch – Einträge"})).toBeVisible();
    await s3.page.keyboard.press("Escape");
    // UI fixture: the same decision contract as the full ETB dialog.
    const proposals=["accept","reject"].map(key=>({source_key:key,payload:{
      eventTime:"2026-12-03T08:00:00Z",rule:"incident.created",direction:"intern",sender:"S2",information:"S3 Vorschlag "+key
    }}));
    const decisions=[];
    let canEdit=true;
    const scope={id:"s3-etb-fixture",generation:1};
    await s3.page.route("**/api/protokolle/etb/proposals",route=>route.fulfill({json:{scenarioId:"s3-etb-fixture",scope,proposals,automationStatus:canEdit?"active":"inactive"}}));
    await s3.page.route("**/api/protokolle/etb/entries",route=>route.fulfill({json:{context:{scenarioId:"s3-etb-fixture"},scope,entries:[{id:"old",information:"Alter ETB-Eintrag"}],canEdit}}));
    await s3.page.route("**/api/protokolle/etb/proposals/decision",async route=>{
      const payload=route.request().postDataJSON();
      expect(canEdit).toBe(true);
      expect(JSON.parse(route.request().headers()["x-einfo-operational-scope"])).toEqual(scope);
      decisions.push(payload);
      const index=proposals.findIndex(p=>p.source_key===payload.sourceKey);
      expect(index).toBeGreaterThanOrEqual(0);
      proposals.splice(index,1);
      await route.fulfill({json:{ok:true}});
    });
    await s3.page.reload();
    const etb=s3.page.getByRole("region",{name:"Einsatztagebuch",exact:true});
    const inbox=etb.getByRole("region",{name:/Offene Übernahmevorschläge/});
    await expect(etb.getByRole("button",{name:"ETB öffnen",exact:true})).toBeVisible();
    await expect(etb.getByRole("button",{name:"Eintrag anlegen",exact:true})).toBeVisible();
    await expect(inbox.getByRole("table")).toBeVisible();
    await expect(etb.getByText("Alter ETB-Eintrag",{exact:true})).toHaveCount(0);
    await inbox.getByText("S3 Vorschlag accept",{exact:true}).click();
    await expect(inbox.getByRole("textbox",{name:"Vorschlag Information"})).toBeVisible();
    await inbox.getByRole("textbox",{name:"Vorschlag Information"}).fill("S3 geprüft");
    await inbox.getByRole("row").filter({hasText:"S3 geprüft"}).getByRole("button",{name:"Übernehmen",exact:true}).click();
    await expect(inbox.getByRole("button",{name:"Offene Übernahmevorschläge (1)"})).toBeVisible();
    await inbox.getByRole("button",{name:"Verwerfen",exact:true}).click();
    await expect(inbox.getByText("Keine offenen Vorschläge.")).toBeVisible();
    expect(decisions.map(({decision,information})=>({decision,information}))).toEqual([{decision:"accept",information:"S3 geprüft"},{decision:"reject",information:"S3 Vorschlag reject"}]);
    canEdit=false;
    proposals.push({source_key:"readonly",payload:{eventTime:"2026-12-03T08:00:00Z",rule:"incident.created",direction:"intern",sender:"S2",information:"Nur lesen"}});
    await inbox.getByRole("button",{name:"Aktualisieren",exact:true}).click();
    await expect(inbox.getByText("Nur lesen",{exact:true})).toBeVisible();
    await expect(inbox.getByRole("button",{name:"Übernehmen",exact:true})).toHaveCount(0);
    await expect(inbox.getByRole("button",{name:"Verwerfen",exact:true})).toHaveCount(0);
    await expect(etb.getByRole("button",{name:"Eintrag anlegen",exact:true})).toHaveCount(0);
    await inbox.getByText("Nur lesen",{exact:true}).click();
    await expect(inbox.getByText("Quelle / Ereignis",{exact:true})).toBeVisible();
    await s3.page.unroute("**/api/protokolle/etb/proposals");
    await s3.page.unroute("**/api/protokolle/etb/entries");
    await s3.page.unroute("**/api/protokolle/etb/proposals/decision");
    await configureBoardRight(admin,"view");
    await s3.page.reload();
    await expect(s3.page.getByTitle("Einsatz anlegen")).toHaveCount(0);
    await expect(s3.page.getByRole("region",{name:"S3-Aufgaben"})).toBeVisible();
    await s3.page.getByRole("button",{name:"Zur Einsatzübersicht"}).click();
    await expect(s3.page).toHaveURL(/#\/gesamt$/);
    await s3.page.reload();
    await expect(s3.page).toHaveURL(/#\/gesamt$/);
    await s3.page.getByRole("link",{name:"Zum Arbeitsplatz S3 – Einsatz"}).click();
    await expect(s3.page).toHaveURL(/#\/arbeitsplatz\/S3$/);
    await viewer.page.goto("/#/arbeitsplatz/S3");
    await expect(viewer.page).toHaveURL(/#\/gesamt$/);
    await testInfo.attach("S3-1920x1080",{body:await s3.page.screenshot(),contentType:"image/png"});
  }finally{await Promise.all([admin.context.close(),s3.context.close(),viewer.context.close()]);}
});
