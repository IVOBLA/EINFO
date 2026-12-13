import test from "node:test";
import assert from "node:assert/strict";
import {normalizeResponsibleInput,mergeContact,readResponsible,projectResponsible} from "../../utils/tileResponsible.mjs";
import {projectOperationalCard} from "../../services/operationalBoardProjection.mjs";
import {projectMapLinks,prepareMapLink} from "../../services/operationalMapLinks.mjs";

test("manuelle Eingabe ohne Kontaktdatenbank; Entfernen über null/leer", () => {
  assert.deepEqual(normalizeResponsibleInput({name:"  Max  Muster ",function:"Abschnittsleiter",channel:{type:"Telefon",value:"0664 123"}}),
    {source:"manual",name:"Max Muster",function:"Abschnittsleiter",channel:{type:"phone",value:"0664 123",label:""}});
  assert.equal(normalizeResponsibleInput(null),null);
  assert.equal(normalizeResponsibleInput({name:"",function:"",channel:{value:""}}),null);
  assert.throws(()=>normalizeResponsibleInput({function:"Leiter"}),/Name fehlt/);
  assert.throws(()=>normalizeResponsibleInput({name:"x".repeat(201)}),/höchstens/);
  assert.throws(()=>normalizeResponsibleInput({name:"A",contactId:"abc"}),/Kontakt-ID/);
});

test("Auswahl aus der Kontaktdatenbank übernimmt Stammwerte; fremder Kanal wird abgelehnt", () => {
  const contact={id:7,display_name:"Eva Leitner",role_function:"Leiter Bereitstellungsraum",channels:[
    {type:"phone",value:"+43 4276 1",label:"Büro"},{type:"funk",value:"Florian Feldkirchen 1",label:""}]};
  const merged=mergeContact(normalizeResponsibleInput({contactId:7,channel:{value:"Florian Feldkirchen 1"}}),contact);
  assert.deepEqual(merged,{source:"contact",contactId:7,name:"Eva Leitner",function:"Leiter Bereitstellungsraum",
    channel:{type:"radio",value:"Florian Feldkirchen 1",label:""}});
  assert.throws(()=>mergeContact(normalizeResponsibleInput({contactId:7,channel:{value:"0800 erfunden"}}),contact),/gehört nicht/);
  assert.throws(()=>mergeContact(normalizeResponsibleInput({contactId:7}),null),/nicht gefunden/);
});

test("Anzeige je Leser: verborgener, fehlender und sichtbarer Stammkontakt", () => {
  const stored={source:"contact",contactId:7,name:"Eva",function:"",channel:{type:"phone",value:"1",label:""}};
  assert.deepEqual(projectResponsible(stored,new Map([[7,"full"]])),stored);
  assert.deepEqual(projectResponsible(stored,new Map([[7,"none"]])),{source:"contact",name:"Eva",function:"",channel:null,channelHidden:true});
  assert.deepEqual(projectResponsible(stored,new Map([[7,"missing"]])),{source:"contact",name:"Eva",function:"",channel:stored.channel,contactMissing:true});
  assert.equal(projectResponsible(stored,null).channel,null,"Config nicht erreichbar: nichts offenlegen");
  const manual={source:"manual",name:"Max",function:"",channel:{type:"phone",value:"2",label:""}};
  assert.deepEqual(projectResponsible(manual,null),manual);
  assert.equal(readResponsible({responsible:{name:5}}),null,"defekte Werte werden ignoriert");
});

const lid="0b6c3d0e-1111-4222-8333-944455556666";
const square=[[14.08,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.73],[14.08,46.72]];
const row=(extra={})=>({id:"6f2d6c1e-0000-4000-8000-000000000001",human_id:3,card_kind:"section",column_id:"neu",title:"EA Nord",
  created_at:new Date(),status_since:null,assigned_unit_ids:[],ever_unit_ids:[],ever_unit_labels:{},closed_personnel:null,origin:"manual",
  incident_type:null,latitude:46.725,longitude:14.09,address:null,description:"",notes:"",area_card_id:null,area_color:"#c62828",
  manual_personnel:null,revision:4,archived_at:null,...extra});

test("Board-Karte: Verknüpfung ohne Geometrie, Verantwortlicher geprüft", () => {
  const {stored}=prepareMapLink({lid,geometry:{type:"Polygon",coordinates:[square]},style:{color:"#c62828"}},"section");
  const card=projectOperationalCard(row({details:{mapLink:stored,responsible:{source:"manual",name:"Max",function:"AL",channel:null}}}));
  assert.deepEqual(card.mapLink,{lid,mapRevision:1,geometryType:"Polygon"});
  assert.equal(JSON.stringify(card).includes("coordinates"),false,"keine Geometrie in der Board-Antwort");
  assert.deepEqual(card.responsible,{source:"manual",name:"Max",function:"AL",channel:null});
  assert.equal(projectOperationalCard(row({details:{}})).mapLink,null);
});

test("Lesemodell der Lagekarte: nur aktive verknüpfte Kacheln, ESAS-Bezeichnung und Farbe", () => {
  const {stored}=prepareMapLink({lid,geometry:{type:"Polygon",coordinates:[square]}},"section");
  const links=projectMapLinks([row({details:{mapLink:stored}}),row({id:"x",details:{}}),row({id:"y",archived_at:new Date(),details:{mapLink:stored}})]);
  assert.equal(links.length,1);
  assert.deepEqual({lid:links[0].lid,title:links[0].title,color:links[0].color,mapRevision:links[0].mapRevision,humanId:links[0].humanId},
    {lid,title:"EA Nord",color:"#c62828",mapRevision:1,humanId:"B-3"});
  assert.equal(links[0].geometry.type,"Polygon");
  assert.throws(()=>prepareMapLink({lid,geometry:{type:"Point",coordinates:[14,46]}},"section"),/Fläche erforderlich/);
  assert.equal(prepareMapLink({lid,geometry:{type:"Point",coordinates:[14,46]}},"area").stored.geometry.type,"Point");
});
