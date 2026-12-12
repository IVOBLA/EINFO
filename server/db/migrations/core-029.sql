-- Lagekarte-Verknüpfung (Arbeitsauftrag 12.12.2026): Die Verknüpfung einer Kachel mit einem nativen
-- Zeichenobjekt der Lagekarte liegt in incidents.details.mapLink (lid, GeoJSON EPSG:4326, Stil, rev).
-- Damit gelten Revision, Historie, Archiv, Sicherung, Board-Reset und Initialsetup der Kachel unverändert.
-- Eine Verknüpfungs-ID gehört höchstens zu einer Kachel (verhindert Doppelanlagen bei Mehrfachklick,
-- Netzwiederholung oder zwei Browsern) und ist schnell auffindbar.
CREATE UNIQUE INDEX incidents_map_link_lid_idx ON public.incidents ((details->'mapLink'->>'lid'))
  WHERE details ? 'mapLink';
