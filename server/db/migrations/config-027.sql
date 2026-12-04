-- Chatbot receives only the public vehicle catalog, never full Config tables.
CREATE VIEW public.chatbot_unit_templates AS
  SELECT id,label,organization AS ort,crew AS mannschaft,sort_order FROM public.unit_templates;
