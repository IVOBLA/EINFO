-- An allowed Leitstelle sender is insufficient on its own. Preserve the seed
-- as an array and preserve any explicit administrator override.
UPDATE public.module_defaults
SET settings=(
  SELECT jsonb_agg(CASE WHEN rule->>'name'='Absender Leitstelle'
    THEN jsonb_set(rule,'{weight}','0'::jsonb) ELSE rule END ORDER BY ordinal)
  FROM jsonb_array_elements(settings) WITH ORDINALITY AS item(rule,ordinal)
)
WHERE module='mailRules' AND jsonb_typeof(settings)='array' AND settings @> '[{"name":"Absender Leitstelle"}]'::jsonb;
