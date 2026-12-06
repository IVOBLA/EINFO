-- Einsatzboard zurücksetzen wie bei einer Neuinstallation (Vorgabe 06.12.2026):
-- sämtliche Einsatz- und Boarddaten des aktuellen Arbeitsbereichs werden endgültig
-- gelöscht (Einsatzstellen inkl. Historie, Abschnitte, Zuordnungen, GPS, Einheiten-
-- und Gruppenstatus, Board-Audit, Einsatznummernkreis). Einsatztagebuch und
-- Geschäftsbuch bleiben erhalten; deren Verweise auf Einsatzstellen werden gelöst.
-- Nur diese feste Funktion darf diese Zeilen löschen (Laufzeitrolle hat kein DELETE).
CREATE FUNCTION public.purge_operational_board(expected_id text, expected_generation uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_state public.scenario_state%ROWTYPE; counts jsonb;
BEGIN
  SELECT * INTO current_state FROM public.scenario_state WHERE singleton FOR SHARE;
  IF current_state.scenario_id IS DISTINCT FROM expected_id OR current_state.generation IS DISTINCT FROM expected_generation THEN
    RAISE EXCEPTION 'Arbeitsbereich oder Startgeneration veraltet' USING ERRCODE='P0001';
  END IF;
  counts=jsonb_build_object(
    'incidents',(SELECT count(*) FROM public.incidents WHERE scenario_id=expected_id),
    'incident_history',(SELECT count(*) FROM public.incident_history h JOIN public.incidents i ON i.id=h.incident_id WHERE i.scenario_id=expected_id),
    'unit_assignments',(SELECT count(*) FROM public.unit_assignments WHERE scenario_id=expected_id),
    'vehicle_positions',(SELECT count(*) FROM public.vehicle_positions WHERE scenario_id=expected_id),
    'unit_status',(SELECT count(*) FROM public.unit_status WHERE scenario_id=expected_id),
    'group_status',(SELECT count(*) FROM public.group_status WHERE scenario_id=expected_id));
  UPDATE public.attachment_references SET incident_id=NULL WHERE scenario_id=expected_id AND incident_id IS NOT NULL;
  UPDATE public.protocol_entries SET incident_id=NULL WHERE scenario_id=expected_id AND incident_id IS NOT NULL;
  UPDATE public.tasks SET incident_id=NULL WHERE scenario_id=expected_id AND incident_id IS NOT NULL;
  DELETE FROM public.vehicle_positions WHERE scenario_id=expected_id;
  DELETE FROM public.unit_assignments WHERE scenario_id=expected_id;
  DELETE FROM public.incident_assignments WHERE scenario_id=expected_id;
  DELETE FROM public.incident_sections WHERE scenario_id=expected_id;
  DELETE FROM public.incident_history WHERE incident_id IN (SELECT id FROM public.incidents WHERE scenario_id=expected_id);
  DELETE FROM public.incidents WHERE scenario_id=expected_id;
  DELETE FROM public.group_status WHERE scenario_id=expected_id;
  DELETE FROM public.unit_status WHERE scenario_id=expected_id;
  DELETE FROM public.operational_audit WHERE scenario_id=expected_id AND entity_type IN ('incident','unit','group','fetcher','position','gps');
  UPDATE public.scenario_sequences SET next_incident=1 WHERE scenario_id=expected_id;
  RETURN counts;
END
$$;
REVOKE ALL ON FUNCTION public.purge_operational_board(text,uuid) FROM PUBLIC;
