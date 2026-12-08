-- Rechtschreibprüfung: Standardsprache "de" statt "de-AT". Firefox wählt das Wörterbuch nach dem lang-Attribut;
-- ohne installiertes de-AT-Wörterbuch markierte er gar nichts. Mit "de" passt jedes deutsche Wörterbuch.
-- Nur der Installer-Standard wird geändert; im Adminpanel gespeicherte Werte bleiben unverändert.
UPDATE public.module_defaults
SET settings = jsonb_set(settings, '{spellcheck,lang}', '"de"'::jsonb)
WHERE module = 'textInput' AND settings #>> '{spellcheck,lang}' = 'de-AT';
