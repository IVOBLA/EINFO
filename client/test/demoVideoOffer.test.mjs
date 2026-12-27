import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {DEMO_VIDEO_OFFER_KEY,armDemoVideoOffer,takeDemoVideoOffer} from "../src/utils/demoVideoOffer.mjs";

const memoryStorage=()=>{
  const data=new Map();
  return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};
};

test("Videoauswahl nur einmal je Anmeldung und nur im Tab der Anmeldung",()=>{
  // sessionStorage: ein eigener Speicher je Tab.
  const loginTab=memoryStorage(),otherTab=memoryStorage(),tab=()=>loginTab;
  assert.equal(takeDemoVideoOffer(tab),false,"ohne Anmeldung kein Angebot");
  armDemoVideoOffer(tab);
  assert.equal(takeDemoVideoOffer(()=>otherTab),false,"anderer Tab");
  assert.equal(takeDemoVideoOffer(tab),true);
  assert.equal(takeDemoVideoOffer(tab),false,"Neuladen");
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

test("Standardspeicher ist der Tab der Anmeldung, nicht der ganze Browser",()=>{
  const session=memoryStorage(),local=memoryStorage();
  const saved=["sessionStorage","localStorage"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
  try{
    Object.defineProperty(globalThis,"sessionStorage",{value:session,configurable:true});
    Object.defineProperty(globalThis,"localStorage",{value:local,configurable:true});
    armDemoVideoOffer();
    assert.equal(local.getItem(DEMO_VIDEO_OFFER_KEY),null);
    assert.equal(session.getItem(DEMO_VIDEO_OFFER_KEY),"1");
  }finally{for(const [k,d] of saved){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];}}
});

test("Beide Einstiege bieten auf der Statusseite keine Videos an",async()=>{
  const entry=name=>readFile(new URL("../src/"+name,import.meta.url),"utf8");
  assert.match(await entry("AufgMain.jsx"),/offerVideos=\{path!=="\/status"\}/);
  assert.match(await entry("main.jsx"),/<StatusPage \/>, \{ offerVideos: false \}/);
});
