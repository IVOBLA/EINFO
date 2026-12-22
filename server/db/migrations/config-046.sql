-- Chat-Vorlage: Quellen nur bei Fundstellen (Folge-PR KI-Benchmark 3.2).
-- Geändert wird chat_user_prompt.txt nur, wenn der gespeicherte Text noch
-- exakt dem bisherigen Seed entspricht (SHA-256). Das gilt getrennt für den
-- Standard und für gespeicherte Einstellungen (z. B. nach Änderung einer
-- anderen Vorlage). Angepasste Texte bleiben unverändert.
DO $migration$
DECLARE
  bisher CONSTANT text := 'd998add86fb974d4e5a54bec9156fc60a58c3b1f60c41d605bd9bc6280343725';
  neu CONSTANT text := 'b4f94c16cf6cd001f38ef23224aaebddb4e7653ab51c26e449ef3690e8e006aa';
  name CONSTANT text := 'chat_user_prompt.txt';
  ziel text;
  alt text;
BEGIN
  SELECT quelle.wert INTO alt FROM (
    SELECT settings->>name AS wert FROM public.module_defaults WHERE module='promptTemplates'
    UNION ALL SELECT settings->>name FROM public.module_settings WHERE module='promptTemplates'
  ) quelle WHERE encode(sha256(convert_to(quelle.wert,'UTF8')),'hex')=bisher LIMIT 1;
  IF alt IS NULL THEN RETURN; END IF;
  ziel := replace(replace(alt,
$t$1. NUTZE DAS WISSEN AUSFÜHRLICH:
   - Zitiere relevante Passagen aus der Knowledge-Base
   - Erkläre die Inhalte im Kontext der Frage
   - Verweise auf Quellen wenn möglich
$t$,
$t$1. NUTZE DAS WISSEN UND NENNE NUR BELEGTE QUELLEN:
   - Erkläre relevante Inhalte aus dem Abschnitt „WISSEN AUS DER KNOWLEDGE-BASE“ im Kontext der Frage
   - Nenne Quellen, Zitate, Paragraphen und Seitenzahlen nur, wenn sie in diesem Abschnitt wörtlich vorkommen
   - Steht dort keine Fundstelle zur Frage, nenne keine Quellen, keine Zitate, keine Paragraphen und keine
     Seitenzahlen. Schreibe stattdessen kurz: „keine Fundstelle in der Wissensbasis“
$t$),
$t$   - Verweise auf weitere Informationsquellen wenn sinnvoll
$t$,
$t$   - Nenne keine Quellen aus dem Gedächtnis
$t$);
  IF encode(sha256(convert_to(ziel,'UTF8')),'hex')<>neu THEN
    RAISE EXCEPTION 'Neue Chat-Vorlage stimmt nicht mit dem Seed überein';
  END IF;
  UPDATE public.module_defaults SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(ziel))
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=bisher;
  UPDATE public.module_settings SET settings=jsonb_set(settings,ARRAY[name],to_jsonb(ziel)),
      revision=revision+1,changed_by='system:migration-046',changed_at=clock_timestamp()
    WHERE module='promptTemplates' AND encode(sha256(convert_to(settings->>name,'UTF8')),'hex')=bisher;
END
$migration$;
