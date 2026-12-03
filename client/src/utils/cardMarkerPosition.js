// Persist the actual geographic point; restore the last saved/displayed point on failure.
export async function saveCardMarkerPosition({ cardId, marker, previousPosition, updateCard }) {
  try {
    const { lat, lng } = marker.getLngLat();
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90) {
      throw new Error("Ungültige Koordinaten");
    }
    const longitude = lng >= -180 && lng <= 180 ? lng : ((lng + 180) % 360 + 360) % 360 - 180;
    const result = await updateCard(cardId, {latitude: lat, longitude});
    const position = {lat: result?.card?.latitude, lng: result?.card?.longitude};
    if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) {
      throw new Error("Keine gespeicherte Position erhalten");
    }
    marker.setLngLat([position.lng, position.lat]);
    return {result, position};
  } catch (error) {
    marker.setLngLat([previousPosition.lng, previousPosition.lat]);
    throw error;
  }
}
