-- Mirrors db-service 20261125120000_add_exam_link_to_lms_student_documents
-- (pg_dump-identical; see patterns/mirror-db-service-schema-in-e2e.md).
-- Re-runnable: IF NOT EXISTS and DROP CONSTRAINT IF EXISTS before ADD CONSTRAINT.

ALTER TABLE public.lms_student_documents
  ADD COLUMN IF NOT EXISTS student_exam_record_id bigint,
  ADD COLUMN IF NOT EXISTS exam_session integer;

ALTER TABLE public.lms_student_documents
  DROP CONSTRAINT IF EXISTS lms_student_documents_student_exam_record_id_fkey;

ALTER TABLE public.lms_student_documents
  ADD CONSTRAINT lms_student_documents_student_exam_record_id_fkey
  FOREIGN KEY (student_exam_record_id) REFERENCES public.student_exam_record(id) ON DELETE SET NULL;

ALTER TABLE public.lms_student_documents
  DROP CONSTRAINT IF EXISTS lms_student_documents_exam_session_check;

ALTER TABLE public.lms_student_documents
  ADD CONSTRAINT lms_student_documents_exam_session_check
  CHECK (exam_session IS NULL OR exam_session BETWEEN 1 AND 4);

CREATE INDEX IF NOT EXISTS lms_student_documents_student_exam_record_id_index
  ON public.lms_student_documents USING btree (student_exam_record_id);

CREATE UNIQUE INDEX IF NOT EXISTS lms_student_documents_active_exam_slot_index
  ON public.lms_student_documents USING btree (student_exam_record_id, COALESCE(exam_session, 0))
  WHERE deleted_at IS NULL AND student_exam_record_id IS NOT NULL;
