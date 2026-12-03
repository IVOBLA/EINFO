CREATE TABLE public.contacts (
  id bigserial PRIMARY KEY,
  display_name text NOT NULL, role_function text, organization text, notes text,
  is_active boolean NOT NULL DEFAULT true,
  visible_roles jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(visible_roles)='array'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.contact_channels (
  id bigserial PRIMARY KEY,
  contact_id bigint NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  type text NOT NULL, value text NOT NULL, label text,
  priority integer NOT NULL DEFAULT 1, is_primary boolean NOT NULL DEFAULT false,
  availability text NOT NULL DEFAULT 'unknown', verified_at date, verification_source text
);
CREATE TABLE public.contact_field_options (
  id bigserial PRIMARY KEY,
  field_name text NOT NULL, value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(field_name,value)
);
CREATE INDEX idx_contacts_active ON public.contacts(is_active);
CREATE INDEX idx_contacts_display_id ON public.contacts(display_name,id);
CREATE INDEX idx_contact_channels_contact_id ON public.contact_channels(contact_id);
CREATE INDEX idx_contact_field_options_field_name ON public.contact_field_options(field_name);
CREATE FUNCTION public.set_contacts_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_contacts_updated_at BEFORE UPDATE ON public.contacts
FOR EACH ROW EXECUTE FUNCTION public.set_contacts_updated_at();

CREATE TABLE public.einfo_chatbot_config (
  key text PRIMARY KEY,
  value jsonb NOT NULL CHECK(jsonb_typeof(value)='array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.einfo_etb_rules (
  singleton boolean PRIMARY KEY CHECK(singleton),
  rules jsonb NOT NULL CHECK(jsonb_typeof(rules)='object'),
  version integer NOT NULL DEFAULT 1 CHECK(version>0),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

INSERT INTO public.einfo_chatbot_config (key, value, updated_at) VALUES
      ('geoKeywords', '["adresse","straße","strasse","plz","postleitzahl","ort","gemeinde","stadt","nächste","naechste","nähe","wieviele","wie viele","anzahl","wo ist","wo sind","wo befindet","wo liegt","gibt es","im umkreis","im radius","entfernung","koordinaten","standort","gebäude","gebaeude","adressen","einsatzgebiet","einsatzraum","lage","schwerpunkt","hotspot"]'::jsonb, NOW()),
      ('criticalInfraCategoryNorms', '["amenity:hospital","amenity:fire_station","amenity:police","amenity:pharmacy","power:substation","man_made:water_works"]'::jsonb, NOW())
    ON CONFLICT (key) DO NOTHING;

CREATE TABLE public.unit_templates (
  id text PRIMARY KEY, label text NOT NULL, organization text NOT NULL,
  crew integer NOT NULL CHECK(crew >= 0), sort_order integer NOT NULL UNIQUE
);
CREATE TABLE public.incident_types (
  name text PRIMARY KEY, sort_order integer NOT NULL UNIQUE
);
CREATE TABLE public.roles (
  id text PRIMARY KEY, label text NOT NULL, sort_order integer NOT NULL UNIQUE
);
CREATE TABLE public.role_app_permissions (
  role_id text NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  app text NOT NULL, permission text NOT NULL CHECK(permission IN ('view','edit')),
  PRIMARY KEY(role_id,app)
);
CREATE TABLE public.group_locations (
  name text PRIMARY KEY,
  lat double precision NOT NULL CHECK(lat BETWEEN -90 AND 90),
  lon double precision NOT NULL CHECK(lon BETWEEN -180 AND 180)
);

INSERT INTO public.unit_templates (id,label,organization,crew,sort_order) VALUES
  ('KLFA-1','KLFA','FF Sirnitz',9,0),
  ('RLFA-2000-1','RLFA 2000','FF Sirnitz',7,1),
  ('KRFA-1','KRFA','FF Sirnitz',5,2),
  ('TLFA-1000-1','TLFA 1000','FF Sirnitz',7,3),
  ('MTF-1','MTF','FF Sirnitz',9,4),
  ('LFBA-1','LFBA','FF Waiern',9,5),
  ('TLFA-1000-2','TLFA 1000','FF Waiern',7,6),
  ('MTF-2','MTF','FF Waiern',9,7),
  ('KRFA-2','KRFA','FF Waiern',5,8),
  ('LFBA-2','LFBA','FF Himmelberg',9,9),
  ('TLFA-3000-1','TLFA 3000','FF Himmelberg',7,10),
  ('KRFA-3','KRFA','FF Himmelberg',5,11),
  ('KRFA-4','KRFA','FF Feldkirchen',5,12),
  ('ELW-1','ELW','FF Feldkirchen',3,13),
  ('GSF-1','GSF','FF Feldkirchen',2,14),
  ('DLK 32','DLK 32','FF Feldkirchen',3,15),
  ('SLFA-1','SLFA','FF Feldkirchen',9,16),
  ('TLFA-1000-3','TLFA 2000','FF Feldkirchen',7,17),
  ('TLFA-4000-1','TLFA 4000','FF Feldkirchen',7,18),
  ('SRFK-1','SRFK','FF Feldkirchen',3,19),
  ('KLF-1','KLF','FF Glanegg-Maria Feicht',9,20),
  ('KRFA-5','KRFA','FF Glanegg-Maria Feicht',5,21),
  ('RLFA-2000-2','RLFA 2000','FF Glanegg-Maria Feicht',7,22),
  ('LFA-1','LFA','FF St. Martin',9,23),
  ('TLFA-2000-1','TLFA 2000','FF St. Martin',7,24),
  ('MTFA-1','MTFA','FF St. Martin',9,25),
  ('LFA-2','LFA','FF Glanhofen',9,26),
  ('TLFA-1000-4','TLFA 2000','FF Glanhofen',7,27),
  ('KLFA-2','KLFA','FF Ossiach',9,28),
  ('LFA-3','LFA','FF Ossiach',9,29),
  ('TLFA-2000-2','TLFA 2000','FF Ossiach',7,30),
  ('KRFA-6','KRFS','FF Bodensdorf',5,31),
  ('LFBA-3','LFBA','FF Bodensdorf',9,32),
  ('TLFA-4000-2','TLFA 4000','FF Bodensdorf',7,33),
  ('MZFA-1','MZFA','FF Steindorf',6,34),
  ('TLFA-1000-5','TLFA 1000','FF Steindorf',7,35),
  ('MTFA-2','MTFA','FF Tiffen',9,36),
  ('LFBA-4','LFBA','FF Tiffen',9,37),
  ('KLFA-3','KLFA','FF Gnesau',9,38),
  ('RLFA-2000-3','RLFA 2000','FF Gnesau',7,39),
  ('LFA-4','LFA','FF Zedlitzdorf',9,40),
  ('LFA-5','LFA','FF Zedlitzdorf',9,41),
  ('RLFA-2000-4','RLFA 2000','FF Ebene Reichenau',7,42),
  ('LFBA-5','LFBA','FF Ebene Reichenau',9,43),
  ('KLFA-4','KLFA','FF Ebene Reichenau',9,44),
  ('MTFA-3','MTFA','FF Ebene Reichenau',9,45),
  ('KLFA-5','KLFA','FF Steuerberg',9,46),
  ('LFBA-6','LFBA','FF Steuerberg',9,47),
  ('RLFA-1','RLFA','FF Steuerberg',7,48),
  ('LFBA-7','LFBA','FF St. Ulrich',9,49),
  ('LFA-6','LFA','FF St. Ulrich',9,50),
  ('KLFA-6','KLFA','FF Poitschach',9,51),
  ('KLFA-7','KLFA','FF Tschwarzen',9,52),
  ('MZFA-2','MZFA','FF Tschwarzen',6,53),
  ('LFA-7','LFA','FF Radweg',9,54),
  ('LFBA-8','LFBA','FF Radweg',9,55),
  ('KLFA-8','KLFA','FF St. Urban',9,56),
  ('RLFA-2000-5','RLFA 2000','FF St. Urban',7,57),
  ('KRFSA-1','KRFSA','FF St. Urban',5,58),
  ('TLFA-2000-3','TLFA 2000','FF Patergassen',7,59),
  ('LFBA-9','LFBA','FF Patergassen',9,60),
  ('KRFA-7','KRFA','FF Patergassen',5,61);

INSERT INTO public.incident_types (name,sort_order) VALUES
  ('Brand',0),
  ('Verkehrsunfall',1),
  ('Türöffnung',2),
  ('Tierrettung',3),
  ('Technische Hilfeleistung',4),
  ('Brandmeldeanlage ausgelöst',5);

INSERT INTO public.roles (id,label,sort_order) VALUES
  ('Admin','Administrator',0),
  ('S2','S2',1),
  ('LtStb','Leiter Stab',2),
  ('Mitarbeiter','Mitarbeiter',3),
  ('TEST','TEST',4),
  ('MS','MS',5);

INSERT INTO public.role_app_permissions (role_id,app,permission) VALUES
  ('Admin','einsatzboard','edit'),
  ('Admin','aufgabenboard','edit'),
  ('Admin','protokoll','edit'),
  ('S2','einsatzboard','edit'),
  ('S2','aufgabenboard','edit'),
  ('S2','protokoll','edit'),
  ('LtStb','einsatzboard','edit'),
  ('LtStb','aufgabenboard','edit'),
  ('LtStb','protokoll','edit'),
  ('Mitarbeiter','einsatzboard','view'),
  ('Mitarbeiter','aufgabenboard','view'),
  ('Mitarbeiter','protokoll','view'),
  ('TEST','einsatzboard','view'),
  ('TEST','aufgabenboard','edit'),
  ('TEST','protokoll','edit'),
  ('MS','einsatzboard','view'),
  ('MS','aufgabenboard','edit'),
  ('MS','protokoll','edit');

INSERT INTO public.group_locations (name,lat,lon) VALUES
  ('FF Feldkirchen',46.7225,14.0958),
  ('Poitschach',46.7524,14.09384),
  ('St. Ulrich',46.75072,14.10885),
  ('FF Tschwarzen',46.73387,14.11689);
