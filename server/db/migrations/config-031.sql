-- Passive Anzeige-Bildschirme (Lagedarstellung im Stabsraum): Rollen mit diesem
-- Merkmal werden im Client nicht nach Inaktivität abgemeldet. Zulässig nur für
-- Rollen ohne jedes Schreibrecht; die Anwendung prüft das beim Speichern.
ALTER TABLE public.roles ADD COLUMN passive_display boolean NOT NULL DEFAULT false;
