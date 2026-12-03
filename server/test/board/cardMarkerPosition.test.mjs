import { test } from "node:test";
import assert from "node:assert/strict";
import { saveCardMarkerPosition } from "../../../client/src/utils/cardMarkerPosition.js";

const previousPosition = {lat:46.72,lng:14.09};
function fakeMarker(lat, lng) {
  return { getLngLat: () => ({lat,lng}), setLngLat(p) { this.position = p; } };
}
for (const kind of ["incident","section","area"]) {
  test("Position speichern: " + kind, async () => {
    const marker = fakeMarker(46.7234,14.0956);
    const {position} = await saveCardMarkerPosition({cardId:"card",marker,previousPosition,
      updateCard:async (id, payload) => {
        assert.equal(id,"card"); assert.equal(payload.latitude,46.7234);
        assert.ok(Math.abs(payload.longitude - 14.0956) < 1e-10);
        return {card:{id,cardKind:kind,...payload}};
      }
    });
    assert.deepEqual(marker.position,[position.lng,position.lat]);
    assert.equal(position.lat,46.7234);
  });
}
test("API-Fehler stellt vorherigen Punkt wieder her", async () => {
  const marker = fakeMarker(46.72,14.2);
  await assert.rejects(saveCardMarkerPosition({cardId:"card",marker,previousPosition,updateCard:async()=>{throw new Error("403");}}));
  assert.deepEqual(marker.position,[14.09,46.72]);
});
test("ungültige Koordinaten werden nicht gespeichert", async () => {
  const marker = fakeMarker(91,14.2);
  await assert.rejects(saveCardMarkerPosition({cardId:"card",marker,previousPosition,updateCard:async()=>{assert.fail("invalid API call");}}));
  assert.deepEqual(marker.position,[14.09,46.72]);
});
test("Weltkopien verwenden normalisierte Längengrade", async () => {
  const marker = fakeMarker(46.72,374);
  await saveCardMarkerPosition({cardId:"card",marker,previousPosition,updateCard:async(id,payload)=>({card:{id,...payload}})});
  assert.deepEqual(marker.position,[14,46.72]);
});
