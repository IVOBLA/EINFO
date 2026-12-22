-- Chat-Vorlage: Ob Fundstellen vorliegen, entscheidet ESAS und nicht das Modell
-- (Messung vom 22.12.2026). Geändert wird chat_user_prompt.txt nur, wenn der
-- gespeicherte Text noch exakt dem Stand von config-046 entspricht (SHA-256),
-- getrennt für Standard und gespeicherte Einstellungen.
DO $migration$
DECLARE
  bisher CONSTANT text := 'b4f94c16cf6cd001f38ef23224aaebddb4e7653ab51c26e449ef3690e8e006aa';
  neu CONSTANT text := 'b41d5bb27dd3ceced9fe1183056704bae338dab60f0e3cec91dfb54740766171';
  name CONSTANT text := 'chat_user_prompt.txt';
  ziel text;
  alt text;
BEGIN
  SELECT quelle.wert INTO alt FROM (
    SELECT settings->>name AS wert FROM public.module_defaults WHERE module='promptTemplates'
    UNION ALL SELECT settings->>name FROM public.module_settings WHERE module='promptTemplates'
  ) quelle WHERE encode(sha256(convert_to(quelle.wert,'UTF8')),'hex')=bisher LIMIT 1;
  IF alt IS NULL THEN RETURN; END IF;
  ziel := replace(alt,
$t$   - Nenne Quellen, Zitate, Paragraphen und Seitenzahlen nur, wenn sie in diesem Abschnitt wörtlich vorkommen
   - Steht dort keine Fundstelle zur Frage, nenne keine Quellen, keine Zitate, keine Paragraphen und keine
     Seitenzahlen. Schreibe stattdessen kurz: „keine Fundstelle in der Wissensbasis“
$t$,
$t$   - Nenne als Quelle nur Dateinamen, die in diesem Abschnitt wörtlich vorkommen
   - Nenne Zitate, Paragraphen und Seitenzahlen nur, wenn sie in diesem Abschnitt wörtlich vorkommen, sonst keine
   - Ob die Wissensbasis Treffer liefert, vermerkt ESAS selbst. Schreibe dazu nichts
$t$);
  IF encode(sha256(convert_to(ziel,'UTF8')),'hex')<>neu THEN
    RAISE EXCEPTION 'Neue Chat-Vorlage stimmt nicht mit dem Seed überein';
  END IF;
  UPDATE public.module_defaults SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(ziel))
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=bisher;
  UPDATE public.module_settings SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(ziel)),
      revision=revision+1,changed_by='system:migration-047',changed_at=clock_timestamp()
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=bisher;
END
$migration$;
-- Chat-Systemvorlage: einheitlich „LtStb“ statt „LdStb“, wie in ESAS und den
-- Rollendateien der Wissensbasis. Geändert werden nur die drei bisher
-- ausgelieferten Fassungen (SHA-256), angepasste Texte bleiben unverändert.
DO $migration$
DECLARE
  ausgeliefert CONSTANT text[] := ARRAY[
    'd6746a18ef8d42120fcd51bf315dba72ebdd3f1ce81247d98a1eb3a2a9cd8fbb',
    '3e976d655d50af51289ec7aae8cf16893ea90dc514b9fefc395365d61b06f22a',
    'c6e42c54c1558ff57bacb886868502ee3eaf3e49671a1fcc2017e84fa73ad418'];
  name CONSTANT text := 'chat_system_prompt.txt';
BEGIN
  UPDATE public.module_defaults SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(replace(settings->>name,'LdStb','LtStb')))
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=ANY(ausgeliefert);
  UPDATE public.module_settings SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(replace(settings->>name,'LdStb','LtStb'))),
      revision=revision+1,changed_by='system:migration-047',changed_at=clock_timestamp()
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=ANY(ausgeliefert);
END
$migration$;
