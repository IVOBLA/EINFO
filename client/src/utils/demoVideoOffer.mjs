// Videoauswahl im Demomodus: genau ein Angebot je Anmeldung.
// Die Anmeldung legt das Angebot an, die erste Seite danach löst es ein. localStorage
// gilt wie das Sitzungs-Cookie für alle Tabs und Fenster des Browsers; sessionStorage
// wäre in jedem neuen Tab leer und würde die Auswahl dort erneut öffnen.
export const DEMO_VIDEO_OFFER_KEY="einfo.demoVideos.offer";

const browserStorage=()=>globalThis.localStorage;

export function armDemoVideoOffer(getStorage=browserStorage){
  try{getStorage().setItem(DEMO_VIDEO_OFFER_KEY,"1");}catch{/* Ohne Speicher kein Angebot. */}
}

// Nach der Anmeldung folgt meist ein Seitenwechsel. Bei langsamem Netz lebt die alte Seite
// noch kurz weiter; sie darf das Angebot nicht einlösen, sonst fehlt es auf der Zielseite.
let leavingPage=false;
export function keepDemoVideoOfferForNextPage(){leavingPage=true;}

// Liefert true höchstens einmal je Anmeldung. Kann der Speicher das Einlösen nicht
// festhalten, gibt es kein Angebot, damit das Fenster nicht mehrfach erscheint.
export function takeDemoVideoOffer(getStorage=browserStorage){
  if(leavingPage)return false;
  try{
    const storage=getStorage();
    if(storage.getItem(DEMO_VIDEO_OFFER_KEY)!=="1")return false;
    storage.removeItem(DEMO_VIDEO_OFFER_KEY);
    return true;
  }catch{return false;}
}
