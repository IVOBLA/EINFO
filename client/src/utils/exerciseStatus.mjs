// Übungssteuerung im Adminpanel: übersetzt die Antwort von GET /api/sim/status in Anzeige und erlaubte Schaltflächen.
const minuten=n=>`${Math.max(0,Math.round(Number(n)||0))} min`;
const GEFAHR={offen:"offen",entspannt:"entspannt"};

/** @returns {{state:string,label:string,hint:string,active:boolean,title:string,time:string,hazards:string[],log:string[]}} */
export function exerciseView(data){
  const leer={active:false,title:"",time:"",hazards:[],log:[]};
  if(!data)return {...leer,state:"loading",label:"Wird geladen …",hint:""};
  if(data.chatbotOffline)return {...leer,state:"offline",label:"Chatbot gestoppt",hint:"Zuerst oben unter „Chatbot & Worker“ den Chatbot starten."};
  if(data.ok===false||!data.simulation)return {...leer,state:"error",label:"Stand nicht verfügbar",hint:data.error||"Der Chatbot liefert den Stand der Übung derzeit nicht."};
  const s=data.simulation,basis={active:s.scenarioActive===true,title:s.scenarioTitle||"",
    time:s.scenarioId?minuten(s.elapsedMinutes)+(s.durationMinutes!=null?` von ${minuten(s.durationMinutes)}`:""):"",
    hazards:(s.gefahren??[]).map(g=>`${g.titel}: ${GEFAHR[g.status]??g.status}${g.stufe?`, Eskalationsstufe ${g.stufe}`:""}`),
    log:(s.verlauf??[]).slice(-8).reverse().map(v=>`Minute ${v.minute}: ${v.text}`)};
  if(!basis.active)return {...basis,state:s.scenarioId?"finished":"idle",label:s.scenarioId?"Beendet":"Keine Übung gestartet",hint:""};
  if(s.paused)return {...basis,state:"paused",label:"Angehalten",hint:"Die Übungszeit steht, bis „Fortsetzen“ gewählt wird."};
  if(s.waitingForRoles)return {...basis,state:"waiting",label:"Pausiert – keine Stabsstelle angemeldet",
    hint:"Die Übung läuft weiter, sobald LtStb, LtStbStv oder S1 bis S6 angemeldet ist. Meldestelle und Admin allein genügen nicht."};
  return {...basis,state:"running",label:"Läuft",hint:""};
}
/** Szenarien für die Auswahl: startbar sind nur Vorlagen mit Drehbuch. */
export const exerciseChoices=rows=>(rows??[]).map(({template:t})=>({id:t.id,startable:!!t.drehbuch,
  label:`${t.title||t.id}${t.duration_minutes?` (${t.duration_minutes} min)`:""}${t.drehbuch?"":" – ohne Drehbuch, nicht startbar"}`}));
