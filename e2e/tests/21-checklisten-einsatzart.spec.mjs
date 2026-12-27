import {test,expect} from "@playwright/test";
import {user} from "../support/credentials.mjs";
import {BASE_URL,IGNORE_HTTPS,listAufgaben,uniq} from "../support/helpers.mjs";

const pathname=response=>new URL(response.url()).pathname;
const responseFor=(page,path,method)=>page.waitForResponse(r=>pathname(r)===path&&r.request().method()===method,{timeout:90_000});
const items=async(session,role)=>(await listAufgaben(session.context.request,role)).filter(i=>i.meta?.checklist);
const card=(page,title,status)=>page.locator(`section.droppable-column[id="${status}"] .sortable-card`).filter({hasText:title});
const save=page=>page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true});

async function login(browser,key,{sound=false}={}){
  const context=await browser.newContext({baseURL:BASE_URL,ignoreHTTPSErrors:IGNORE_HTTPS,viewport:{width:1920,height:1080},locale:"de-AT",timezoneId:"Europe/Vienna"});
  const origin=new URL(BASE_URL).origin;
  await context.route(url=>url.origin!==origin,route=>route.abort());
  if(sound)await context.addInitScript(()=>{
    // Spy on the existing gong playback, never emit an actual warning tone.
    localStorage.setItem("soundEnabled","1");
    window.__checklistGongs=0;
    HTMLMediaElement.prototype.play=function(){
      if(this.src.includes("/sounds/bahnhof.mp3"))window.__checklistGongs++;
      return Promise.resolve();
    };
  });
  const page=await context.newPage(),u=user(key);
  await page.goto("/user-login");
  await page.locator('input[autocomplete="username"]').fill(u.username);
  await page.locator('input[autocomplete="current-password"]').fill(u.password);
  await page.getByRole("button",{name:"Login",exact:true}).click();
  await expect(page).not.toHaveURL(/user-login/);
  // Automatischen Wechsel von #/start zur Zielseite abwarten, sonst kollidiert er mit page.goto().
  await expect(page).not.toHaveURL(/#\/start$/);
  page.on("dialog",d=>{
    if(d.type()==="confirm"&&/Sind sie sicher|Einsatz wirklich beenden/i.test(d.message()))return d.accept();
    return d.dismiss();
  });
  return {context,page};
}

async function openAdmin(page){
  await page.goto("/user-admin");
  await page.getByRole("button",{name:"Einsatzdaten & Import",exact:true}).click();
  await page.getByRole("button",{name:"Alle aufklappen",exact:true}).click();
}
async function openBoard(session,role){
  const {page}=session;
  const loaded=responseFor(page,"/api/aufgaben","GET");
  await page.goto("/aufgaben");
  expect((await loaded).ok()).toBe(true);
  await expect(page.getByLabel("Rolle auswaehlen")).toHaveValue(role);
  await expect(page.getByRole("button",{name:"+ Neu",exact:true})).toBeEnabled();
  await expect(page.getByRole("button",{name:"Aktualisieren",exact:true})).toBeEnabled();
  return page.evaluate(()=>window.__checklistGongs);
}
async function advance(page,title,from,to){
  const source=card(page,title,from);
  await expect(source).toHaveCount(1);
  const target=card(page,title,to),previous=await target.count();
  await source.hover();
  const response=page.waitForResponse(r=>/^\/api\/aufgaben\/[^/]+\/status$/.test(pathname(r))&&r.request().method()==="POST",{timeout:45_000});
  await source.getByTitle("Status weiter",{exact:true}).click();
  expect((await response).ok()).toBe(true);
  await expect(target).toHaveCount(previous+1);
  await expect(page.getByRole("button",{name:"Aktualisieren",exact:true})).toBeEnabled();
}

test("Katastrophenkategorie und rollenbezogene Checklisten: Pflege, Gong, Ausgabe, Serie und Stopp @prio1",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_CORE_SQL!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte SQL-Testdatenbanken");
  test.setTimeout(240_000);
  const sessions=[];
  const log=async(key,options)=>{const s=await login(browser,key,options);sessions.push(s);return s;};
  const once=uniq("CI Versorgung"),series=uniq("CI Pegel"),generic=uniq("CI Stabsbeginn Kontakt");
  const admin=await log("ADMIN");
  try{
    await openAdmin(admin.page);
    const catalogUrl="/api/admin/catalogs/disasterCategories";
    const boardCatalog=await (await admin.context.request.get("/api/admin/catalogs/incidentTypes")).json();
    const original=await (await admin.context.request.get(catalogUrl)).json();
    if(!original.items.includes("Hochwasser")){
      await admin.page.getByRole("button",{name:"Eintrag hinzufügen – Katastrophenkategorien",exact:true}).click();
      await admin.page.getByRole("textbox",{name:"Katastrophenkategorien "+(original.items.length+1),exact:true}).fill("Hochwasser");
      const saved=responseFor(admin.page,catalogUrl,"PUT");
      await save(admin.page).click();
      expect((await saved).ok()).toBe(true);
      await expect.poll(async()=> (await (await admin.context.request.get(catalogUrl)).json()).items.includes("Hochwasser")).toBe(true);
      await openAdmin(admin.page); // checklist panel must use the newly saved catalog
    }
    expect((await (await admin.context.request.get("/api/admin/catalogs/incidentTypes")).json()).items).toEqual(boardCatalog.items);
    expect(original.items).not.toContain("Türöffnung");
    const role=admin.page.locator('[data-help="checklists.role"]');
    const type=admin.page.locator('[data-help="checklists.incidentType"]');
    const s4url="/api/admin/checklists/S4",s6url="/api/admin/checklists/S6";
    const s4loaded=responseFor(admin.page,s4url,"GET");
    await role.selectOption("S4");
    expect((await s4loaded).ok()).toBe(true);
    await expect(type.locator('option[value="Hochwasser"]')).toHaveCount(1);
    const before=await (await admin.context.request.get(s4url)).json();
    const csv=[
      "Katastrophenkategorie;Titel;Beschreibung;Typ;Frist_Minuten;Wiederholung_Minuten;Reihenfolge;Aktiv",
      `Hochwasser;${once};Fiktiver Versorgungsbedarf;Auftrag;25;;0;ja`,
      `Hochwasser;${series};"Fiktive Lage; Pegel prüfen";Kontrolle;60;30;1;ja`
    ].join("\r\n");
    await admin.page.locator('[data-help="checklists.importFile"]').setInputFiles({name:"checkliste.csv",mimeType:"text/csv",buffer:Buffer.from("\ufeff"+csv)});
    const preview=responseFor(admin.page,s4url+"/preview","POST");
    await admin.page.locator('[data-help="checklists.preview"]').click();
    expect((await preview).ok()).toBe(true);
    await expect(admin.page.getByText("Probelauf: 2 Zeilen, 0 Fehler.",{exact:true})).toBeVisible();
    expect(await (await admin.context.request.get(s4url)).json()).toEqual(before);
    const imported=responseFor(admin.page,s4url+"/import","POST");
    await admin.page.locator('[data-help="checklists.import"]').click();
    expect((await imported).ok()).toBe(true);
    await expect(admin.page.getByText("Checkliste importiert.",{exact:true})).toBeVisible();
    await type.selectOption("Hochwasser");
    await expect(admin.page.locator('[data-help="checklists.title"]')).toHaveCount(2);
    const checklistTable=admin.page.getByRole("table",{name:"Checklisteneinträge"});
    await expect(checklistTable.getByRole("columnheader")).toHaveCount(9);
    const checklistRows=checklistTable.locator("tbody tr");
    await expect(checklistRows).toHaveCount(2);
    for(const row of await checklistRows.all()){
      await expect(row.getByRole("cell")).toHaveCount(9);
      await expect(row.locator("input,select,textarea,button")).toHaveCount(9);
      const box=await row.boundingBox();
      expect(box.height).toBeLessThanOrEqual(48);
    }
    await expect(checklistRows.first().getByRole("textbox",{name:"Titel",exact:true})).toHaveValue(once);
    await expect(checklistRows.last().getByRole("textbox",{name:"Beschreibung",exact:true})).toHaveValue("Fiktive Lage; Pegel prüfen");
    const s6loaded=responseFor(admin.page,s6url,"GET");
    await role.selectOption("S6");
    expect((await s6loaded).ok()).toBe(true);
    await expect(type).toHaveValue("__stabsbeginn__");
    await admin.page.locator('[data-help="checklists.add"]').click();
    await admin.page.locator('[data-help="checklists.title"]').last().fill(generic);
    await admin.page.locator('[data-help="checklists.due"]').last().fill("20");
    await admin.page.locator('[data-help="checklists.repeat"]').last().fill("30");
    // Codex regression: a successful catalog save must not mark a failed
    // checklist draft as saved when the catalog options refresh.
    const toolbar=admin.page.getByRole("toolbar",{name:"Speichern"});
    await expect(toolbar.getByText(/Ungespeichert:.*Checklisten/)).toBeVisible();
    const category=uniq("CI Katastrophenkategorie");
    const catalogBefore=await (await admin.context.request.get(catalogUrl)).json();
    await admin.page.getByRole("button",{name:"Eintrag hinzufügen – Katastrophenkategorien",exact:true}).click();
    await admin.page.getByRole("textbox",{name:"Katastrophenkategorien "+(catalogBefore.items.length+1),exact:true}).fill(category);
    await expect(toolbar.getByText(/Ungespeichert:.*Checklisten.*Katastrophenkategorien/)).toBeVisible();
    const failChecklist=route=>route.request().method()==="PUT"
      ?route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"CI Speichern fehlgeschlagen"})})
      :route.continue();
    await admin.page.route("**"+s6url,failChecklist);
    const failed=responseFor(admin.page,s6url,"PUT");
    const categorySaved=responseFor(admin.page,catalogUrl,"PUT");
    await save(admin.page).click();
    expect((await failed).status()).toBe(503);
    expect((await categorySaved).ok()).toBe(true);
    await expect(type.getByRole("option",{name:category,exact:true})).toHaveCount(1);
    await expect(toolbar.getByText(/Nicht gespeichert.*Checklisten/)).toBeVisible();
    await expect(admin.page.locator('[data-help="checklists.title"]').last()).toHaveValue(generic);
    await expect(save(admin.page)).toBeEnabled();
    expect((await (await admin.context.request.get(s6url)).json()).items.some(i=>i.title===generic)).toBe(false);
    await admin.page.unroute("**"+s6url,failChecklist);
    const s6saved=responseFor(admin.page,s6url,"PUT");
    await save(admin.page).click();
    expect((await s6saved).ok()).toBe(true);
    await expect.poll(async()=> (await (await admin.context.request.get(s6url)).json()).items.some(i=>i.title===generic)).toBe(true);

    const s4=await log("S4",{sound:true}),s6=await log("S6",{sound:true}),lt=await log("LTSTB");
    const [gong4,gong6]=await Promise.all([openBoard(s4,"S4"),openBoard(s6,"S6")]);
    expect(await items(s4,"S4")).toEqual([]);
    expect(await items(s6,"S6")).toEqual([]);
    expect((await s4.context.request.get(s4url)).status()).toBe(403);
    await lt.page.goto("/#/protokoll");
    await lt.page.getByText("Einsatztitel:",{exact:true}).click();
    await lt.page.getByPlaceholder("Einsatztitel eingeben…").fill(uniq("CI Hochwasser"));
    await lt.page.getByLabel("Katastrophenkategorie",{exact:true}).selectOption("Hochwasser");
    await lt.page.getByPlaceholder("Ausgangslage beschreiben…").fill("Fiktive Ausgangslage des GUI-Tests");
    const start=responseFor(lt.page,"/api/protocol/stab/hochfahren","POST");
    await lt.page.getByRole("button",{name:"Stab hochfahren",exact:true}).click();
    const started=await start;
    expect(started.ok()).toBe(true);
    expect(await started.json()).not.toHaveProperty("checklistWarning");
    // All roles were already on their boards: incoming system tasks must be
    // visually highlighted and trigger the existing (spied) gong.
    await Promise.all([
      expect(card(s4.page,once,"Neu")).toHaveClass(/pulse-incoming/,{timeout:45_000}),
      expect(card(s4.page,series,"Neu")).toHaveClass(/pulse-incoming/,{timeout:45_000}),
      expect(card(s6.page,generic,"Neu")).toHaveClass(/pulse-incoming/,{timeout:45_000}),
      expect.poll(()=>s4.page.evaluate(()=>window.__checklistGongs),{timeout:45_000}).toBeGreaterThan(gong4),
      expect.poll(()=>s6.page.evaluate(()=>window.__checklistGongs),{timeout:45_000}).toBeGreaterThan(gong6)
    ]);
    const state=await (await lt.context.request.get("/api/operational/status")).json();
    const originalS4=await items(s4,"S4"),originalS6=await items(s6,"S6");
    expect(originalS4).toHaveLength(2);
    expect(originalS6).toHaveLength(1);
    const onceTask=originalS4.find(i=>i.title===once),first=originalS4.find(i=>i.title===series);
    expect(onceTask.type).toBe("Auftrag");
    expect(first.type).toBe("Kontrolle");
    expect(Date.parse(onceTask.dueAt)).toBe(Date.parse(state.startedAt)+25*60_000);
    expect(Date.parse(first.dueAt)).toBe(Date.parse(state.startedAt)+60*60_000);
    expect(Date.parse(originalS6[0].dueAt)).toBe(Date.parse(state.startedAt)+20*60_000);
    // Standard kompakt, Mausvorschau nur vorübergehend, manuell gepinnte Ansicht bleibt.
    await s4.page.mouse.move(0,0);
    const taskCard=card(s4.page,series,"Neu");
    const expand=taskCard.getByRole("button",{name:"Aufgabenkachel ausklappen"});
    const collapse=taskCard.getByRole("button",{name:"Aufgabenkachel einklappen"});
    await expect(expand).toHaveAttribute("aria-expanded","false");
    await expect(taskCard.locator("h3")).toHaveText(series);
    await expect(taskCard.getByText("Kontrolle",{exact:true})).toBeHidden();
    await expect(taskCard.getByText("Fiktive Lage; Pegel prüfen")).toBeHidden();
    await expect(taskCard.locator(".card-due")).toBeHidden();
    await expect(taskCard.getByTitle("Status weiter",{exact:true})).toBeVisible();
    await expect(taskCard.getByRole("button",{name:"Meldung aus Aufgabe erstellen"})).toBeVisible();
    const beforeHover=await taskCard.getByTitle("Status weiter",{exact:true}).boundingBox();
    await taskCard.locator("h3").hover();
    await expect(expand).toHaveAttribute("aria-expanded","true");
    await expect(taskCard.getByText("Kontrolle",{exact:true})).toBeVisible();
    await expect(taskCard.getByText("Fiktive Lage; Pegel prüfen")).toBeVisible();
    await expect(taskCard.locator(".card-due")).toBeVisible();
    const duringHover=await taskCard.getByTitle("Status weiter",{exact:true}).boundingBox();
    expect(Math.abs(beforeHover.y-duringHover.y)).toBeLessThan(2);
    await expect(card(s4.page,once,"Neu").getByText("Auftrag",{exact:true})).toBeHidden();
    await s4.page.mouse.move(0,0);
    await expect(expand).toHaveAttribute("aria-expanded","false");
    await expect(taskCard.locator(".card-due")).toBeHidden();
    await expand.click();
    await s4.page.mouse.move(0,0);
    await expect(collapse).toHaveAttribute("aria-expanded","true");
    await expect(taskCard.locator(".card-due")).toBeVisible();
    await collapse.click();
    await expect(expand).toHaveAttribute("aria-expanded","false");
    await expect(taskCard.locator(".card-due")).toBeHidden();
    await expect(s4.page.getByRole("heading",{name:"Aufgabe",exact:true})).toBeHidden();
    await s4.page.mouse.move(0,0);
    await taskCard.locator("h3").hover();
    await expect(taskCard.locator(".card-due")).toBeVisible();
    await taskCard.locator("h3").click();
    await expect(s4.page.getByRole("heading",{name:"Aufgabe",exact:true})).toBeVisible();
    await s4.page.getByRole("heading",{name:"Aufgabe",exact:true}).locator("..").getByTitle("Schließen",{exact:true}).click();
    await expand.click();
    await advance(s4.page,series,"Neu","In Bearbeitung");
    const moved=card(s4.page,series,"In Bearbeitung");
    await s4.page.mouse.move(0,0);
    await expect(moved.getByRole("button",{name:"Aufgabenkachel einklappen"})).toBeVisible();
    await expect(moved.getByText("Kontrolle",{exact:true})).toBeVisible();
    await moved.getByRole("button",{name:"Aufgabenkachel einklappen"}).click();
    await advance(s4.page,series,"In Bearbeitung","Erledigt");
    const successorCard=card(s4.page,series,"Neu");
    await expect(successorCard).toBeVisible({timeout:45_000});
    await successorCard.locator("h3").hover();
    await expect(successorCard.getByTitle("wiederkehrend alle 30 min")).toBeVisible();
    const current=await items(s4,"S4");
    const copies=current.filter(i=>i.title===series);
    expect(copies).toHaveLength(2);
    const second=copies.find(i=>i.meta.checklist.series===2);
    expect(second.status).toBe("Neu");
    expect(Date.parse(second.dueAt)).toBe(Date.parse(first.dueAt)+30*60_000);
    await successorCard.click();
    await expect(s4.page.getByText(/↻ wiederkehrend alle 30 min \(2\. Durchgang\)/)).toBeVisible();
    await expect(s4.page.getByText("Frist/Kontrollzeitpunkt",{exact:true})).toBeVisible();
    const stopped=responseFor(s4.page,`/api/aufgaben/${second.id}/stop-repeat`,"POST");
    await s4.page.getByRole("button",{name:"Wiederholung beenden",exact:true}).click();
    expect((await stopped).ok()).toBe(true);
    await expect(s4.page.getByText("Wiederholung beendet",{exact:true})).toBeVisible();
    await s4.page.getByRole("heading",{name:"Aufgabe",exact:true}).locator("..").getByTitle("Schließen",{exact:true}).click();
    await advance(s4.page,series,"Neu","In Bearbeitung");
    await advance(s4.page,series,"In Bearbeitung","Erledigt");
    await expect(card(s4.page,series,"Neu")).toHaveCount(0);
    expect((await items(s4,"S4")).filter(i=>i.title===series)).toHaveLength(2);

    const reissued=responseFor(lt.page,"/api/protocol/stab/checkliste","POST");
    await lt.page.getByRole("button",{name:"Checkliste erneut ausgeben",exact:true}).click();
    const reissueResponse=await reissued;
    expect(reissueResponse.ok()).toBe(true);
    expect((await reissueResponse.json()).issued).toBe(0);
    expect(await items(s4,"S4")).toHaveLength(3);
    expect(await items(s6,"S6")).toHaveLength(1);
    const ended=responseFor(lt.page,"/api/protocol/einsatz/beenden","POST");
    await lt.page.getByRole("button",{name:"Einsatz beenden",exact:true}).click();
    expect((await ended).ok()).toBe(true);
    await expect.poll(async()=> (await (await lt.context.request.get("/api/operational/status")).json()).active).toBe(false);
    // Tasks remain workable after Stabsende; their series must not continue.
    await s6.page.getByRole("button",{name:"Aktualisieren",exact:true}).click();
    await advance(s6.page,generic,"Neu","In Bearbeitung");
    await advance(s6.page,generic,"In Bearbeitung","Erledigt");
    expect(await items(s6,"S6")).toHaveLength(1);
    await expect(card(s6.page,generic,"Neu")).toHaveCount(0);
  }finally{
    await Promise.all(sessions.map(s=>s.context.close()));
  }
});
