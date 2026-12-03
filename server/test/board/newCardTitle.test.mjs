import test from "node:test";
import assert from "node:assert/strict";
import { resolveNewCardTitle } from "../../../client/src/utils/newCardTitle.js";
test("freier Bereich ohne Bezeichnung meldet Fehler statt still abzubrechen", () => {
  const result = resolveNewCardTitle({title:"", typ:"", cardKind:"area"});
  assert.equal(result.title,""); assert.match(result.error,/freie Bezeichnung/);
});
test("Abschnitt erfordert eigene Bezeichnung und ignoriert einen alten Typ", () => {
  assert.match(resolveNewCardTitle({title:"  ",typ:"T1 Brand",cardKind:"section"}).error,/Abschnitt/);
});
test("manueller Titel wird getrimmt", () => {
  assert.deepEqual(resolveNewCardTitle({title:"  Bereitstellung ",typ:"",cardKind:"area"}),{title:"Bereitstellung",error:""});
});
test("Einsatz ohne eigenen Titel übernimmt gewählten Einsatztyp", () => {
  assert.deepEqual(resolveNewCardTitle({title:" ",typ:"T1, Brand",cardKind:"incident"}),{title:"Brand",error:""});
});
test("Einsatz ohne Titel und Typ meldet einen Fehler", () => {
  assert.match(resolveNewCardTitle({title:"",typ:"",cardKind:"incident"}).error,/Einsatztyp/);
});
