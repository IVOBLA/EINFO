-- Only installer-owned defaults are updated. Explicitly saved rules are untouched.
UPDATE public.module_defaults
SET settings = jsonb_set(settings, '{rules}', (
  SELECT jsonb_agg(jsonb_set(rule, '{hysteresis}', to_jsonb(CASE rule->>'id'
    WHEN 'regen-messung' THEN 5
    WHEN 'regen-nowcast' THEN 3
    WHEN 'boeen-nowcast' THEN 5
    WHEN 'regen-prognose' THEN 5
    WHEN 'boeen-prognose' THEN 5
    WHEN 'wasserstand' THEN 5
    ELSE 0 END)) ORDER BY position)
  FROM jsonb_array_elements(settings->'rules') WITH ORDINALITY AS r(rule, position)
))
WHERE module = 'regionalEtb';
