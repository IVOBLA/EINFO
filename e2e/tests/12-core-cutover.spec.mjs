import {test,expect} from "@playwright/test";
import {randomUUID} from "node:crypto";
import {asRole,createProtocolUI,fuelleUndSpeichereProtokoll,listProtocols,neueAufgabeUI,
  aufgabeWeiterschaltenUI,listAufgaben,uniq} from "../support/helpers.mjs";

test.skip(process.env.E2E_CORE_SQL!=="1","SQL Core browser fixture only");
const header="x-einfo-operational-scope";
const context=async api=>{
  const res=await api.get("/api/operational/status");
  expect(res.ok(),await res.text()).toBeTruthy();
  const scope=JSON.parse(res.headers()[header]);
  expect(scope.id).toBeTruthy();
  return scope;
};
const scoped=scope=>({[header]:JSON.stringify(scope)});
const ok=async r=>{expect(r.ok(),await r.text()).toBeTruthy();return r.json();};

test("SQL Meldestelle: Speichern/Neu, Folgeauftrag und sichtbare Aufgaben @prio1",async({browser})=>{
  const s=await asRole(browser,"S2");
  try{
    const scope=await context(s.api);
    const one=await createProtocolUI(s.page,{infoTyp:"Lagemeldung",saveNew:true});
    expect(one.ok,JSON.stringify(one)).toBe(true);
    const two=await fuelleUndSpeichereProtokoll(s.page,{infoTyp:"Lagemeldung"});
    expect(two.ok,JSON.stringify(two)).toBe(true);expect(two.nr).toBe(one.nr+1);
    const list=await listProtocols(s.api);
    for(const entry of [one,two]){
      const stored=list.find(x=>x.nr===entry.nr);
      expect(stored.information).toBe(entry.information);
      expect(stored.revision).toBeGreaterThanOrEqual(0);
      await expect.poll(async()=> (await listAufgaben(s.api,"S2")).some(t=>Number(t.meta?.protoNr)===entry.nr)).toBe(true);
    }
    const title=uniq("SQL Aufgabentest");
    await neueAufgabeUI(s.page,{title});
    const initial=(await listAufgaben(s.api,"S2")).find(x=>x.title===title);
    expect(initial).toBeTruthy();
    await aufgabeWeiterschaltenUI(s.page,title,"Erledigt");
    const final=(await listAufgaben(s.api,"S2")).find(x=>x.id===initial.id);
    expect(final.status).toBe("Erledigt");
    expect(final.revision).toBeGreaterThan(initial.revision);
    expect(await context(s.api)).toEqual(scope);
    expect(s.problems).toEqual([]);
  }finally{await s.close();}
});
test("SQL Board: sichtbare Änderung über zweite Sitzung und Revisionskonflikt @prio1",async({browser})=>{
  const s=await asRole(browser,"S2");
  const second=await asRole(browser,"S2");
  try{
    const scope=await context(s.api);
    const boardLoaded=second.page.waitForResponse(r=>new URL(r.url()).pathname==="/api/board"&&r.ok());
    await second.page.goto("/");
    await boardLoaded;
    await expect(second.page.locator("section h2").filter({hasText:"In Bearbeitung"})).toBeVisible();
    const mode=second.page.getByRole("switch",{name:"Ansicht Stab / BAWZ"});
    await expect(mode).toHaveAttribute("aria-checked","false");
    await mode.click();
    await expect(mode).toHaveAttribute("aria-checked","true");
    const title=uniq("SQL-Einsatz");
    const {card}=await ok(await s.api.post("/api/cards",{headers:scoped(scope),data:{title,columnId:"in-bearbeitung"}}));
    expect(card.revision).toBeGreaterThanOrEqual(0);
    const tile=second.page.locator("li").filter({has:second.page.getByText(title,{exact:true})});
    await expect(tile).toBeVisible({timeout:20000});
    const {vehicle}=await ok(await s.api.post("/api/vehicles",{headers:scoped(scope),data:{ort:title,label:"Test",mannschaft:3}}));
    await ok(await s.api.post("/api/cards/"+card.id+"/assign",{headers:scoped(scope),data:{vehicleId:vehicle.id,revision:card.revision}}));
    await expect(tile.getByTitle("Personalzahl bearbeiten")).toContainText("3",{timeout:20000});
    const conflict=await s.api.patch("/api/cards/"+card.id,{headers:scoped(scope),data:{title:"Veralteter Titel",revision:card.revision}});
    expect(conflict.status()).toBe(409);
    await expect(tile).toBeVisible();
    expect(second.problems).toEqual([]);
  }finally{await Promise.all([s.close(),second.close()]);}
});
test("SQL Lifecycle: Start/Ende, ETB-Grenze und Altaufträge @prio1",async({browser})=>{
  const lt=await asRole(browser,"LTSTB");
  try{
    const before=await context(lt.api),generation=randomUUID();
    const started=await ok(await lt.api.post("/api/protocol/stab/hochfahren",{headers:{...scoped(before),"X-EINFO-Lifecycle-Request":generation},
      data:{einsatztitel:"SQL Browserübung",exercise:true}}));
    expect(started.generation).toBe(generation);
    const current=await context(lt.api);
    expect(current.generation).toBe(generation);
    expect((await ok(await lt.api.get("/api/protokolle/etb/access"))).canEdit).toBe(true);
    const stale=await lt.api.post("/api/cards",{headers:scoped(before),data:{title:"veralteter Auftrag"}});
    expect(stale.status()).toBe(409);
    await ok(await lt.api.post("/api/protocol/einsatz/beenden",{headers:scoped(current)}));
    const state=await ok(await lt.api.get("/api/operational/status"));
    expect(state.active).toBe(false);
    const access=await ok(await lt.api.get("/api/protokolle/etb/access"));
    expect(access.canEdit).toBe(false);
  }finally{await lt.close();}
});
