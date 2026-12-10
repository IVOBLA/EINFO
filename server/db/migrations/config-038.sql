-- Expose only the two explicitly approved keyword sets, not the backing table.
CREATE VIEW public.chatbot_geo_keywords AS
SELECT key,value FROM public.einfo_chatbot_config
WHERE key IN ('geoKeywords','criticalInfraCategoryNorms');
