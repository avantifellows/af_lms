-- Mirrors db-service 20261130193835_create_student_exam_record_history
-- (pg_dump-identical; see patterns/mirror-db-service-schema-in-e2e.md).
-- Re-runnable: IF NOT EXISTS, CREATE OR REPLACE FUNCTION, and DROP before ADD.

CREATE TABLE IF NOT EXISTS public.student_exam_record_history (
    id bigserial PRIMARY KEY,
    student_exam_record_id bigint NOT NULL,
    student_id bigint NOT NULL,
    action character varying(255) NOT NULL,
    source character varying(255),
    actor_email character varying(255),
    changes jsonb DEFAULT '{}'::jsonb NOT NULL,
    document_id bigint,
    inserted_at timestamp(0) without time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS student_exam_record_history_student_exam_record_id_id_index
  ON public.student_exam_record_history USING btree (student_exam_record_id, id);

CREATE INDEX IF NOT EXISTS student_exam_record_history_student_id_id_index
  ON public.student_exam_record_history USING btree (student_id, id);

ALTER TABLE public.student_exam_record_history
  DROP CONSTRAINT IF EXISTS student_exam_record_history_action_check;

ALTER TABLE public.student_exam_record_history
  ADD CONSTRAINT student_exam_record_history_action_check
  CHECK (action IN ('created', 'updated', 'deleted', 'document_added', 'document_replaced', 'document_retired', 'document_removed'));

CREATE OR REPLACE FUNCTION public.student_exam_record_history_protect_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'student_exam_record_history rows are append-only'
    USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS student_exam_record_history_immutable ON public.student_exam_record_history;

CREATE TRIGGER student_exam_record_history_immutable
  BEFORE UPDATE OR DELETE ON public.student_exam_record_history
  FOR EACH ROW EXECUTE FUNCTION public.student_exam_record_history_protect_immutable();
