-- Anmeldungen je Benutzer für das Balkendiagramm am Anmeldeschirm im Demomodus.
-- Sitzungen werden nach einem Tag gelöscht und eignen sich nicht zum Zählen.
ALTER TABLE public.users ADD COLUMN login_count bigint NOT NULL DEFAULT 0 CHECK(login_count>=0);
