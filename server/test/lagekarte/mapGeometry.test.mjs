import test from "node:test";
import assert from "node:assert/strict";
import {normalizeMapGeometry,normalizeMapStyle,normalizeLinkId,incidentIdForLink,pointInPolygon,ringSelfIntersects,MAX_VERTICES} from "../../utils/mapGeometry.mjs";

const square=[[14.08,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.73],[14.08,46.72]];

test("gültige Abschnittsfläche wird normalisiert, gehasht und mit Punkt innerhalb versehen", () => {
  const r=normalizeMapGeometry({type:"Polygon",coordinates:[square]},{allowPoint:false});
  assert.equal(r.geometry.type,"Polygon");
  assert.equal(r.area,true);
  assert.match(r.hash,/^[0-9a-f]{64}$/);
  assert.deepEqual(r.point,{longitude:14.09,latitude:46.725});
  assert.equal(normalizeMapGeometry({type:"Feature",geometry:{type:"Polygon",coordinates:[square]}}).hash,r.hash,"Feature und Geometrie gleich");
});

test("offener Ring wird geschlossen, doppelte Punkte entfernt", () => {
  const open=[[14.08,46.72],[14.10,46.72],[14.10,46.72],[14.10,46.73],[14.08,46.73]];
  const r=normalizeMapGeometry({type:"Polygon",coordinates:[open]});
  assert.deepEqual(r.geometry.coordinates[0],square);
});

test("ungültige Flächen werden mit verständlichem Fehler abgelehnt", () => {
  const bad=(g,re,opts)=>assert.throws(()=>normalizeMapGeometry(g,opts),re);
  bad({type:"Polygon",coordinates:[[[14,46],[14.1,46],[14,46]]]},/drei verschiedene/);
  bad({type:"Polygon",coordinates:[[[14,46],[14.1,46],[14.2,46],[14,46]]]},/keinen Inhalt/);
  bad({type:"Polygon",coordinates:[[[14,46],[14.1,46.1],[14.1,46],[14,46.1],[14,46]]]},/überschneidet/);
  bad({type:"Polygon",coordinates:[[[200,46],[14.1,46],[14.1,46.1],[200,46]]]},/außerhalb/);
  bad({type:"Polygon",coordinates:[[["a",46],[14.1,46],[14.1,46.1],["a",46]]]},/außerhalb|ungültig/);
  bad({type:"LineString",coordinates:[[14,46],[14.1,46]]},/nicht unterstützt/);
  bad({type:"Point",coordinates:[14,46]},/Fläche erforderlich/,{allowPoint:false});
  bad(null,/fehlt/);
  const many=Array.from({length:MAX_VERTICES+1},(_,i)=>[14+Math.cos(i/(MAX_VERTICES+1)*2*Math.PI)*0.01,46+Math.sin(i/(MAX_VERTICES+1)*2*Math.PI)*0.01]);
  bad({type:"Polygon",coordinates:[[...many,many[0]]]},/zu viele Eckpunkte/);
});

test("Punkt der konkaven Fläche liegt immer innerhalb", () => {
  // U-Form: Schwerpunkt liegt in der Aussparung, Ersatzpunkt muss in der Fläche liegen.
  const u=[[0,0],[3,0],[3,3],[2,3],[2,1],[1,1],[1,3],[0,3],[0,0]].map(([x,y])=>[14+x/100,46+y/100]);
  const r=normalizeMapGeometry({type:"Polygon",coordinates:[u]});
  assert.ok(pointInPolygon([r.point.longitude,r.point.latitude],r.geometry.coordinates));
});

test("MultiPolygon: Punkt in der größten Teilfläche", () => {
  const small=[[15,47],[15.001,47],[15.001,47.001],[15,47.001],[15,47]];
  const r=normalizeMapGeometry({type:"MultiPolygon",coordinates:[[small],[square]]});
  assert.ok(pointInPolygon([r.point.longitude,r.point.latitude],[square]));
});

test("Selbstschnitt-Prüfung erkennt nur echte Überschneidungen", () => {
  assert.equal(ringSelfIntersects(square),false);
  assert.equal(ringSelfIntersects([[0,0],[1,1],[1,0],[0,1],[0,0]]),true);
});

test("Stil: nur native Darstellungswerte bleiben erhalten", () => {
  assert.deepEqual(normalizeMapStyle({color:"#C62828",weight:4,fillOpacity:0.25,dashArray:"8,6",fillColor:"#ef9a9a",opacity:1,
    contextmenuItems:[1],evil:"<script>",esasLink:{lid:"x"}}),
  {color:"#c62828",fillColor:"#ef9a9a",weight:4,opacity:1,fillOpacity:0.25,dashArray:"8,6"});
  assert.deepEqual(normalizeMapStyle({color:"red",weight:999,dashArray:"javascript:"}),{});
});

test("Verknüpfungs-ID: nur UUID v4; abgeleitete Kachel-ID stabil und verschieden", () => {
  const lid="0b6c3d0e-1111-4222-8333-944455556666";
  assert.equal(normalizeLinkId(lid.toUpperCase()),lid);
  assert.throws(()=>normalizeLinkId("abc"),/ungültig/);
  const id=incidentIdForLink(lid);
  assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(incidentIdForLink(lid),id);
  assert.notEqual(id,lid,"Kachel-ID ist nicht aus der Datei ablesbar");
});

test("Eckpunktbudget gilt über alle Ringe und Teilflächen und greift vor der Selbstschnitt-Prüfung", () => {
  const ring=n=>Array.from({length:n},(_,i)=>[14+Math.cos(i/n*2*Math.PI)*0.01,46+Math.sin(i/n*2*Math.PI)*0.01]);
  const parts=Array.from({length:6},()=>[ring(1000)]);
  const t0=Date.now();
  assert.throws(()=>normalizeMapGeometry({type:"MultiPolygon",coordinates:parts}),/zu viele Eckpunkte/);
  // Ein Ring mit 200 000 Punkten wird ohne quadratische Prüfung abgewiesen.
  assert.throws(()=>normalizeMapGeometry({type:"Polygon",coordinates:[ring(200000)]}),/zu viele Eckpunkte/);
  assert.ok(Date.now()-t0<500,"Abweisung ohne lange Rechenzeit");
});
