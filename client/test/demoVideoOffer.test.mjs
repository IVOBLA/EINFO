import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {armDemoVideoOffer,takeDemoVideoOffer} from "../src/utils/demoVideoOffer.mjs";

const memoryStorage=()=>{
  const data=new Map();
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
};

test("Videoauswahl nur einmal je Anmeldung, auch über mehrere Tabs",()=>{
  const shared=memoryStorage(),tab=()=>shared;
  assert.equal(takeDemoVideoOffer(tab),false,"ohne Anmeldung kein Angebot");
  armDemoVideoOffer(tab);
  assert.equal(takeDemoVideoOffer(tab),true);
  assert.equal(takeDemoVideoOffer(tab),false,"Neuladen oder zweiter Tab");
  armDemoVideoOffer(tab);
  assert.equal(takeDemoVideoOffer(tab),true,"neue Anmeldung");
});

test("Gesperrter Speicher führt nie zu wiederholter Anzeige",()=>{
  const blocked=()=>{throw new Error("SecurityError");};
  assert.doesNotThrow(()=>armDemoVideoOffer(blocked));
  assert.equal(takeDemoVideoOffer(blocked),false);
  const readOnly={getItem:()=>"1",removeItem(){throw new Error("ReadOnly");}};
  assert.equal(takeDemoVideoOffer(()=>readOnly),false);
});

test("Seitenwechsel nach der Anmeldung lässt das Angebot für die Zielseite stehen",async()=>{
  const shared=memoryStorage();
  // Eigene Modulinstanz je Seite, wie im Browser.
  const oldPage=await import("../src/utils/demoVideoOffer.mjs?seite=alt");
  oldPage.armDemoVideoOffer(()=>shared);
  oldPage.keepDemoVideoOfferForNextPage();
  assert.equal(oldPage.takeDemoVideoOffer(()=>shared),false);
  assert.equal(takeDemoVideoOffer(()=>shared),true);
});

test("Beide Einstiege bieten auf der Statusseite keine Videos an",async()=>{
  const entry=name=>readFile(new URL("../src/"+name,import.meta.url),"utf8");
  assert.match(await entry("AufgMain.jsx"),/offerVideos=\{path!=="\/status"\}/);
  assert.match(await entry("main.jsx"),/<StatusPage \/>, \{ offerVideos: false \}/);
});
