import {test,expect} from "@playwright/test";
import {user} from "../support/credentials.mjs";
import {BASE_URL,IGNORE_HTTPS} from "../support/helpers.mjs";
async function login(browser,key){
 const context=await browser.newContext({baseURL:BASE_URL,ignoreHTTPSErrors:IGNORE_HTTPS,viewport:{width:1920,height:1080}});
 const page=await context.newPage(),u=user(key);
 await page.goto("/user-login");
 await page.locator('input[autocomplete="username"]').fill(u.username);
 await page.locator('input[autocomplete="current-password"]').fill(u.password);
 await page.getByRole("button",{name:"Login",exact:true}).click();
 await expect(page).not.toHaveURL(/user-login/);
 return {context,page};
}
// Nur die Fenster selbst, nicht darin verschachtelte Bereiche (z. B. „Kräfteübersicht“ in der Kräfteverwaltung).
const PANELS="section[aria-label]:not(section[aria-label] section):visible";
async function nonOverlapping(page){
 const boxes=await page.locator(PANELS).evaluateAll(nodes=>nodes.map(el=>{
   const r=el.getBoundingClientRect();return {name:el.getAttribute("aria-label"),x:r.x,y:r.y,w:r.width,h:r.height};
 }));
 expect(boxes.length).toBeGreaterThan(1);
 for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
   const a=boxes[i],b=boxes[j];
   expect(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1,a.name+" / "+b.name).toBe(false);
 }
 return boxes;
}
test("Arbeitsplatz-Raster S1/S3: Auflösungen und Zoom-äquivalente CSS-Viewportgrössen @prio1",async({browser},info)=>{
 test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Testdatenbanken");
 test.setTimeout(180000);
 const admin=await login(browser,"ADMIN");
 try{
  await admin.page.goto("/user-admin");
  await admin.page.getByRole("button",{name:"Darstellung"}).click();
  await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  for(const name of ["S1 – Personal","S3 – Einsatz"]){
   const checkbox=admin.page.getByRole("group",{name,exact:true}).getByRole("checkbox",{name:"Arbeitsansicht aktivieren"});
   if(!await checkbox.isChecked()){
    await checkbox.check();
    const saved=admin.page.waitForResponse(r=>r.url().includes("/api/admin/workplaces")&&r.request().method()==="PUT");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    expect((await saved).ok()).toBe(true);
   }
  }
  for(const [role,label,mainTitle] of [["S1","S1 – Personal","Kräfteverwaltung"],["S3","S3 – Einsatz","Einsatzboard"]]){
   const group=admin.page.getByRole("group",{name:label,exact:true});
   const selected=group.getByText(mainTitle,{exact:true}).locator("..").getByRole("checkbox");
   await expect(selected).toBeEnabled();
   const save=async()=>{
    const saved=admin.page.waitForResponse(r=>r.url().includes("/api/admin/workplaces")&&r.request().method()==="PUT");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    expect((await saved).ok()).toBe(true);
   };
   await selected.click(); // Der Eintrag wechselt sofort in die Auswahlliste; uncheck() fände ihn nicht mehr.
   await save();
   const session=await login(browser,role);
   try{
    await session.page.goto("/#/arbeitsplatz/"+role);
    await expect(session.page.getByRole("region",{name:mainTitle,exact:true})).toHaveCount(0);
    await expect(session.page.locator("#areaFilter,#boardSearch")).toHaveCount(0);
    await expect(session.page.getByRole("region",{name:role+"-Aufgaben",exact:true})).toBeVisible();
   }finally{
    await session.context.close();
    await group.getByRole("checkbox",{name:mainTitle+" hinzufügen",exact:true}).click();
    await save();
   }
  }
  for(const role of ["S1","S3"]){
   const session=await login(browser,role);
   try{
    await session.page.goto("/#/arbeitsplatz/"+role);
    const main=session.page.getByRole("region",{name:role==="S1"?"Kräfteverwaltung":"Einsatzboard",exact:true});
    await expect(main).toBeVisible();
    const configButton=session.page.getByRole("button",{name:"Arbeitsansicht konfigurieren"});
    await expect(configButton).toHaveText("");
    await expect(configButton).toHaveAttribute("aria-expanded","false");
    await expect(session.page.getByRole("button",{name:"Layout speichern",exact:true})).toHaveCount(0);
    for(const name of ["PDF","Import","Lagekarte"])await expect(session.page.locator("header.einsatz-header").getByRole("button",{name,exact:true})).toHaveCount(0);
    if(role==="S3"){
      const modeSwitch=session.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
      await expect(modeSwitch).toBeVisible();
      await expect(session.page.locator("#areaFilter")).toBeVisible();
      await main.getByRole("button",{name:"Ausblenden",exact:true}).click();
      await expect(modeSwitch).toHaveCount(0);
      await expect(session.page.locator("#areaFilter,#boardSearch")).toHaveCount(0);
      await session.page.getByRole("button",{name:"Einsatzboard einblenden",exact:true}).click();
      await expect(session.page.locator("#areaFilter")).toBeVisible();
      await expect(session.page.locator("#boardSearch")).toBeVisible();
      await expect(modeSwitch).toBeVisible();
    }else{
      await expect(session.page.locator("#areaFilter,#boardSearch")).toHaveCount(0);
    }
    const modeSwitch=session.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await expect(modeSwitch).toBeVisible();
    const tasks=session.page.getByRole("region",{name:role+"-Aufgaben",exact:true});
    await tasks.getByRole("button",{name:"Maximieren",exact:true}).click();
    await expect(modeSwitch).toHaveCount(0);
    await tasks.getByRole("button",{name:"Wiederherstellen",exact:true}).click();
    await expect(modeSwitch).toBeVisible();
    const heightHandle=main.getByRole("separator",{name:/Höhe ändern$/});
    await heightHandle.press("Home");
    const savedHeight=Number(await heightHandle.getAttribute("aria-valuemin"));
    await expect(heightHandle).toHaveAttribute("aria-valuenow",String(savedHeight));
    await configButton.click();
    await expect(configButton).toHaveAttribute("aria-expanded","true");
    const title=role==="S1"?"Kräfteverwaltung":"Einsatzboard";
    await session.page.getByRole("combobox",{name:title+" Position"}).selectOption("right");
    await session.page.getByRole("combobox",{name:role+"-Aufgaben Position"}).selectOption("full");
    const separator=session.page.getByRole("separator",{name:"Spaltenbreite ändern"});
    await separator.press("Home");
    const saved=session.page.waitForResponse(r=>r.url().includes("/layout")&&r.request().method()==="PUT");
    await session.page.getByRole("button",{name:"Layout speichern",exact:true}).click();
    expect((await saved).ok()).toBe(true);
    await expect(configButton).toHaveAttribute("aria-expanded","false");
    await expect(session.page.getByRole("button",{name:"Layout speichern",exact:true})).toHaveCount(0);
    await session.page.reload();
    await expect(main.getByRole("separator",{name:/Höhe ändern$/})).toHaveAttribute("aria-valuenow",String(savedHeight));
    await session.page.getByRole("button",{name:"Arbeitsansicht konfigurieren"}).click();
    await expect(session.page.getByRole("combobox",{name:title+" Position"})).toHaveValue("right");
    await expect(session.page.getByRole("combobox",{name:role+"-Aufgaben Position"})).toHaveValue("full");
    await expect(separator).toHaveAttribute("aria-valuenow","30");
    const reset=session.page.waitForResponse(r=>r.url().includes("/layout")&&r.request().method()==="PUT");
    await session.page.getByRole("button",{name:"Standardlayout wiederherstellen"}).click();
    expect((await reset).ok()).toBe(true);
    for(const [w,h] of [[1440,900],[1920,1080]])for(const zoom of [1,.9]){
     await session.page.setViewportSize({width:Math.round(w/zoom),height:Math.round(h/zoom)});
     const boxes=await nonOverlapping(session.page);
     await info.attach(role+"-"+w+"-"+zoom+"-boxes",{body:JSON.stringify(boxes),contentType:"application/json"});
     const panels=session.page.locator(PANELS);
     for(const panel of await panels.all()){
      const handle=panel.getByRole("separator",{name:/Höhe ändern$/});
      if(await handle.count()){const old=(await panel.boundingBox()).height;await handle.press("ArrowDown");await expect.poll(async()=> (await panel.boundingBox()).height).toBe(Math.round(Math.min(Math.max(1200,old),old+50)));await nonOverlapping(session.page);}
      for(const name of ["Maximieren","Ausblenden"]){const button=panel.getByRole("button",{name,exact:true});const box=await button.boundingBox();expect(box.width).toBeLessThanOrEqual(28);expect(box.height).toBeLessThanOrEqual(28);}
     }
     await main.getByRole("button",{name:"Maximieren",exact:true}).click();
     await expect(panels).toHaveCount(1);
     await expect(main.getByRole("separator",{name:/Höhe ändern$/})).toHaveCount(0);
     await main.getByRole("button",{name:"Wiederherstellen",exact:true}).click();
     await info.attach(role+"-"+w+"-"+zoom,{body:await session.page.screenshot(),contentType:"image/png"});
    }
   }finally{await session.context.close();}
  }
 }finally{await admin.context.close();}
});
