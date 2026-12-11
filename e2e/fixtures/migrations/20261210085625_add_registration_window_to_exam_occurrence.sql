-- Mirrors db-service 20261210085625_add_registration_window_to_exam_occurrence
-- from avantifellows/db-service#915 at e921a9ce725a76234124f1d6c597aef26fb964b3
-- (pg_dump-identical; see patterns/mirror-db-service-schema-in-e2e.md), which
-- db-dump.sql predates: an NVS Exam's registration window is two real dates
-- (registration_end_date was free text), and there is one occurrence per exam,
-- year and session (a missing session is indexed as 0).
-- Re-runnable: ADD COLUMN IF NOT EXISTS, the retype only while the column is
-- still text, and CREATE UNIQUE INDEX IF NOT EXISTS.

ALTER TABLE public.exam_occurrence
  ADD COLUMN IF NOT EXISTS registration_start_date date;

-- A blank string becomes NULL; anything else must already be a date Postgres
-- can read, as in db-service.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'exam_occurrence'
      AND column_name = 'registration_end_date'
      AND data_type <> 'date'
  ) THEN
    ALTER TABLE public.exam_occurrence
      ALTER COLUMN registration_end_date TYPE date
      USING NULLIF(btrim(registration_end_date), '')::date;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS exam_occurrence_exam_id_year_session_unique_index
  ON public.exam_occurrence USING btree (exam_id, year, COALESCE(exam_session, 0));
