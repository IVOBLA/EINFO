-- Immutable confirmations are archived with the existing operational audit.
CREATE UNIQUE INDEX ai_action_proposal_once_idx ON public.operational_audit(scenario_id,entity_id)
  WHERE entity_type='ai_action' AND action='proposed';
CREATE UNIQUE INDEX ai_action_terminal_once_idx ON public.operational_audit(scenario_id,entity_id)
  WHERE entity_type='ai_action' AND action IN('confirmed','rejected');
