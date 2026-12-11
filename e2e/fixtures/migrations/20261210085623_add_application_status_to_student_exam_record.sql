-- Mirrors db-service 20261210085623_add_application_status_to_student_exam_record
-- from avantifellows/db-service#915 at e921a9ce725a76234124f1d6c597aef26fb964b3
-- (pg_dump-identical; see patterns/mirror-db-service-schema-in-e2e.md), which
-- db-dump.sql predates: an Exam Application is Applied or Not applied, with an
-- optional reason, and JEE Mains can be not applied per session
-- ({"2": {"reason": "Fee not paid"}}). Existing rows read 'applied' through the
-- column default.
-- Re-runnable: ADD COLUMN IF NOT EXISTS and DROP CONSTRAINT IF EXISTS before ADD.

ALTER TABLE public.student_exam_record
  ADD COLUMN IF NOT EXISTS application_status character varying(255) DEFAULT 'applied' NOT NULL,
  ADD COLUMN IF NOT EXISTS not_applied_reason text,
  ADD COLUMN IF NOT EXISTS session_not_applied jsonb;

ALTER TABLE public.student_exam_record
  DROP CONSTRAINT IF EXISTS student_exam_record_application_status_check;

ALTER TABLE public.student_exam_record
  ADD CONSTRAINT student_exam_record_application_status_check
  CHECK (application_status IN ('applied', 'not_applied'));
