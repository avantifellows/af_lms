-- Mirror of db-service priv/repo/migrations/20261214065502_create_comms_photos.exs
-- (centre photos, lms-photos v1). Re-runnable. Verified against a pg_dump of the
-- Ecto-migrated tables (see .mex/patterns/mirror-db-service-schema-in-e2e.md).

CREATE TABLE IF NOT EXISTS comms_photo_events (
    id bigserial PRIMARY KEY,
    name character varying(255) NOT NULL,
    held_on date,
    school_id bigint,
    centre_id bigint,
    description text,
    created_by_email character varying(255) NOT NULL,
    created_by_user_id bigint,
    deleted_at timestamp(0) without time zone,
    deleted_by_email character varying(255),
    deleted_by_user_id bigint,
    inserted_at timestamp(0) without time zone DEFAULT now() NOT NULL,
    updated_at timestamp(0) without time zone DEFAULT now() NOT NULL,
    CONSTRAINT comms_photo_events_deleted_check CHECK (((deleted_at IS NULL) = (deleted_by_email IS NULL))),
    CONSTRAINT comms_photo_events_place_check CHECK (school_id IS NOT NULL OR centre_id IS NOT NULL),
    CONSTRAINT comms_photo_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES school(id),
    CONSTRAINT comms_photo_events_centre_id_fkey FOREIGN KEY (centre_id) REFERENCES centres(id),
    CONSTRAINT comms_photo_events_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES "user"(id) ON DELETE SET NULL,
    CONSTRAINT comms_photo_events_deleted_by_user_id_fkey FOREIGN KEY (deleted_by_user_id) REFERENCES "user"(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS comms_photo_events_school_live_idx ON comms_photo_events (school_id, held_on) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS comms_photo_events_centre_live_idx ON comms_photo_events (centre_id, held_on) WHERE ((deleted_at IS NULL) AND (centre_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS comms_photo_events_feed_idx ON comms_photo_events (updated_at, id);

CREATE TABLE IF NOT EXISTS comms_photos (
    id bigserial PRIMARY KEY,
    kind character varying(255) NOT NULL,
    student_id bigint,
    variant character varying(255),
    school_id bigint,
    centre_id bigint,
    event_id bigint,
    visit_id bigint,
    description text,
    taken_on date,
    s3_key character varying(512) NOT NULL,
    preview_key character varying(512),
    md5 character varying(32) NOT NULL,
    mime_type character varying(100) NOT NULL,
    byte_size bigint NOT NULL,
    width integer,
    height integer,
    source character varying(64) DEFAULT 'upload'::character varying NOT NULL,
    source_ref character varying(255),
    uploaded_by_email character varying(255) NOT NULL,
    uploaded_by_user_id bigint,
    deleted_at timestamp(0) without time zone,
    deleted_by_email character varying(255),
    deleted_by_user_id bigint,
    inserted_at timestamp(0) without time zone DEFAULT now() NOT NULL,
    updated_at timestamp(0) without time zone DEFAULT now() NOT NULL,
    CONSTRAINT comms_photos_deleted_check CHECK (((deleted_at IS NULL) = (deleted_by_email IS NULL))),
    CONSTRAINT comms_photos_event_fields_check CHECK ((((kind)::text = 'event'::text) = (event_id IS NOT NULL))),
    CONSTRAINT comms_photos_kind_check CHECK (kind IN ('student_portrait', 'event', 'visit')),
    CONSTRAINT comms_photos_place_check CHECK (school_id IS NOT NULL OR centre_id IS NOT NULL),
    CONSTRAINT comms_photos_md5_check CHECK (((md5)::text ~ '^[0-9a-f]{32}$'::text)),
    CONSTRAINT comms_photos_portrait_fields_check CHECK (((((kind)::text = 'student_portrait'::text) = (student_id IS NOT NULL)) AND (((kind)::text = 'student_portrait'::text) = (variant IS NOT NULL)))),
    CONSTRAINT comms_photos_source_check CHECK ((((source)::text <> ''::text) AND (((source)::text = 'upload'::text) OR (source_ref IS NOT NULL)))),
    CONSTRAINT comms_photos_variant_check CHECK (variant IS NULL OR variant IN ('colour', 'bnw', 'cutout')),
    CONSTRAINT comms_photos_visit_fields_check CHECK ((((kind)::text = 'visit'::text) = (visit_id IS NOT NULL))),
    CONSTRAINT comms_photos_student_id_fkey FOREIGN KEY (student_id) REFERENCES student(id),
    CONSTRAINT comms_photos_school_id_fkey FOREIGN KEY (school_id) REFERENCES school(id),
    CONSTRAINT comms_photos_centre_id_fkey FOREIGN KEY (centre_id) REFERENCES centres(id),
    CONSTRAINT comms_photos_event_id_fkey FOREIGN KEY (event_id) REFERENCES comms_photo_events(id),
    CONSTRAINT comms_photos_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES lms_pm_school_visits(id),
    CONSTRAINT comms_photos_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES "user"(id) ON DELETE SET NULL,
    CONSTRAINT comms_photos_deleted_by_user_id_fkey FOREIGN KEY (deleted_by_user_id) REFERENCES "user"(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS comms_photos_s3_key_idx ON comms_photos (s3_key);
CREATE UNIQUE INDEX IF NOT EXISTS comms_photos_one_live_portrait_idx ON comms_photos (student_id, variant) WHERE (((kind)::text = 'student_portrait'::text) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS comms_photos_source_ref_idx ON comms_photos (source, source_ref) WHERE (source_ref IS NOT NULL);
CREATE INDEX IF NOT EXISTS comms_photos_school_live_idx ON comms_photos (school_id, kind) WHERE (deleted_at IS NULL);
CREATE INDEX IF NOT EXISTS comms_photos_centre_live_idx ON comms_photos (centre_id, kind) WHERE ((deleted_at IS NULL) AND (centre_id IS NOT NULL));
CREATE INDEX IF NOT EXISTS comms_photos_event_id_index ON comms_photos (event_id) WHERE (event_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS comms_photos_feed_idx ON comms_photos (updated_at, id);

CREATE TABLE IF NOT EXISTS comms_photo_students (
    id bigserial PRIMARY KEY,
    photo_id bigint NOT NULL,
    student_id bigint NOT NULL,
    added_by_email character varying(255) NOT NULL,
    added_by_user_id bigint,
    inserted_at timestamp(0) without time zone DEFAULT now() NOT NULL,
    CONSTRAINT comms_photo_students_photo_id_fkey FOREIGN KEY (photo_id) REFERENCES comms_photos(id) ON DELETE CASCADE,
    CONSTRAINT comms_photo_students_student_id_fkey FOREIGN KEY (student_id) REFERENCES student(id) ON DELETE CASCADE,
    CONSTRAINT comms_photo_students_added_by_user_id_fkey FOREIGN KEY (added_by_user_id) REFERENCES "user"(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS comms_photo_students_photo_student_idx ON comms_photo_students (photo_id, student_id);
CREATE INDEX IF NOT EXISTS comms_photo_students_student_id_index ON comms_photo_students (student_id);

-- Triggers (see the migration): updated_at kept current, tags touch their photo, an event photo
-- takes its event's school/centre (not a deleted event's), a centre must be in the school when the
-- place is set, no deleting an event with live photos.
CREATE OR REPLACE FUNCTION public.comms_photo_events_keep_live_photos()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM comms_photos WHERE event_id = NEW.id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'comms photo event % still has live photos; delete them first', NEW.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.comms_photo_events_move_photos()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE comms_photos SET school_id = NEW.school_id, centre_id = NEW.centre_id
  WHERE event_id = NEW.id;
  RETURN NULL;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.comms_photo_students_touch_photo()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  UPDATE comms_photos SET updated_at = (now() AT TIME ZONE 'UTC')
  WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.photo_id ELSE NEW.photo_id END;
  RETURN NULL;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.comms_photos_check_place()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  event_deleted_at timestamp;
BEGIN
  -- Nested: NEW.event_id exists only on comms_photos.
  IF TG_TABLE_NAME = 'comms_photos' THEN
    IF NEW.event_id IS NOT NULL THEN
      -- FOR SHARE: waits for a concurrent move of the event, so the photo can't keep a
      -- stale place. A live photo can't join (or be restored into) a deleted event.
      SELECT e.school_id, e.centre_id, e.deleted_at INTO NEW.school_id, NEW.centre_id, event_deleted_at
      FROM comms_photo_events e WHERE e.id = NEW.event_id FOR SHARE;
      IF event_deleted_at IS NOT NULL AND NEW.deleted_at IS NULL THEN
        RAISE EXCEPTION 'comms photo event % is deleted', NEW.event_id USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  -- Only when the place is set or changed: an admin may later move a centre to another
  -- school, and that must not stop old photos being deleted. An event photo's place comes
  -- from its event, which was checked when it was filed.
  IF TG_TABLE_NAME = 'comms_photos' THEN
    IF NEW.event_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.school_id IS NOT DISTINCT FROM OLD.school_id
    AND NEW.centre_id IS NOT DISTINCT FROM OLD.centre_id THEN
    RETURN NEW;
  END IF;
  IF NEW.school_id IS NOT NULL AND NEW.centre_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM centres c WHERE c.id = NEW.centre_id AND c.school_id = NEW.school_id
  ) THEN
    RAISE EXCEPTION 'comms photo centre % is not in school %', NEW.centre_id, NEW.school_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.comms_photos_touch()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at := (now() AT TIME ZONE 'UTC');
  RETURN NEW;
END;
$function$
;
DROP TRIGGER IF EXISTS comms_photo_events_check_place ON comms_photo_events;
CREATE TRIGGER comms_photo_events_check_place BEFORE INSERT OR UPDATE OF school_id, centre_id ON public.comms_photo_events FOR EACH ROW EXECUTE FUNCTION comms_photos_check_place();
DROP TRIGGER IF EXISTS comms_photo_events_keep_live_photos ON comms_photo_events;
CREATE TRIGGER comms_photo_events_keep_live_photos BEFORE UPDATE OF deleted_at ON public.comms_photo_events FOR EACH ROW WHEN (((old.deleted_at IS NULL) AND (new.deleted_at IS NOT NULL))) EXECUTE FUNCTION comms_photo_events_keep_live_photos();
DROP TRIGGER IF EXISTS comms_photo_events_move_photos ON comms_photo_events;
CREATE TRIGGER comms_photo_events_move_photos AFTER UPDATE OF school_id, centre_id ON public.comms_photo_events FOR EACH ROW WHEN (((old.school_id IS DISTINCT FROM new.school_id) OR (old.centre_id IS DISTINCT FROM new.centre_id))) EXECUTE FUNCTION comms_photo_events_move_photos();
DROP TRIGGER IF EXISTS comms_photo_events_touch ON comms_photo_events;
CREATE TRIGGER comms_photo_events_touch BEFORE UPDATE ON public.comms_photo_events FOR EACH ROW EXECUTE FUNCTION comms_photos_touch();
DROP TRIGGER IF EXISTS comms_photo_students_touch_photo ON comms_photo_students;
CREATE TRIGGER comms_photo_students_touch_photo AFTER INSERT OR DELETE ON public.comms_photo_students FOR EACH ROW EXECUTE FUNCTION comms_photo_students_touch_photo();
DROP TRIGGER IF EXISTS comms_photos_check_place ON comms_photos;
CREATE TRIGGER comms_photos_check_place BEFORE INSERT OR UPDATE OF event_id, school_id, centre_id, deleted_at ON public.comms_photos FOR EACH ROW EXECUTE FUNCTION comms_photos_check_place();
DROP TRIGGER IF EXISTS comms_photos_touch ON comms_photos;
CREATE TRIGGER comms_photos_touch BEFORE UPDATE ON public.comms_photos FOR EACH ROW EXECUTE FUNCTION comms_photos_touch();
