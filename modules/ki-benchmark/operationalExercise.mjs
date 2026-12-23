// Vollständig erfundene Übungslage in drei Größen (S, M, L). Orte, Personen und Einrichtungen existieren nicht.
// Verwendet vom Benchmark („Lagefragen · mit Einsatzdaten“) und von den Tests der Einsatzdatensuche.
import {createOperationalData} from "../../server/utils/operationalContext.mjs";
const iso=t=>`2026-06-01T${t}:00.000+02:00`;
const vehicles={v1:"TLF Musterdorf",v2:"KLF Beispielhausen",v3:"RLF Testkirchen",v4:"KRF Obermuster",v5:"LKW Musterdorf",v6:"MTF Beispielhausen"};
export const unitLabels=vehicles;
let idc=0; const uid=()=>`00000000-0000-4000-8000-${String(++idc).padStart(12,"0")}`;
function card(col,humanId,typ,content,ort,location,description,{units=[],since="08:15",area=null,personnel=null,kind="incident",notes=""}={}){
  return {id:uid(),column:col,item:{id:null,content,createdAt:iso(since),statusSince:iso(since),assignedVehicles:units,everVehicles:units,
    everVehicleLabels:units.map(u=>vehicles[u]),everPersonnel:0,humanId,ort,typ,externalId:"",alerted:"",latitude:46.7,longitude:14.1,location,
    description,notes,timestamp:iso(since),updated:iso(since),cardKind:kind,isArea:kind!=="incident",areaCardId:area,areaColor:null,
    manualPersonnel:personnel,createdBy:null,revision:1,responsible:null,mapLink:null}};
}
function msg(nr,zeit,dir,anvon,infoTyp,information,ergehtAn=[],extra={}){
  return {id:uid(),nr,revision:0,datum:"2026-06-01",zeit,uebermittlungsart:{kanalNr:"Funk 1",ein:dir==="ein",aus:dir==="aus"},
    anvon:(dir==="ein"?"Von: ":"An: ")+anvon,infoTyp,information,betreff:information.slice(0,60),anmerkungen:"",ergehtAn,
    massnahmen:[],createdBy:"Übung",DuMeBest:false,relatedIncidentId:null,printCount:0,lastBy:"Übung",history:[],...extra};
}
function task(role,status,title,desc,{due=null,nr=null,created="09:00",incident=null}={}){
  return {role,item:{id:uid(),revision:0,title,type:"Auftrag",responsible:role,desc,status,dueAt:due?iso(due):null,
    createdAt:Date.parse(iso(created)),updatedAt:Date.parse(iso(created)),kind:"task",meta:{},clientId:null,createdBy:"Übung",
    originProtocolNr:nr,relatedIncidentId:incident,incidentTitle:null,linkedProtocolNrs:nr?[String(nr)]:[],linkedProtocols:[]}};
}
// Füllmaterial ohne Bezug zu den Fragen
const FILL_PLACES=["Neudorf","Altdorf","Unterfeld","Oberfeld","Seedorf","Talheim","Kirchau","Lindach","Buchegg","Erlach"];
const FILL_INC=[["Sturm","Dachziegel lose","Dach teilweise abgedeckt, Folie nötig"],["Hochwasser","Keller unter Wasser","Keller 30 cm unter Wasser, keine Personen betroffen"],
 ["Sturm","Baum auf Fahrbahn","Fichte quer über Gemeindestraße"],["Technisch","Lift steckt fest","Eine Person im Lift, wohlauf"],["Hochwasser","Durchlass verklaust","Rohrdurchlass mit Astwerk verlegt"]];
const FILL_MSG=["Arbeiten an der Einsatzstelle in {p} laufen planmäßig, keine Verletzten.","Dach in {p} mit Folie gesichert, Kräfte rücken in 20 Minuten ein.",
 "Gemeindestraße in {p} wieder einspurig befahrbar.","Aggregat in {p} läuft, Treibstoff reicht bis zum Abend.","Durchlass in {p} freigeräumt, Wasser fließt ab.",
 "Anfrage aus {p}: Wann kommt die Pumpe zurück?","Kräfte in {p} benötigen Getränke für 12 Personen."];
const FILL_TASK={S1:["Kräfteliste {p} nachführen","Bereitschaft {p} verständigen"],S2:["Lagebild {p} aktualisieren","Fotos aus {p} ablegen"],S3:["Auftrag für {p} nachverfolgen","Rückmeldung aus {p} einholen"],
 S4:["Treibstoff nach {p} liefern","Getränke nach {p} bringen"],S5:["Anfrage Gemeindezeitung {p} beantworten"],S6:["Funkprobe mit {p} durchführen"],LTSTB:["Bericht {p} freigeben"]};
export function makeSnapshot(size="S"){
  idc=0;
  const n={S:{inc:0,msg:0,task:0},M:{inc:16,msg:48,task:30},L:{inc:50,msg:238,task:140}}[size];
  const north=card("in-bearbeitung","B-3","","Abschnitt Nord","Musterdorf","","Führung: Abschnittsleiter Nord",{kind:"section"});
  const cards=[north,
    card("in-bearbeitung","E-1","Hochwasser","Wohnhaus unter Wasser","Musterdorf","Probeweg 3","Keller 1,2 m unter Wasser, 2 Personen im Obergeschoß",{units:["v1","v2"],since:"08:25",area:north.id,personnel:15}),
    card("neu","E-2","Hochwasser","Bach über Ufer","Beispielhausen","Brücke Mühlweg","Beispielbach tritt bei der Brücke Mühlweg über das Ufer",{since:"08:40",area:north.id}),
    card("in-bearbeitung","M-4","Evakuierung","Evakuierung Pflegeheim","Testkirchen","Lindenallee 8","34 Bewohner, davon 6 liegend; Transport mit dem Roten Kreuz",{units:["v3"],since:"09:15",personnel:9}),
    card("neu","E-5","Sturm","Baum auf Stromleitung","Musterdorf","Waldstraße 21","Leitung hängt 2 m über der Fahrbahn, Gefahrenbereich abgesperrt",{since:"09:30"}),
    card("in-bearbeitung","E-6","Hangrutsch","Hangrutsch auf Zufahrt","Obermuster","Bergweg 5","Zufahrt zu 3 Gehöften verlegt",{units:["v4"],since:"09:35",personnel:6}),
    card("in-bearbeitung","E-7","Hochwasser","Tankstelle überflutet","Testkirchen","Hauptstraße 40","Wasser steht 40 cm im Verkaufsraum, Ölaustritt möglich",{units:["v5"],since:"09:50",personnel:5}),
    card("erledigt","E-8","Hochwasser","Keller auspumpen","Musterdorf","Schulgasse 2","Keller leer, Übergabe an Hausbesitzer",{since:"09:55"}),
    card("erledigt","E-9","Technisch","Fahrzeugbergung","Beispielhausen","Landesstraße km 4","PKW geborgen, Fahrbahn gereinigt",{since:"10:05"})];
  const messages=[
    msg(1,"08:05","ein","LAWZ","Info","Unwetterwarnung Stufe Rot bis 18:00 Uhr für den gesamten Bezirk.",["S2","LTSTB"]),
    msg(2,"08:20","ein","Einsatzleiter Musterdorf","Lagemeldung","Wohnhaus Probeweg 3: Keller 1,2 m unter Wasser. Benötigen zwei Tauchpumpen für Schmutzwasser.",["S4"]),
    msg(3,"08:31","aus","FF Beispielhausen","Auftrag","Zwei Tauchpumpen zum Probeweg 3 in Musterdorf bringen.",[],{createdBy:"S3"}),
    msg(4,"08:50","ein","POL","Lagemeldung","Landesstraße zwischen Beispielhausen und Testkirchen ab km 4 gesperrt, Umleitung über Obermuster.",["S3","S6"]),
    msg(5,"09:10","ein","Bürgermeister Testkirchen","Info","Pflegeheim Lindenallee 8 muss evakuiert werden, 34 Bewohner.",["S1","S3","LTSTB"]),
    msg(6,"09:25","aus","RK","Auftrag","6 Liegendtransporte vom Pflegeheim Lindenallee 8 in die Mehrzweckhalle Musterdorf.",[],{createdBy:"S3"}),
    msg(7,"09:40","ein","RK","Info","Drei Fahrzeuge unterwegs, Ankunft 10:05 Uhr.",["S3"]),
    msg(8,"09:55","ein","Stromversorger","Info","Abschaltung der Leitung in der Waldstraße erst ab 11:30 Uhr möglich.",["S3","S6"]),
    msg(9,"10:03","ein","Einsatzleiter Obermuster","Rückfrage","Hang am Bergweg bewegt sich weiter. Ist ein Geologe angefordert?",["S2","S3"]),
    msg(10,"10:10","aus","Land","Auftrag","Geologe für den Bergweg 5 in Obermuster angefordert.",[],{createdBy:"S3"}),
    msg(11,"10:20","ein","Pächter Tankstelle","Lagemeldung","Hauptstraße 40: Lagertank dicht, kein Ölaustritt festgestellt.",["S2"]),
    msg(12,"10:32","ein","FF Beispielhausen","Info","Sandsäcke gehen zu Ende, noch 80 Stück. Bitte 500 Stück zum Mühlweg.",["S4"])];
  const tasks=[
    task("S1","In Bearbeitung","Ablöse für Probeweg 3 einteilen","15 Kräfte ab 13 Uhr",{due:"13:00"}),
    task("S1","Neu","Mannschaftsstärke Abschnitt Nord erfassen","Stand 11 Uhr melden"),
    task("S2","Neu","Lagekarte Bergweg ergänzen","Rutschbereich einzeichnen",{nr:9}),
    task("S2","In Bearbeitung","Pegel Beispielbach stündlich eintragen","Brücke Mühlweg"),
    task("S3","In Bearbeitung","Evakuierung Pflegeheim überwachen","Rückmeldung RK abwarten",{nr:5}),
    task("S3","Erledigt","Umleitung Landesstraße mit POL abstimmen","über Obermuster",{nr:4}),
    task("S4","Neu","500 Sandsäcke zum Mühlweg liefern","Lager Musterdorf, LKW einteilen",{due:"11:30",nr:12}),
    task("S4","In Bearbeitung","Tauchpumpen am Probeweg 3 bestätigen lassen","zwei Stück",{nr:2}),
    task("S4","Neu","Verpflegung für 60 Personen in der Mehrzweckhalle","warm, 4x vegetarisch",{due:"12:00"}),
    task("S5","In Bearbeitung","Information der Bevölkerung zur Evakuierung Testkirchen","Text mit LtStb abstimmen"),
    task("S6","Erledigt","Funkkanal für Abschnitt Nord zuteilen","Kanal 2"),
    task("LTSTB","Neu","Lagebesprechung 11:00 vorbereiten","alle Stabsstellen")];
  for(let i=0;i<n.inc;i++){const f=FILL_INC[i%FILL_INC.length],p=FILL_PLACES[i%FILL_PLACES.length];
    cards.push(card(["neu","in-bearbeitung","erledigt"][i%3],`E-${10+i}`,f[0],f[1],p,`Fiktivgasse ${i+1}`,f[2],{since:`${String(8+Math.floor(i/12)).padStart(2,"0")}:${String((i*5)%60).padStart(2,"0")}`,units:i%3===1?["v6"]:[],personnel:i%3===1?4:null}));}
  for(let i=0;i<n.msg;i++){const p=FILL_PLACES[i%FILL_PLACES.length],m=10*60+40+Math.floor(i*(size==="L"?1.6:6));
    messages.push(msg(13+i,`${String(Math.floor(m/60)).padStart(2,"0")}:${String(m%60).padStart(2,"0")}`,i%4===3?"aus":"ein",`FF ${p}`,i%4===3?"Auftrag":"Lagemeldung",FILL_MSG[i%FILL_MSG.length].replaceAll("{p}",p),i%4===3?[]:["S2","S3"]));}
  const roles=Object.keys(FILL_TASK);
  for(let i=0;i<n.task;i++){const r=roles[i%roles.length],p=FILL_PLACES[(i*3)%FILL_PLACES.length],list=FILL_TASK[r];
    tasks.push(task(r,["Neu","In Bearbeitung","Erledigt"][i%3],list[i%list.length].replaceAll("{p}",p),`Lfd. ${i+1}`,{created:"10:45"}));}
  const columns={neu:{name:"Neu",items:[]},"in-bearbeitung":{name:"In Bearbeitung",items:[]},erledigt:{name:"Erledigt",items:[]}};
  for(const c of cards)columns[c.column].items.push({...c.item,id:c.id});
  const taskBoards={};for(const r of roles)taskBoards[r]={items:tasks.filter(t=>t.role===r).map(t=>t.item)};
  return {scope:{id:"11111111-1111-4111-8111-111111111111",generation:1},roles:{active:["S2","S3","S4"]},
    scenario:{scenarioId:"11111111-1111-4111-8111-111111111111",artDesEreignisses:"",geografischerBereich:"",ausgangslage:"",wetter:""},
    board:{columns},taskBoards,protocol:messages};
}
export const EXERCISE_NOW=Date.parse("2026-06-01T10:40:00+02:00");
// Gleiche Aufbereitung wie im Betrieb. Rechte: LtStb sieht alle Aufgabenboards, jede andere Stelle nur ihr eigenes.
export function exerciseData(snapshot,role,{now=EXERCISE_NOW}={}){
  const cards=Object.values(snapshot.board.columns).flatMap(column=>column.items.map(item=>({...item,status:column.name,personnel:item.manualPersonnel})));
  const all=["LTSTB","LTSTBSTV"].includes(role),visible=Object.keys(snapshot.taskBoards).filter(r=>all||r===role);
  return createOperationalData({now,scenario:{title:"Übung Hochwasser",active:true,exercise:true},cards,messages:snapshot.protocol,
    taskBoards:Object.fromEntries(visible.map(r=>[r,snapshot.taskBoards[r]])),hiddenTaskRoles:Object.keys(snapshot.taskBoards).filter(r=>!visible.includes(r)),
    units:Object.entries(vehicles).map(([id,label])=>({id,label,available:true}))});
}
