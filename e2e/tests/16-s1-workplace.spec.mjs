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
async function configure(admin,enabled){
  await admin.page.goto("/user-admin");
  await admin.page.getByRole("button",{name:"Darstellung"}).click();
  await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  const checkbox=admin.page.getByRole("group",{name:"S1 – Personal",exact:true}).getByRole("checkbox",{name:"Arbeitsansicht aktivieren"});
  await expect(checkbox).toBeEnabled();
  if(await checkbox.isChecked()!==enabled){
    await checkbox.setChecked(enabled);
    const saved=admin.page.waitForResponse(r=>r.url().includes("/api/admin/workplaces")&&r.request().method()==="PUT");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    expect((await saved).ok()).toBeTruthy();
  }
}
async function drag(page,source,target,{cancel=false,taskDrop=false}={}){
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  // Wait for the real source to be stable and reachable after a previous
  // drop animation (or mode switch); do not start a drag on a moving overlay.
  await source.click({trial:true});
  const a=await source.boundingBox(),b=await target.boundingBox();
  expect(a).toBeTruthy();expect(b).toBeTruthy();
  await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
  await page.mouse.down();
  await page.mouse.move(a.x+a.width/2+12,a.y+a.height/2,{steps:4});
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:20});
  // Cards may change height on hover and auto-scroll may move targets during a drag.
  // Aim again at the actual, current target (rather than the pre-drag coordinates).
  for(let i=0;i<2;i++){
    const current=await target.boundingBox();expect(current).toBeTruthy();
    await page.mouse.move(current.x+current.width/2,current.y+current.height/2,{steps:4});
  }
  if(taskDrop)await expect(target).toHaveClass(/ring-blue-300/);
  if(cancel)await page.keyboard.press("Escape");
  await page.mouse.up();
}
test("S1 Desktop: vorhandene Dialoge, Bereitstellung, Aufgaben-DnD, Ansichtsauswahl @prio1",async({browser},testInfo)=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
  test.setTimeout(180_000);
  const admin=await login(browser,"ADMIN"),s1=await login(browser,"S1"),s2=await login(browser,"S2"),viewer=await login(browser,"VIEWER");
  const area=uniq("Reserve AP1"),secondArea=uniq("Bereitstellungsraum AP1"),freeArea=uniq("Sammelplatz AP1"),section=uniq("Abschnitt AP1"),incident=uniq("Einsatz AP1"),brigade=uniq("FF AP1"),unit=uniq("TLF AP1"),task=uniq("Ablösebedarf AP1");
  try{
    await configure(admin,true);
    await s2.page.goto("/");
    for(const [title,kind] of [[area,"area"],[secondArea,"area"],[freeArea,"area"],[section,"section"],[incident,"incident"]]){
      await s2.page.getByTitle("Einsatz anlegen").click();
      const cardForm=s2.page.locator("form",{hasText:"Einsatzkachel anlegen"});
      await cardForm.getByLabel("Kachelart").selectOption(kind);
      if(kind==="area"){
        const preset=cardForm.getByLabel("Bereichsart");
        await expect(preset).toBeVisible();
        await preset.selectOption("Reserve");
        await expect(cardForm.getByLabel("Bezeichnung *",{exact:true})).toHaveValue("Reserve");
        await preset.selectOption("Bereitstellungsraum");
        await expect(cardForm.getByLabel("Bezeichnung *",{exact:true})).toHaveValue("Bereitstellungsraum");
        await preset.selectOption("");
        await expect(cardForm.getByLabel("Bezeichnung *",{exact:true})).toHaveValue("");
      }else await expect(cardForm.getByLabel("Bereichsart")).toHaveCount(0);
      await cardForm.getByLabel(kind==="incident"?"Titel":"Bezeichnung *",{exact:true}).fill(title);
      const created=s2.page.waitForResponse(r=>new URL(r.url()).pathname==="/api/cards"&&r.request().method()==="POST");
      await cardForm.getByRole("button",{name:"Anlegen",exact:true}).click();
      expect((await created).ok()).toBeTruthy();
      await expect(cardForm).toBeHidden();
    }
    // The centrally configured board edit right controls incident output actions;
    // ETB continues to use its separate access endpoint.
    const actionNames=["Mail senden","Bild anfordern","Drucken","Bearbeiten"];
    const editorCard=s2.page.locator("li").filter({has:s2.page.getByText(area,{exact:true})});
    await editorCard.hover();
    await editorCard.getByTitle("Einsatz-Info",{exact:true}).click();
    const editorInfo=s2.page.getByRole("dialog",{name:"Einsatz-Info",exact:true});
    for(const name of actionNames)await expect(editorInfo.getByRole("button",{name,exact:true})).toBeVisible();
    await editorInfo.getByRole("button",{name:"Schließen",exact:true}).click();
    await s1.page.goto("/");
    await expect(s1.page.getByRole("navigation",{name:"Arbeitsansicht"})).toHaveCount(0);
    await expect(s1.page).toHaveURL(/#\/arbeitsplatz\/S1$/);
    const forces=s1.page.getByRole("region",{name:"Kräfteverwaltung"});
    const tasks=s1.page.getByRole("region",{name:"S1-Aufgaben"});
    await expect(forces).toBeVisible();
    await expect(forces.getByRole("button",{name:"Einsatzübersicht PDF",exact:true})).toHaveCount(0);
    await expect(tasks).toBeVisible();
    const messages=s1.page.getByRole("region",{name:"Meldungen an S1"});
    const details=s1.page.getByRole("region",{name:"Kräfte nach Zuordnung"});
    await expect(messages).toBeVisible();
    const readOnlyCard=details.locator("li").filter({has:s1.page.getByText(area,{exact:true})});
    await readOnlyCard.hover();
    const etbAccess=s1.page.waitForResponse(r=>new URL(r.url()).pathname==="/api/protokolle/etb/access");
    await readOnlyCard.getByTitle("Einsatz-Info",{exact:true}).click();
    const readOnlyInfo=s1.page.getByRole("dialog",{name:"Einsatz-Info",exact:true});
    await expect(readOnlyInfo).toBeVisible();
    for(const name of actionNames)await expect(readOnlyInfo.getByRole("button",{name,exact:true})).toHaveCount(0);
    const etbResponse=await etbAccess;
    const mayTransfer=etbResponse.ok()&&(await etbResponse.json()).canEdit===true;
    await expect(readOnlyInfo.getByRole("button",{name:"Ins ETB übernehmen",exact:true})).toHaveCount(mayTransfer?1:0);
    await readOnlyInfo.getByRole("button",{name:"Schließen",exact:true}).click();
    const left=await forces.boundingBox(),right=await details.boundingBox();
    expect(left.width).toBeGreaterThan(right.width*1.8);
    const splitter=s1.page.getByRole("separator",{name:"Spaltenbreite ändern"});
    await splitter.focus();
    await splitter.press("Home");
    await expect.poll(async()=> (await forces.boundingBox()).width).toBeLessThan(left.width);
    await splitter.press("End");
    await expect.poll(async()=> (await forces.boundingBox()).width).toBeGreaterThan(left.width);
    const splitBox=await splitter.boundingBox();
    await s1.page.mouse.move(splitBox.x+4,splitBox.y+50);await s1.page.mouse.down();await s1.page.mouse.move(left.x+(left.width+right.width)*0.6,splitBox.y+50,{steps:10});await s1.page.mouse.up();
    await expect.poll(async()=> (await forces.boundingBox()).width).toBeLessThan(left.width);
    expect(Math.abs(left.y-right.y)).toBeLessThan(2);
    expect(right.x).toBeGreaterThan(left.x);
    const mode=s1.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await expect(details.getByText(incident,{exact:true})).toHaveCount(0);
    await mode.click();
    await expect(details.getByText(incident,{exact:true})).toBeVisible();
    await mode.click();
    await expect(details.getByText(incident,{exact:true})).toHaveCount(0);
    await forces.getByRole("button",{name:"+ Einheit",exact:true}).click();
    const form=s1.page.locator("form",{hasText:"Einheit anlegen"});
    await form.getByLabel("Feuerwehr",{exact:true}).fill(brigade);
    await form.getByLabel("Fahrzeug (optional)",{exact:true}).fill(unit);
    await form.getByLabel("Mannschaft",{exact:true}).fill("4");
    await form.getByRole("button",{name:"Anlegen",exact:true}).click();
    const group=forces.getByRole("row").filter({has:s1.page.getByRole("button",{name:"▸ "+brigade,exact:true})}).first();
    await expect(forces.getByRole("columnheader")).toHaveCount(7);
    await expect(forces.getByRole("columnheader").last().getByRole("button",{name:"Einheiten (Fzg.)"})).toBeVisible();
    for(const label of ["Feuerwehr","Mannschaft","Zuordnung","Status","Verfügbar ab","Im Einsatz seit","Einheiten (Fzg.)"]){const header=forces.getByRole("columnheader",{name:label,exact:true});const button=header.getByRole("button");await button.click();const first=await header.getAttribute("aria-sort");expect(["ascending","descending"]).toContain(first);await button.click();await expect(header).toHaveAttribute("aria-sort",first==="ascending"?"descending":"ascending");}
    await expect(group.getByRole("button",{name:"Gesamte Feuerwehr "+brigade+" zuordnen"})).toContainText("1 Fzg.");
    await expect(forces.getByRole("columnheader",{name:"Aktion"})).toHaveCount(0);
    await expect(forces.getByLabel(/^Zuweisen an/)).toHaveCount(0);
    await expect(group.locator("th,td")).toHaveCount(7);
    await expect(group.getByRole("button",{name:"▸ "+brigade,exact:true})).toBeVisible();
    await forces.getByRole("searchbox",{name:"Kräfte suchen"}).fill(unit);
    const row=forces.getByRole("row").filter({hasText:unit});
    await expect(row.locator("td")).toHaveCount(7);
    const aligned=await row.evaluate(el=>Array.from(el.cells).every((cell,i)=>Math.abs(cell.getBoundingClientRect().left-el.closest("table").tHead.rows[0].cells[i].getBoundingClientRect().left)<1));
    expect(aligned).toBe(true);
    await expect(row).toContainText("Frei verfügbar");
    s1.page.once("dialog",dialog=>{s1.page.once("dialog",reason=>reason.accept("Wartung"));return dialog.accept("30");});
    await row.getByRole("checkbox",{name:"verfügbar",exact:true}).uncheck();
    await expect(row).toContainText("Nicht verfügbar");
    await expect.poll(async()=>{
      const v=(await (await s1.api.get("/api/vehicles")).json()).find(v=>v.label===unit);
      return v?.available===false&&Boolean(v.unavailableUntil)&&v.unavailableReason==="Wartung";
    }).toBe(true);
    await row.getByRole("checkbox",{name:"verfügbar",exact:true}).check();
    await expect(row).toContainText("Frei verfügbar");
    await expect.poll(async()=> (await (await s1.api.get("/api/vehicles")).json()).find(v=>v.label===unit)?.available).toBe(true);
    await mode.click();
    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(incident,{exact:true}));
    await expect(row).toContainText("Frei verfügbar");
    await mode.click();
    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(section,{exact:true}));
    await expect(row.getByRole("button",{name:section,exact:true})).toBeVisible();

    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(freeArea,{exact:true}));
    await expect(row.getByRole("button",{name:freeArea,exact:true})).toBeVisible();
    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(area,{exact:true}));
    await expect(row).toContainText("Reserve");
    const board=await (await s1.api.get("/api/board")).json();
    const reserve=Object.values(board.columns).flatMap(c=>c.items).find(c=>c.content===area);
    expect(reserve.assignedVehicles).toHaveLength(1);
    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(secondArea,{exact:true}));
    await expect(row).toContainText("Bereitstellungsraum");
    const rightSource=details.locator("li").filter({has:s1.page.getByText(secondArea,{exact:true})});
    if(!await rightSource.getByText(unit,{exact:true}).isVisible())await rightSource.getByTitle("Einheiten auf-/zuklappen",{exact:true}).click();
    await drag(s1.page,rightSource.getByText(unit,{exact:true}),details.getByText(area,{exact:true}));
    await expect(row).toContainText("Reserve");
    await details.getByRole("button",{name:"Ausblenden"}).click();
    await drag(s1.page,row.getByText(unit,{exact:true}),forces.getByRole("button",{name:secondArea,exact:true}));
    await expect(row).toContainText("Bereitstellungsraum");
    await s1.page.getByRole("button",{name:"Kräfte nach Zuordnung einblenden"}).click();
    await drag(s1.page,row.getByText(unit,{exact:true}),details.getByText(area,{exact:true}));
    await expect(row).toContainText("Reserve");
    // Drop outside genuine reserve targets: must not choose the nearest area.
    await drag(s1.page,row.getByText(unit,{exact:true}),s1.page.getByRole("button",{name:"Zur Einsatzübersicht"}));
    await expect(row.getByRole("button",{name:area,exact:true})).toBeVisible();
    const afterOutside=await (await s1.api.get("/api/board")).json();
    expect(Object.values(afterOutside.columns).flatMap(c=>c.items).find(c=>c.id===reserve.id).assignedVehicles).toEqual(reserve.assignedVehicles);
    // An unavailable reserve can be released without falsely making it available.
    const groupAvailable=forces.getByRole("checkbox",{name:"Gruppe verfügbar",exact:true});
    s1.page.once("dialog",dialog=>{s1.page.once("dialog",reason=>reason.accept("Wartung"));return dialog.accept("30");});
    await groupAvailable.uncheck();
    await expect(row).toContainText("nicht verfügbar");
    await expect.poll(async()=> (await (await s1.api.get("/api/vehicles")).json()).find(v=>v.label===unit)?.groupAvailable).toBe(false);
    const release=row.getByRole("button",{name:"Einheit entfernen",exact:true});
    await expect(release).toBeEnabled();
    await release.click();
    await expect(row).toContainText("Nicht verfügbar");
    await expect.poll(async()=>{
      const current=await (await s1.api.get("/api/board")).json();
      return Object.values(current.columns).flatMap(c=>c.items).find(c=>c.id===reserve.id).assignedVehicles.length;
    }).toBe(0);
    await groupAvailable.check();
    await expect(row).toContainText("Frei verfügbar");
    // A tactical assignment from the independently opened total view must
    // reduce the visible reserve immediately, and cannot grant S1 a tactical right.
    await drag(s1.page,forces.getByRole("button",{name:"Gesamte Feuerwehr "+brigade+" zuordnen"}),details.getByText(area,{exact:true}));
    await expect(row).toContainText("Reserve");
    const s2Reserve=s2.page.locator("li").filter({has:s2.page.getByText(area,{exact:true})});
    await s2.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"}).click();
    const deployed=s2.page.locator("li").filter({has:s2.page.getByText(incident,{exact:true})});
    const source=s2Reserve.getByText(unit,{exact:true});
    await expect(s2Reserve).toContainText(brigade);
    if(!await source.isVisible())await s2Reserve.getByTitle("Einheiten auf-/zuklappen",{exact:true}).click();
    await drag(s2.page,source,deployed.getByText(incident,{exact:true}));
    await expect(row).toContainText("Im Einsatz");
    await expect(row.getByRole("button",{name:"Einheit entfernen",exact:true})).toHaveCount(0);
    await expect.poll(async()=>{
      const current=await (await s1.api.get("/api/board")).json();
      return Object.values(current.columns).flatMap(c=>c.items).find(c=>c.id===reserve.id).assignedVehicles.length;
    }).toBe(0);
    await tasks.getByRole("button",{name:"+ Neu",exact:true}).click();
    const taskForm=s1.page.locator("form").filter({has:s1.page.getByRole("button",{name:"Anlegen",exact:true})});
    await taskForm.locator("label",{hasText:"Titel"}).locator("input").fill(task);
    await taskForm.getByRole("button",{name:"Anlegen",exact:true}).click();
    const taskCard=tasks.locator(".sortable-card").filter({hasText:task});
    await expect(taskCard).toBeVisible();
    await taskCard.getByText(task,{exact:true}).click();
    const taskModal=s1.page.getByRole("button",{name:"Bearbeiten",exact:true}).locator("xpath=ancestor::div[contains(@class,'fixed')][1]");
    await expect(taskModal).toBeVisible();
    // A visible split handle must be covered by the modal, never intercept a click.
    const covered=await taskModal.evaluate(modal=>{
      const rect=modal.getBoundingClientRect();
      const handles=[...document.querySelectorAll("[data-workplace-splitter]")];
      const hits=handles.map(handle=>handle.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0)
        .map(r=>({x:r.left+r.width/2,y:(Math.max(r.top,rect.top,0)+Math.min(r.bottom,rect.bottom,innerHeight))/2,top:Math.max(r.top,rect.top,0),bottom:Math.min(r.bottom,rect.bottom,innerHeight)}))
        .filter(p=>p.top<p.bottom&&p.x>=rect.left&&p.x<rect.right&&p.x>=0&&p.x<innerWidth);
      return {count:hits.length,covered:hits.every(({x,y})=>modal.contains(document.elementFromPoint(x,y)))};
    });
    expect(covered.count).toBeGreaterThan(0);expect(covered.covered).toBe(true);
    await taskModal.getByTitle("Schließen",{exact:true}).click();
    await expect(taskModal).toHaveCount(0);
    const target=tasks.locator('section[id="In Bearbeitung"]');
    await drag(s1.page,taskCard,target,{cancel:true,taskDrop:true});
    await expect.poll(async()=> (await listAufgaben(s1.api,"S1")).find(t=>t.title===task)?.status).toBe("Neu");
    await drag(s1.page,taskCard,target,{taskDrop:true});
    await expect.poll(async()=> (await listAufgaben(s1.api,"S1")).find(t=>t.title===task)?.status).toBe("In Bearbeitung");
    // Existing message editor and role filter, with writes via the normal GUI.
    const msg=uniq("Personalbedarf S1"),other=uniq("Nur S2");
    expect((await createProtocolUI(s2.page,{information:msg,ergehtAn:["S1"]})).ok).toBe(true);
    expect((await createProtocolUI(s2.page,{information:other,ergehtAn:["S2"]})).ok).toBe(true);
    const msgRow=messages.getByRole("row").filter({hasText:msg});
    await expect(msgRow).toBeVisible();
    await expect(messages.getByRole("row").filter({hasText:other})).toHaveCount(0);
    await msgRow.click();
    await expect(s1.page.getByTitle("Meldung schließen")).toBeVisible();
    const info=s1.page.locator('textarea[name="information"]');
    await expect(info).toHaveValue(msg);
    await s1.page.getByTitle("Meldung schließen").click();
    await expect(s1.page.getByTitle("Meldung schließen")).toHaveCount(0);
    await forces.getByRole("button",{name:"Maximieren"}).click();
    await expect(tasks).toBeHidden();
    await forces.getByRole("button",{name:"Wiederherstellen"}).click();
    await expect(tasks).toBeVisible();
    await forces.getByRole("searchbox",{name:"Kräfte suchen"}).clear();
    await testInfo.attach("S1-1920x1080",{body:await s1.page.screenshot(),contentType:"image/png"});
    // Panel controls and genuine scrolling while dragging across an overflowing
    // task column. A handful of normal GUI tasks is not a load test.
    const originalHeight=(await tasks.boundingBox()).height;
    const heightHandle=tasks.getByRole("separator",{name:"S1-Aufgaben Höhe ändern"});
    await heightHandle.scrollIntoViewIfNeeded();
    const handleBox=await heightHandle.boundingBox();
    await s1.page.mouse.move(handleBox.x+handleBox.width/2,handleBox.y+handleBox.height/2);
    await s1.page.mouse.down();
    await s1.page.mouse.move(handleBox.x+handleBox.width/2,handleBox.y+handleBox.height/2-100,{steps:10});
    await s1.page.mouse.up();
    await expect.poll(async()=> (await tasks.boundingBox()).height).toBe(Math.max(300,originalHeight-100));
    await tasks.getByRole("button",{name:"Ausblenden"}).click();
    await expect(tasks).toBeHidden();
    await s1.page.getByRole("button",{name:"S1-Aufgaben einblenden"}).click();
    await expect(tasks).toBeVisible();
    async function addTask(title){
      await tasks.getByRole("button",{name:"+ Neu",exact:true}).click();
      const modal=s1.page.locator("form").filter({has:s1.page.getByRole("button",{name:"Anlegen",exact:true})});
      await modal.locator("label",{hasText:"Titel"}).locator("input").fill(title);
      await modal.getByRole("button",{name:"Anlegen",exact:true}).click();
      const card=tasks.locator(".sortable-card").filter({hasText:title});
      await expect(card).toBeVisible();
      return card;
    }
    for(let i=0;i<4;i++){
      const filler=await addTask(uniq("Autoscroll AP1 "+i));
      await filler.getByTitle("Status weiter").click();
      await expect(target.locator(".sortable-card").filter({hasText:"Autoscroll AP1 "+i})).toHaveCount(1);
    }
    const scrollTitle=uniq("Autoscroll Quelle AP1"),scrollCard=await addTask(scrollTitle);
    const scrollList=target.locator("ul");
    await expect.poll(async()=>scrollList.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
    await scrollList.hover();
    await s1.page.mouse.wheel(0,-1000);
    await expect.poll(async()=>scrollList.evaluate(el=>el.scrollTop)).toBe(0);
    await scrollCard.scrollIntoViewIfNeeded();
    const sourceBox=await scrollCard.boundingBox(),listBox=await scrollList.boundingBox();
    expect(sourceBox).toBeTruthy();expect(listBox).toBeTruthy();
    await s1.page.mouse.move(sourceBox.x+sourceBox.width/2,sourceBox.y+sourceBox.height/2);
    await s1.page.mouse.down();
    try{
      await s1.page.mouse.move(sourceBox.x+sourceBox.width/2+12,sourceBox.y+sourceBox.height/2,{steps:4});
      await s1.page.mouse.move(listBox.x+listBox.width/2,listBox.y+listBox.height-12,{steps:20});
      await expect.poll(async()=>scrollList.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    }finally{await s1.page.mouse.up();}
    await expect.poll(async()=> (await listAufgaben(s1.api,"S1")).find(t=>t.title===scrollTitle)?.status).toBe("In Bearbeitung");
    await heightHandle.press("ArrowDown");await heightHandle.press("ArrowDown");
    await expect.poll(async()=> (await tasks.boundingBox()).height).toBe(Math.min(1200,Math.max(300,originalHeight-100)+100));
    // Equivalent CSS viewports for desktop browser zoom 125 % and 150 %.
    await s1.page.setViewportSize({width:1536,height:864});
    await expect(forces).toBeVisible();
    await s1.page.setViewportSize({width:1280,height:720});
    await expect(forces).toBeVisible();
    await s1.page.setViewportSize({width:390,height:844});
    await expect(forces).toBeHidden();
    await expect(s1.page).toHaveURL(/#\/gesamt$/);
    await s1.page.setViewportSize({width:1920,height:1080});
    await s1.page.getByRole("link",{name:"Zum Arbeitsplatz S1 – Personal"}).click();
    await expect(forces).toBeVisible();
    await s1.page.getByRole("button",{name:"Zur Einsatzübersicht"}).click();
    await expect(forces).toBeHidden();
    await s1.page.reload();
    await expect(s1.page).toHaveURL(/#\/gesamt$/);
    await s1.page.getByRole("link",{name:"Zum Arbeitsplatz S1 – Personal"}).click();
    await expect(forces).toBeVisible();
    await viewer.page.goto("/#/arbeitsplatz/S1");
    await expect(viewer.page.getByRole("region",{name:"Kräfteverwaltung"})).toHaveCount(0);
    for(const name of ["PDF","Import","Reset"])await expect(viewer.page.locator("header.einsatz-header").getByRole("button",{name,exact:true})).toHaveCount(0);
    await expect(viewer.page.getByRole("button",{name:"Einsatz anlegen",exact:true})).toHaveCount(0);
    expect((await (await viewer.api.get("/api/workplaces")).json()).workplaces).toEqual([]);
    await configure(admin,false);
    await s1.page.goto("/#/arbeitsplatz/S1");
    await s1.page.reload();
    await expect(s1.page.getByRole("link",{name:"Zum Arbeitsplatz S1 – Personal",exact:true})).toHaveCount(0);
    await expect(forces).toHaveCount(0);
  }finally{
    await configure(admin,false).catch(()=>{});
    await Promise.all([admin,s1,s2,viewer].map(s=>s.context.close()));
  }
});

test("S1 Desktop: Stab und stabsunabhängiger Demomodus @prio1",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
  test.setTimeout(180_000);
  const admin=await login(browser,"ADMIN"),s1=await login(browser,"S1"),lt=await login(browser,"LTSTB");
  const demoPicker=page=>page.getByRole("dialog",{name:"Demomodus – Schulungsvideo auswählen"});
  try{
    await configure(admin,true);
    await s1.page.goto("/#/arbeitsplatz/S1");
    const forces=s1.page.getByRole("region",{name:"Kräfteverwaltung"}),tasks=s1.page.getByRole("region",{name:"S1-Aufgaben"});
    await expect(forces).toBeVisible();
    await expect(s1.page.getByText("Stab inaktiv",{exact:true})).toBeVisible();
    await lt.page.goto("/#/protokoll");
    await lt.page.getByText("Einsatztitel:",{exact:true}).click();
    await lt.page.getByPlaceholder("Einsatztitel eingeben…").fill(uniq("Stabsprüfung AP1"));
    const types=await (await lt.api.get("/api/disaster-categories")).json();
    if(types.length)await lt.page.getByLabel("Katastrophenkategorie",{exact:true}).selectOption(types[0]);
    const started=lt.page.waitForResponse(r=>r.url().endsWith("/api/protocol/stab/hochfahren")&&r.request().method()==="POST",{timeout:90_000});
    await lt.page.getByRole("button",{name:"Stab hochfahren",exact:true}).click();
    expect((await started).ok()).toBe(true);
    await expect(s1.page.getByText("Stab aktiv",{exact:true})).toBeVisible({timeout:20_000});
    await expect(forces.getByRole("button",{name:"+ Einheit",exact:true})).toBeEnabled();
    await expect(tasks.getByRole("button",{name:"+ Neu",exact:true})).toBeEnabled();
    lt.page.once("dialog",dialog=>dialog.accept());
    const ended=lt.page.waitForResponse(r=>r.url().endsWith("/api/protocol/einsatz/beenden")&&r.request().method()==="POST",{timeout:90_000});
    await lt.page.getByRole("button",{name:"Einsatz beenden",exact:true}).click();
    expect((await ended).ok()).toBe(true);
    await expect(s1.page.getByText("Stab inaktiv",{exact:true})).toBeVisible({timeout:20_000});
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
    admin.page.once("dialog",dialog=>dialog.accept());
    await admin.page.getByRole("button",{name:"Demomodus aktivieren",exact:true}).click();
    await expect(s1.page.getByText("DEMOMODUS AKTIV",{exact:true})).toBeVisible({timeout:20_000});
    await expect(s1.page.getByText("Stab inaktiv",{exact:true})).toBeVisible();
    // Nachträgliches Aktivieren öffnet die Auswahl nicht mitten in der Arbeit.
    await expect(demoPicker(s1.page)).toHaveCount(0);
    await expect(demoPicker(admin.page)).toHaveCount(0);
    // LtStb und S2 ohne sofort feststehenden Arbeitsplatz wechseln von
    // #/start zum endgültigen Ziel. Bei aktivem Demo-Status während dieses
    // Zwischenzustands darf die Auswahl nicht verloren gehen.
    for(const key of ["LTSTB","S2"]){
      const ctx=await browser.newContext({baseURL:BASE_URL,ignoreHTTPSErrors:IGNORE_HTTPS,viewport:{width:1920,height:1080}});
      const page=await ctx.newPage(),u=user(key);
      let release;
      const workplaceGate=new Promise(resolve=>{release=resolve;});
      await page.route("**/api/workplaces",async route=>{await workplaceGate;await route.continue();});
      try{
        await page.goto("/user-login");
        await page.locator('input[autocomplete="username"]').fill(u.username);
        await page.locator('input[autocomplete="current-password"]').fill(u.password);
        await page.getByRole("button",{name:"Login",exact:true}).click();
        await expect(page).toHaveURL(new RegExp("#/start$"));
        await expect(page.getByText("DEMOMODUS AKTIV",{exact:true})).toBeVisible({timeout:20_000});
        const picker=demoPicker(page);
        await expect(picker).toHaveCount(0);
        expect(await page.evaluate(()=>localStorage.getItem("einfo.demoVideos.offer"))).toBe("1");
        release();
        await expect(page).not.toHaveURL(new RegExp("#/start$"));
        await expect(picker).toBeVisible({timeout:20_000});
        // Another confirmed status poll must not close the selection.
        await page.waitForResponse(r=>new URL(r.url()).pathname==="/api/operational/status"&&r.ok(),{timeout:20_000});
        await expect(picker).toBeVisible();
        await picker.getByRole("button",{name:"Schließen",exact:true}).click();
        await expect(picker).toHaveCount(0);
        await page.reload({waitUntil:"domcontentloaded"});
        await expect(page.getByText("DEMOMODUS AKTIV",{exact:true})).toBeVisible({timeout:20_000});
        await expect(picker).toHaveCount(0);
        // Weitere Tabs derselben Anmeldung zeigen die Auswahl ebenfalls nicht mehr.
        const second=await ctx.newPage();
        await second.goto("/#/protokoll");
        await expect(second.getByText("DEMOMODUS AKTIV",{exact:true})).toBeVisible({timeout:20_000});
        await expect(demoPicker(second)).toHaveCount(0);
      }finally{release();await ctx.close();}
    }
    await expect(forces).toBeVisible();
    await tasks.getByRole("button",{name:"+ Neu",exact:true}).click();
    const title=uniq("Demo Personal AP1"),modal=s1.page.locator("form").filter({has:s1.page.getByRole("button",{name:"Anlegen",exact:true})});
    await modal.locator("label",{hasText:"Titel"}).locator("input").fill(title);
    await modal.getByRole("button",{name:"Anlegen",exact:true}).click();
    await expect.poll(async()=> (await listAufgaben(s1.api,"S1")).some(t=>t.title===title)).toBe(true);
    await admin.page.getByRole("button",{name:"Demomodus deaktivieren",exact:true}).click();
    await expect(s1.page.getByText("DEMOMODUS AKTIV",{exact:true})).toHaveCount(0,{timeout:20_000});
    await expect(forces).toBeVisible();
  }finally{
    await closeDemo(admin.page).catch(()=>{});
    const off=admin.page.getByRole("button",{name:"Demomodus deaktivieren",exact:true});
    if(await off.isVisible().catch(()=>false))await off.click().catch(()=>{});
    await configure(admin,false).catch(()=>{});
    await Promise.all([admin,s1,lt].map(session=>session.context.close()));
  }
});

test("S1 Mannschaftssumme: Zusatzmannschaft, Reduktion und Wiederherstellung @prio1",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
  const admin=await login(browser,"ADMIN"),s1=await login(browser,"S1");
  const brigade=uniq("FF Stärke"),unit=uniq("TLF Stärke");
  try{
    await configure(admin,true);await s1.page.goto("/");
    const forces=s1.page.getByRole("region",{name:"Kräfteverwaltung"});
    await forces.getByRole("button",{name:"+ Einheit",exact:true}).click();
    const form=s1.page.locator("form",{hasText:"Einheit anlegen"});
    await form.getByLabel("Feuerwehr",{exact:true}).fill(brigade);
    await form.getByLabel("Fahrzeug (optional)",{exact:true}).fill(unit);
    await form.getByLabel("Mannschaft",{exact:true}).fill("4");
    await form.getByRole("button",{name:"Anlegen",exact:true}).click();
    const crew=forces.getByRole("spinbutton",{name:"Mannschaft "+brigade,exact:true});
    await expect(crew).toHaveValue("4");
    const values=async()=> (await (await s1.api.get("/api/vehicles")).json()).filter(v=>v.ort===brigade);
    const adjust=async(n,method="Enter")=>{
      const saved=s1.page.waitForResponse(r=>r.url().includes("/crew")&&r.request().method()==="PATCH");
      await crew.fill(String(n));
      if(method==="click")await forces.getByRole("heading",{name:"Kräfteverwaltung",exact:true}).click();
      else await crew.press(method);
      expect((await saved).ok()).toBe(true);
      await expect.poll(async()=> (await values()).reduce((sum,v)=>sum+v.mannschaft,0)).toBe(n);
      await expect(crew).toBeEnabled();
    };
    await adjust(7,"click");await expect.poll(async()=> (await values()).find(v=>v.label==="Mannschaft")?.mannschaft).toBe(3);
    await adjust(2,"Tab");await expect.poll(async()=> (await values()).find(v=>v.label===unit)?.mannschaft).toBe(2);
    await adjust(4);await expect.poll(async()=> (await values()).find(v=>v.label===unit)?.mannschaft).toBe(4);
    await crew.fill("8");
    // Simulate an outdated baseline: reject the first PATCH without changing the draft.
    await s1.page.route("**/api/groups/**/crew",async route=>{
      const changed=await route.fetch({postData:JSON.stringify({total:6,expectedTotal:4})});
      expect(changed.ok()).toBe(true);
      await route.fulfill({status:409,contentType:"application/json",body:JSON.stringify({error:"Mannschaftsstärke wurde bereits geändert"})});
    },{times:1});
    await crew.press("Enter");
    await expect(crew).toHaveValue("8");
    await forces.getByRole("button",{name:"Aktuelle Stärke laden"}).click();
    await expect(forces.getByText("Aktuell: 6. Eingabe prüfen und erneut speichern.")).toBeVisible();
    await expect(crew).toHaveValue("8");
    await adjust(8);
    await adjust(4);
    await s1.page.reload();await expect(crew).toHaveValue("4");
  }finally{await admin.context.close();await s1.context.close();}
});
