-- Local confirmed geographic knowledge is deliberately separate from imported
-- authority datasets. Each mutation has an immutable idempotency receipt.
CREATE TABLE einfo_local.ai_knowledge (
 id uuid PRIMARY KEY, subject text NOT NULL, content text NOT NULL, address text,
 lat double precision NOT NULL CHECK(lat BETWEEN -90 AND 90),
 lon double precision NOT NULL CHECK(lon BETWEEN -180 AND 180),
 geom public.geometry(Point,4326) NOT NULL,
 source text NOT NULL DEFAULT 'user-confirmed', actor_id text NOT NULL, changed_by text NOT NULL,
 verified boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 valid_until timestamptz, deleted_at timestamptz
);
CREATE UNIQUE INDEX ai_geo_unique_subject ON einfo_local.ai_knowledge(lower(btrim(subject)),lat,lon) WHERE deleted_at IS NULL;
CREATE INDEX ai_geo_knowledge_gix ON einfo_local.ai_knowledge USING gist(geom) WHERE deleted_at IS NULL;
CREATE TABLE einfo_local.ai_knowledge_receipts (
 request_id uuid PRIMARY KEY, actor_id text NOT NULL, role_id text NOT NULL, operation text NOT NULL,
 target_id uuid, payload jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION einfo_local.write_ai_knowledge(p_request uuid,p_action text,p_target uuid,p_actor text,p_role text,p_payload jsonb,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing einfo_local.ai_knowledge_receipts%ROWTYPE;
 rowdata einfo_local.ai_knowledge%ROWTYPE;
 result jsonb;
 subject_value text:=p_payload->>'subject';
 content_value text:=p_payload->>'content';
 latitude double precision;
 longitude double precision;
 expiry timestamptz;
BEGIN
 IF p_request IS NULL OR p_actor IS NULL OR length(btrim(p_actor)) NOT BETWEEN 1 AND 200
   OR p_role IS NULL OR length(btrim(p_role)) NOT BETWEEN 1 AND 100
   OR p_action NOT IN ('geo.store','geo.correct','geo.forget')
   OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
   OR (p_payload?'verified' AND (p_role<>'ADMIN' OR jsonb_typeof(p_payload->'verified') IS DISTINCT FROM 'boolean'))
   OR p_payload - ARRAY['subject','content','address','latitude','longitude','validUntil','verified'] <> '{}'::jsonb THEN
   RAISE EXCEPTION 'Ungültiger Geo-Wissensauftrag' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 SELECT r.request_id,r.actor_id,r.role_id,r.operation,r.target_id,r.payload,r.result,r.created_at INTO existing FROM einfo_local.ai_knowledge_receipts r WHERE request_id=p_request;
 IF FOUND THEN
   IF existing.actor_id<>p_actor OR existing.role_id<>p_role OR existing.operation<>p_action OR
      existing.target_id IS DISTINCT FROM p_target OR existing.payload<>p_payload THEN
     RAISE EXCEPTION 'Vorgangs-ID bereits verwendet' USING ERRCODE='22023';
   END IF;
   RETURN existing.result;
 END IF;
 IF p_action='geo.store' THEN
   IF p_target IS NOT NULL OR subject_value IS NULL OR length(btrim(subject_value)) NOT BETWEEN 1 AND 300
      OR content_value IS NULL OR length(btrim(content_value)) NOT BETWEEN 1 AND 4000
      OR length(coalesce(p_payload->>'address',''))>1000 THEN
     RAISE EXCEPTION 'Ungültiger Geo-Wissenseintrag' USING ERRCODE='22023';
   END IF;
   latitude:=(p_payload->>'latitude')::double precision; longitude:=(p_payload->>'longitude')::double precision;
   expiry:=(p_payload->>'validUntil')::timestamptz;
   IF latitude IS NULL OR longitude IS NULL OR NOT(latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180) THEN
     RAISE EXCEPTION 'Koordinaten ungültig' USING ERRCODE='22023';
   END IF;
   INSERT INTO einfo_local.ai_knowledge(id,subject,content,address,lat,lon,geom,actor_id,changed_by,valid_until,verified)
     VALUES(p_request,subject_value,content_value,p_payload->>'address',latitude,longitude,
       public.ST_SetSRID(public.ST_MakePoint(longitude,latitude),4326),p_actor,p_actor,expiry,coalesce((p_payload->>'verified')::boolean,false))
     RETURNING * INTO rowdata;
 ELSE
   SELECT id,subject,content,address,lat,lon,geom,source,actor_id,changed_by,verified,revision,created_at,changed_at,valid_until,deleted_at INTO rowdata FROM einfo_local.ai_knowledge k WHERE id=p_target AND deleted_at IS NULL FOR UPDATE;
   IF NOT FOUND OR (rowdata.actor_id<>p_actor AND p_role<>'ADMIN') OR rowdata.revision IS DISTINCT FROM p_revision THEN
     RAISE EXCEPTION 'Geo-Wissen nicht bearbeitbar oder Revision veraltet' USING ERRCODE='22023';
   END IF;
   IF p_action='geo.correct' THEN
     IF (p_payload?'content' AND (content_value IS NULL OR length(btrim(content_value)) NOT BETWEEN 1 AND 4000))
       OR length(coalesce(p_payload->>'address',''))>1000 OR p_payload='{}'::jsonb
       OR (p_payload?'latitude')<>(p_payload?'longitude')
       OR p_payload - ARRAY['content','address','latitude','longitude','validUntil','verified'] <> '{}'::jsonb THEN
       RAISE EXCEPTION 'Ungültige Geo-Wissenskorrektur' USING ERRCODE='22023';
     END IF;
     latitude:=coalesce((p_payload->>'latitude')::double precision,rowdata.lat); longitude:=coalesce((p_payload->>'longitude')::double precision,rowdata.lon);
     IF NOT(latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180) THEN RAISE EXCEPTION 'Koordinaten ungültig' USING ERRCODE='22023'; END IF;
     UPDATE einfo_local.ai_knowledge SET content=coalesce(content_value,content),verified=coalesce((p_payload->>'verified')::boolean,false),
       address=CASE WHEN p_payload?'address' THEN p_payload->>'address' ELSE address END,lat=latitude,lon=longitude,geom=public.ST_SetSRID(public.ST_MakePoint(longitude,latitude),4326),
       valid_until=CASE WHEN p_payload?'validUntil' THEN (p_payload->>'validUntil')::timestamptz ELSE valid_until END,
       changed_by=p_actor,changed_at=clock_timestamp(),revision=revision+1 WHERE id=p_target RETURNING * INTO rowdata;
   ELSE
     IF p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'Ungültiger Löschauftrag' USING ERRCODE='22023'; END IF;
     UPDATE einfo_local.ai_knowledge SET deleted_at=clock_timestamp(),changed_by=p_actor,changed_at=clock_timestamp(),revision=revision+1
       WHERE id=p_target RETURNING * INTO rowdata;
   END IF;
 END IF;
 result:=to_jsonb(rowdata)-'geom';
 INSERT INTO einfo_local.ai_knowledge_receipts(request_id,actor_id,role_id,operation,target_id,payload,result)
 VALUES(p_request,p_actor,p_role,p_action,p_target,p_payload,result);
 RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION einfo_local.write_ai_knowledge(uuid,text,uuid,text,text,jsonb,integer) FROM PUBLIC;
