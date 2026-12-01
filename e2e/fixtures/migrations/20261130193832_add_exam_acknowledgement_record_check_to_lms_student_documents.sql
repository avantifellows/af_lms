-- Mirrors db-service 20261130193832_add_exam_acknowledgement_record_check_to_lms_student_documents
-- (pg_dump-identical; see patterns/mirror-db-service-schema-in-e2e.md).
-- Re-runnable: DROP CONSTRAINT IF EXISTS before ADD CONSTRAINT.

ALTER TABLE public.lms_student_documents
  DROP CONSTRAINT IF EXISTS lms_student_documents_exam_acknowledgement_record_check;

ALTER TABLE public.lms_student_documents
  ADD CONSTRAINT lms_student_documents_exam_acknowledgement_record_check
  CHECK (document_type <> 'exam_acknowledgement' OR deleted_at IS NOT NULL OR student_exam_record_id IS NOT NULL);
