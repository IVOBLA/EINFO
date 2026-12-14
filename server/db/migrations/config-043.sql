-- Independent disaster categories for staff operations; never copy board incident types.
CREATE TABLE public.disaster_categories(
  name text PRIMARY KEY CHECK (length(btrim(name)) BETWEEN 1 AND 500 AND lower(name) NOT IN ('__stabsbeginn__','unbekannt','stabsbeginn')),
  sort_order integer NOT NULL CHECK (sort_order>=0)
);
CREATE UNIQUE INDEX disaster_categories_name_ci ON public.disaster_categories(lower(name));
INSERT INTO public.disaster_categories(name,sort_order)
SELECT name,(position-1)::integer
FROM unnest(ARRAY['Hochwasser','Starkregen und Überflutungen','Sturm und Unwetter','Wald- und Flächenbrand','Muren und Hangrutschungen','Schnee- und Eisereignis','Erdbeben','Blackout','Ausfall kritischer Infrastruktur','Gefahrstoffereignis','Großschadenslage','Sonstige Katastrophenlage']::text[]) WITH ORDINALITY AS x(name,position);
-- Existing checklist templates and scenario values remain untouched; unknown
-- categories remain visible but inactive until an administrator reassigns them.
