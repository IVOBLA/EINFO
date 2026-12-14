CREATE TABLE public.checklist_items(
  id bigserial PRIMARY KEY,
  incident_type text NOT NULL,
  role_id text NOT NULL CHECK (role_id IN ('S1','S2','S3','S4','S5','S6','LTSTB','LTSTBSTV','EL')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (length(description)<=4000),
  task_type text NOT NULL DEFAULT 'Auftrag',
  due_minutes integer CHECK (due_minutes IS NULL OR due_minutes BETWEEN 1 AND 10080),
  repeat_minutes integer CHECK (repeat_minutes IS NULL OR repeat_minutes BETWEEN 15 AND 1440),
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (incident_type,role_id,title)
);
CREATE INDEX checklist_items_active_type ON public.checklist_items(incident_type,sort_order,id) WHERE active;
