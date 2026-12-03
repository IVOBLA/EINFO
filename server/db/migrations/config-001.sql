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

CREATE TABLE public.module_defaults (
  module text PRIMARY KEY, settings jsonb NOT NULL
);
CREATE TABLE einfo_meta.seed_manifest (
  source text NOT NULL, target text NOT NULL, seed_version integer NOT NULL CHECK(seed_version>0),
  row_count integer NOT NULL CHECK(row_count>=0), sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY(source,target,seed_version)
);
