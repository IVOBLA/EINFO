import {test,expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {asRole} from "../support/helpers.mjs";

test("LLM- und Prompt-Konfiguration bleibt bei ausgeschaltetem Chatbot nutzbar",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const task="/api/llm/task-config",prompt="/api/llm/prompt-templates/chat_system_prompt.txt";
  let oldModel,oldPrompt;
  try{
    const config=await admin.api.get("/api/admin/llm-tasks");
    expect(config.ok()).toBeTruthy();
    oldModel=(await config.json()).tasks.chat.model;
    expect((await s2.api.get("/api/admin/llm-tasks")).status()).toBe(403);
    expect((await s2.api.post(task,{data:{taskType:"chat",updates:{model:"forbidden"}}})).status()).toBe(403);
    expect((await admin.api.post(task,{data:{taskType:"chat",updates:{model:"ci-model:latest"}}})).ok()).toBeTruthy();
    const changed=await admin.api.get("/api/admin/llm-tasks");
    expect((await changed.json()).tasks.chat.model).toBe("ci-model:latest");
    const response=await admin.api.get(prompt);
    expect(response.ok()).toBeTruthy();
    oldPrompt=(await response.json()).content;
    expect((await s2.api.put(prompt,{data:{content:"forbidden"}})).status()).toBe(403);
    expect((await admin.api.put(prompt,{data:{content:"CI Prompt"}})).ok()).toBeTruthy();
    expect((await (await admin.api.get(prompt)).json()).content).toBe("CI Prompt");
  }finally{
    if(oldModel!==undefined)expect((await admin.api.post(task,{data:{taskType:"chat",updates:{model:oldModel}}})).ok()).toBeTruthy();
    if(oldPrompt!==undefined)expect((await admin.api.put(prompt,{data:{content:oldPrompt}})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Session policy round-trips with revision, validation and Admin role restriction",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const url="/api/user/session-policy";
  let original;
  try{
    const initial=await admin.api.get(url);
    expect(initial.ok()).toBeTruthy();
    original=(await initial.json()).config;
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{...original,idleMinutes:0}})).status()).toBe(400);
    const response=await admin.api.put(url,{data:{...original,idleMinutes:original.idleMinutes+1,sweepSeconds:30}});
    expect(response.ok()).toBeTruthy();
    const updated=(await response.json()).config;
    expect(updated.revision).toBe(original.revision+1);
    expect((await admin.api.put(url,{data:original})).status()).toBe(409);
    expect((await (await admin.api.get(url)).json()).config).toEqual(updated);
    const me=(await (await s2.api.get("/api/user/me")).json()).session;
    expect(Math.abs(me.idleTimeoutMs-updated.idleMinutes*60000)).toBeLessThan(100);
  }finally{
    if(original){
      const current=(await (await admin.api.get(url)).json()).config;
      expect((await admin.api.put(url,{data:{...original,revision:current.revision}})).ok()).toBeTruthy();
    }
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Textbausteine aus Config: Admin ändert, S2 liest, fehlerhafte Eingaben bleiben wirkungslos",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/thesaurus";
  let original;
  try{
    const first=await admin.api.get(url);
    expect(first.ok()).toBeTruthy();original=await first.json();
    expect(original.entries.some(e=>e.kurz==="TLF")).toBeTruthy();
    expect((await s2.api.put(url,{data:{entries:[]}})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{entries:[{kurz:"",text:"CI"}]}})).status()).toBe(400);
    const changed={entries:[...original.entries,{kurz:"CI-EINFO",text:"CI Textbaustein"}]};
    expect((await admin.api.put(url,{data:changed})).ok()).toBeTruthy();
    expect(await (await s2.api.get(url)).json()).toEqual(changed);
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Eingabe & Sprache"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    const index=changed.entries.length+1;
    await admin.page.getByRole("button",{name:"Textbaustein hinzufügen"}).click();
    await admin.page.getByRole("textbox",{name:"Kürzel "+index,exact:true}).fill("CI-ADMIN");
    await admin.page.getByRole("textbox",{name:"Langtext "+index,exact:true}).fill("Im Adminpanel angelegt");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await s2.api.get(url)).json()).entries.some(e=>e.kurz==="CI-ADMIN"&&e.text==="Im Adminpanel angelegt")).toBeTruthy();

  }finally{
    if(original)expect((await admin.api.put(url,{data:original})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Dateiablage: SQL-Referenzen, Rollen, Umbenennung und Download",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const s2=await asRole(browser,"S2"),s3=await asRole(browser,"S3"),url="/api/files";
  const folder="CI-Dateien-"+Date.now();
  try{
    expect((await s2.api.post(url+"/folder",{data:{path:"",name:folder,access:{others:"none",roles:{S2:"write"}}}})).ok()).toBeTruthy();
    const upload=await s2.api.post(url+"/upload?path="+encodeURIComponent(folder),{multipart:{files:{name:"A.txt",mimeType:"text/plain",buffer:Buffer.from("CI Inhalt")}}});
    expect(upload.ok()).toBeTruthy();
    const old=folder+"/A.txt",next=folder+"/B.txt";
    expect((await s3.api.get(url+"/download?path="+encodeURIComponent(old))).status()).toBe(403);
    expect((await s2.api.post(url+"/rename",{data:{path:old,name:"B.txt"}})).ok()).toBeTruthy();
    expect(await (await s2.api.get(url+"/download?path="+encodeURIComponent(next))).text()).toBe("CI Inhalt");
    expect((await s2.api.get(url+"/download?path="+encodeURIComponent(old))).status()).toBe(404);
  }finally{
    await s2.api.delete(url+"?path="+encodeURIComponent(folder+"/A.txt"));
    await s2.api.delete(url+"?path="+encodeURIComponent(folder+"/B.txt"));
    await s2.api.delete(url+"?path="+encodeURIComponent(folder));
    await Promise.all([s2.close(),s3.close()]);
  }
});

test("Automatischer Mailabruf ist Admin-konfigurierbar, Secrets bleiben verborgen",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/mail/inbox";
  let original;
  try{
    const initial=await admin.api.get(url);expect(initial.ok()).toBeTruthy();original=(await initial.json()).config;
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{...original,pollSeconds:0}})).status()).toBe(400);
    const response=await admin.api.put(url,{data:{...original,pollSeconds:90,allowedFrom:["ci@example.invalid"],imap:{...original.imap,pass:"CI-SECRET"}}});
    expect(response.ok()).toBeTruthy();const changed=(await response.json()).config;
    expect(changed.pollSeconds).toBe(90);expect(changed.imap.passwordSet).toBe(true);
    expect(JSON.stringify(changed)).not.toContain("CI-SECRET");
    expect((await (await admin.api.get(url)).json()).config).toEqual(changed);
  }finally{
    if(original)expect((await admin.api.put(url,{data:{...original,imap:{...original.imap,clearPassword:!original.imap.passwordSet}}})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Einsatzparameter im Adminpanel ändern und fachlich sofort anwenden",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/operational-policy";
  let original;
  try{
    original=(await (await admin.api.get(url)).json()).config;
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{...original,nearbyMinKm:501}})).status()).toBe(400);
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    await admin.page.getByRole("spinbutton",{name:"Standard-Aufgabenfrist (Minuten)"}).fill("25");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await admin.api.get(url)).json()).config.taskDueMinutes).toBe(25);
    const taskConfig=await s2.api.get("/api/aufgaben/config?role=S2");
    expect(taskConfig.ok()).toBeTruthy();
    expect((await taskConfig.json()).defaultDueOffsetMinutes).toBe(25);
  }finally{
    if(original)expect((await admin.api.put(url,{data:original})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Stammdaten im Adminpanel bearbeiten und ohne Dateibearbeitung verwenden",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/catalogs/incidentTypes";
  let original;
  try{
    original=await (await admin.api.get(url)).json();
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    const add=admin.page.getByRole("button",{name:"Eintrag hinzufügen – Einsatzarten",exact:true});
    await add.click();
    await admin.page.getByRole("textbox",{name:"Einsatzarten "+(original.items.length+1),exact:true}).fill("CI-Admin-Stammdaten");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await s2.api.get("/api/types")).json()).includes("CI-Admin-Stammdaten")).toBe(true);
    expect((await admin.api.put(url,{data:original})).status()).toBe(409);
  }finally{
    if(original){
      const current=await (await admin.api.get(url)).json();
      expect((await admin.api.put(url,{data:{revision:current.revision,items:original.items}})).ok()).toBeTruthy();
    }
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Fahrzeugstammdaten im Adminpanel werden sofort im Einsatzboard verwendet",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/catalogs/unitTemplates";
  let original;
  const catalogOptions=(snapshot,data)=>({data,...(snapshot.operationalScope?{headers:{"X-EINFO-Operational-Scope":JSON.stringify(snapshot.operationalScope)}}:{})});
  try{
    original=await (await admin.api.get(url)).json();
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    await admin.page.getByRole("button",{name:"Eintrag hinzufügen – Fahrzeugstammdaten",exact:true}).click();
    const n=original.items.length+1;
    await admin.page.getByRole("textbox",{name:"Fahrzeug-ID "+n,exact:true}).fill("CI-ADMIN-VEH");
    await admin.page.getByRole("textbox",{name:"Fahrzeugbezeichnung "+n,exact:true}).fill("CI-Fahrzeug");
    await admin.page.getByRole("textbox",{name:"Feuerwehr "+n,exact:true}).fill("FF CI");
    await admin.page.getByRole("spinbutton",{name:"Mannschaftsstärke "+n,exact:true}).fill("5");
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await s2.api.get("/api/vehicles")).json()).find(v=>v.id==="CI-ADMIN-VEH")?.mannschaft).toBe(5);
    if(original.operationalScope)expect((await admin.api.put(url,{data:original})).status()).toBe(428);
    expect((await admin.api.put(url,catalogOptions(original,original))).status()).toBe(409);
    // An authenticated browser cannot retrieve the service-only vehicle catalog.
    expect((await admin.api.get("/api/internal/wms-unit-templates")).status()).toBe(401);
  }finally{
    if(original){
      const current=await (await admin.api.get(url)).json();
      const reset=await admin.api.put(url,catalogOptions(current,{revision:current.revision,items:original.items}));
      expect(reset.ok(),await reset.text()).toBeTruthy();
    }
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Gelernte Filtergewichte werden im Config-Store gelesen und nur durch Admin zurückgesetzt",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2");
  const base="/api/admin/filtering-rules";
  try{
    expect((await s2.api.get(base+"/learned")).status()).toBe(403);
    expect((await s2.api.post(base+"/reset-learned",{data:{confirmReset:true}})).status()).toBe(403);
    expect((await admin.api.get(base+"/learned")).ok()).toBeTruthy();
    expect((await admin.api.post(base+"/reset-learned",{data:{confirmReset:false}})).status()).toBe(400);
    expect((await admin.api.post(base+"/reset-learned",{data:{confirmReset:true}})).ok()).toBeTruthy();
    const learned=await (await admin.api.get(base+"/learned")).json();
    expect(learned.learned_weights.protocol_factors["Offene Fragen"].current_weight).toBe(1.2);
    const status=await (await admin.api.get(base+"/status")).json();
    expect(status.learned.last_updated).toBe(learned.last_updated);
  }finally{await Promise.all([admin.close(),s2.close()]);}
});

test("KI-Kontextparameter sind ohne laufenden Chatbot im Adminpanel konfigurierbar",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/chatbot-behavior";
  let original;
  try{
    const response=await admin.api.get(url);
    expect(response.ok()).toBeTruthy();original=(await response.json()).config;
    expect((await s2.api.get(url)).status()).toBe(403);
    expect((await s2.api.put(url,{data:original})).status()).toBe(403);
    expect((await admin.api.put(url,{data:{...original,ragTopK:0}})).status()).toBe(400);
    const change={...original,ragTopK:original.ragTopK===7?8:7};
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"KI & Chatbot"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    const field=admin.page.getByRole("spinbutton",{name:"RAG: maximale Trefferzahl",exact:true});
    await expect(field).toHaveValue(String(original.ragTopK));
    await field.fill(String(change.ragTopK));
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await admin.api.get(url)).json()).config).toEqual(change);
    await admin.page.getByRole("button",{name:"Einsatzdaten & Import"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click(); // Abschnitte sind standardmäßig eingeklappt
    await expect(admin.page.getByRole("heading",{name:"Kontakte verwalten"})).toBeVisible();
  }finally{
    if(original)expect((await admin.api.put(url,{data:original})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});

test("Mail-Auswerteregeln lassen sich vor der zentralen Speicherung prüfen",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),url="/api/admin/mail/rules";
  let original;
  try{
    const initial=await admin.api.get(url);
    expect(initial.ok()).toBeTruthy();
    original=await initial.json();
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"E-Mail",exact:true}).click();
    const sectionButton=admin.page.getByRole("button",{name:"Auswerteregeln (Relevanz eingehender Mails)",exact:true});
    await expect(sectionButton).toHaveAttribute("title",/Mindestpunktzahl/);
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
    const next=original.rules.length+1;
    await admin.page.getByRole("button",{name:"Eintrag hinzufügen – Auswerteregeln"}).click();
    await admin.page.getByRole("textbox",{name:`Regelname ${next}`,exact:true}).fill("CI Eindeutige Mailprobe");
    const pattern=admin.page.getByRole("textbox",{name:`Muster ${next}`,exact:true});
    await pattern.fill("[");
    await expect(pattern).toHaveAttribute("aria-invalid","true");
    await pattern.fill("^CI-MAILREGEL-TEST$");
    await admin.page.getByRole("spinbutton",{name:`Gewicht ${next}`,exact:true}).fill("10");
    await admin.page.getByRole("spinbutton",{name:"Mindestpunktzahl"}).fill("10");
    await admin.page.getByRole("textbox",{name:"Probe Absender"}).fill("ci@example.invalid");
    await admin.page.getByRole("textbox",{name:"Probe Betreff"}).fill("ci-mailregel-test");
    await admin.page.getByRole("button",{name:"Prüfen",exact:true}).click();
    const result=admin.page.locator("output").filter({hasText:"Punktzahl"});
    await expect(result).toHaveText(/Relevant.*Punktzahl 10.*CI Eindeutige Mailprobe/);
    expect((await (await admin.api.get(url)).json()).revision).toBe(original.revision);
    await admin.page.getByRole("textbox",{name:"Probe Betreff"}).fill("Stichwort fehlt");
    await admin.page.getByRole("button",{name:"Prüfen",exact:true}).click();
    await expect(result).toHaveText(/Nicht relevant.*Punktzahl 0/);
    await admin.page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true}).click();
    await expect.poll(async()=> (await (await admin.api.get(url)).json()).revision).toBe(original.revision+1);
    const saved=await (await admin.api.get(url)).json();
    expect(saved.minScore).toBe(10);
    expect(saved.rules.at(-1)).toEqual({name:"CI Eindeutige Mailprobe",patterns:["^CI-MAILREGEL-TEST$"],fields:["subject"],weight:10});
  }finally{
    try{
      if(original){
        const current=await (await admin.api.get(url)).json();
        if(current.revision!==original.revision)
          expect((await admin.api.put(url,{data:{...original,revision:current.revision}})).ok()).toBeTruthy();
      }
    }finally{await admin.close();}
  }
});

test("Anzeige-Rollen: unzulässige Kombinationen sind gesperrt, zulässige Rollen speicherbar",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),url="/api/user/roles",name="LAGE-TV-CI-"+Date.now();
  const page=admin.page;
  try{
    await page.goto("/user-admin");
    await page.getByRole("button",{name:"Zugang & Benutzer"}).click();
    await page.getByRole("button",{name:"Alle aufklappen"}).click();
    await expect(page.getByRole("checkbox",{name:"Anzeige-Bildschirm S2",exact:true})).toBeDisabled();
    await expect(page.getByRole("checkbox",{name:"Anzeige-Bildschirm Admin",exact:true})).toBeDisabled();
    await page.getByPlaceholder("Rolle hinzufügen").fill(name);
    await page.getByPlaceholder("Rolle hinzufügen").press("Enter");
    const row=page.getByRole("row").filter({has:page.getByRole("cell",{name,exact:true})});
    const board=row.locator("select").first();
    const display=row.getByRole("checkbox",{name:"Anzeige-Bildschirm "+name,exact:true});
    await board.selectOption("edit");
    await expect(display).toBeDisabled();
    await board.selectOption("view");
    await expect(display).toBeEnabled();
    await display.check();
    await expect(board.locator("option[value=edit]")).toBeDisabled();
    await expect(board).toHaveValue("view");
    // A server-side validation failure (e.g. stale draft) must keep the draft
    // and display the concrete reason, rather than a technical error code.
    const save=page.getByRole("toolbar",{name:"Speichern"}).getByRole("button",{name:"Speichern",exact:true});
    const detail="Anzeige-Rolle darf keine Schreibrechte haben";
    await page.route("**/api/user/roles",async route=>{
      if(route.request().method()==="PUT")await route.fulfill({status:400,json:{error:"roles_write_failed",detail}});
      else await route.continue();
    });
    await save.click();
    await expect(page.getByText("Nicht gespeichert – Rollen & Rechte: "+detail,{exact:true})).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(display).toBeChecked();
    await page.unroute("**/api/user/roles");
    await save.click();
    await expect.poll(async()=> (await (await admin.api.get(url)).json()).roles.find(r=>r.id===name)?.passiveDisplay).toBe(true);
    // Die API kann bereits gespeichert haben, bevor der Toolbar-Entwurf bereinigt
    // ist. Erst nach der GUI-Bestätigung neu laden (beforeunload-Schutz).
    await expect(page.getByRole("toolbar",{name:"Speichern"}).getByText("Gespeichert (1 Abschnitt).",{exact:true})).toBeVisible();
    await expect(save).toBeDisabled();
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("button",{name:"Alle aufklappen"}).click();
    await expect(page.getByRole("checkbox",{name:"Anzeige-Bildschirm "+name,exact:true})).toBeChecked();
    await page.getByRole("checkbox",{name:"Anzeige-Bildschirm "+name,exact:true}).uncheck();
    await expect(page.getByRole("row").filter({has:page.getByRole("cell",{name,exact:true})}).locator("select").first().locator("option[value=edit]")).toBeEnabled();
    await page.locator("#admin-sec-roles span.inline-flex").filter({hasText:name}).getByTitle("Rolle entfernen").click();
    await save.click();
    await expect.poll(async()=> (await (await admin.api.get(url)).json()).roles.some(r=>r.id===name)).toBe(false);
  }finally{
    await admin.close();
  }
});

test("KI-Einstellungen exportieren, prüfen und ausgewählte Abschnitte importieren",async({browser})=>{
  test.skip(process.env.E2E_CI_CONTACTS_DB!=="1"||process.env.E2E_NO_SERVER==="1","Nur isolierte Test-Datenbanken");
  const admin=await asRole(browser,"ADMIN"),s2=await asRole(browser,"S2"),url="/api/admin/chatbot-behavior";
  const open=async()=>{
    await admin.page.goto("/user-admin");
    await admin.page.getByRole("button",{name:"KI & Chatbot"}).click();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
  };
  let original;
  try{
    original=(await (await admin.api.get(url)).json()).config;
    expect((await s2.api.get("/api/admin/ai-settings/export")).status()).toBe(403);
    await open();
    const [download]=await Promise.all([admin.page.waitForEvent("download"),admin.page.getByRole("button",{name:"Alle Einstellungen exportieren"}).click()]);
    expect(download.suggestedFilename()).toMatch(/^ESAS-KI-Einstellungen_.*\.json$/);
    const file=JSON.parse(await readFile(await download.path(),"utf8"));
    const ragTopK=original.ragTopK===7?8:7;
    file.sections.chatbotBehavior.ragTopK=ragTopK;
    file.sections.aiMemoryLearning.enabled=!file.sections.aiMemoryLearning.enabled;
    file.sections.worker.intervalMs=1;
    await admin.page.getByLabel("Datei importieren").setInputFiles({name:"ki.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))});
    const behavior=admin.page.getByRole("checkbox",{name:/^KI-Kontextparameter 1 Änderung/}),learning=admin.page.getByRole("checkbox",{name:/^Lernen aus Rückmeldungen \(Schalter\) 1 Änderung/});
    await expect(behavior).toBeChecked();
    await expect(admin.page.getByRole("checkbox",{name:/^Worker-Intervall nicht übernehmbar/})).toBeDisabled();
    await expect(admin.page.getByRole("checkbox",{name:/^KI-Modelle und Parameter je Aufgabe unverändert/})).toBeDisabled();
    await learning.uncheck();
    expect((await (await admin.api.get(url)).json()).config).toEqual(original);
    // asRole lehnt unerwartete Rückfragen ab; hier ist genau diese eine erwartet.
    admin.page.removeAllListeners("dialog");
    admin.page.on("dialog",dialog=>/^Diese Einstellungen überschreiben\?\n\n– KI-Kontextparameter\n\n/.test(dialog.message())?dialog.accept():dialog.dismiss());
    await admin.page.getByRole("button",{name:"Ausgewählte Einstellungen übernehmen"}).click();
    // Die Seite lädt neu, der Abschnitt ist offen und die Panels zeigen den importierten Stand.
    await expect(admin.page.getByText("Übernommen: KI-Kontextparameter.")).toBeVisible();
    await admin.page.getByRole("button",{name:"Alle aufklappen"}).click();
    await expect(admin.page.getByRole("spinbutton",{name:"RAG: maximale Trefferzahl",exact:true})).toHaveValue(String(ragTopK));
    expect((await (await admin.api.get(url)).json()).config).toEqual({...original,ragTopK});
  }finally{
    if(original)expect((await admin.api.put(url,{data:original})).ok()).toBeTruthy();
    await Promise.all([admin.close(),s2.close()]);
  }
});
