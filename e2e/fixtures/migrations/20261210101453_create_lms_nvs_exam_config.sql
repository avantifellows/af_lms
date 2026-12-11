-- Mirrors db-service 20261210101453_create_lms_nvs_exam_config
-- from avantifellows/db-service#915 at e921a9ce725a76234124f1d6c597aef26fb964b3
-- (af_lms#629; pg_dump-identical, and the seed gives the same rows; see
-- patterns/mirror-db-service-schema-in-e2e.md), which db-dump.sql predates.
-- lms_nvs_exam_config is LMS-owned (af_lms writes it directly): one row per
-- NVS Exam, holding its Exam Preparing For, visibility and the manual-off
-- override of "In To record". Seeds the 15 starting NVS Exams for exam year
-- 2027: an exam_occurrence (no registration dates) and a config row (visible,
-- override off) for each; an exam name missing from the dump is skipped.
-- Needs exam_occurrence_exam_id_year_session_unique_index from
-- 20261210085625_add_registration_window_to_exam_occurrence.sql.
-- db-service's `SET LOCAL lock_timeout` is left out: it is not schema.
-- Re-runnable: IF NOT EXISTS, DROP before ADD, and ON CONFLICT DO NOTHING.

CREATE TABLE IF NOT EXISTS public.lms_nvs_exam_config (
    id bigserial PRIMARY KEY,
    exam_occurrence_id bigint NOT NULL
      CONSTRAINT lms_nvs_exam_config_exam_occurrence_id_fkey
      REFERENCES public.exam_occurrence(id),
    exam_preparing_for character varying(255),
    visible boolean DEFAULT true NOT NULL,
    to_record_off boolean DEFAULT false NOT NULL,
    updated_by character varying(255),
    inserted_at timestamp(0) without time zone DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL,
    updated_at timestamp(0) without time zone DEFAULT (now() AT TIME ZONE 'UTC') NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS lms_nvs_exam_config_exam_occurrence_id_index
  ON public.lms_nvs_exam_config USING btree (exam_occurrence_id);

ALTER TABLE public.lms_nvs_exam_config
  DROP CONSTRAINT IF EXISTS lms_nvs_exam_config_exam_preparing_for_check;

ALTER TABLE public.lms_nvs_exam_config
  ADD CONSTRAINT lms_nvs_exam_config_exam_preparing_for_check
  CHECK (exam_preparing_for IS NULL OR exam_preparing_for IN ('Engineering', 'Medical', 'CA', 'CLAT', 'NDA'));

INSERT INTO public.exam_occurrence (exam_id, year, exam_session, inserted_at, updated_at)
SELECT e.id, 2027, s.exam_session, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC'
FROM (
  VALUES
    ('JEE Mains', 1),
    ('JEE Mains', 2),
    ('JEE Advanced', NULL::integer),
    ('KCET', NULL::integer),
    ('MHT CET', NULL::integer),
    ('GUJCET', NULL::integer),
    ('WBJEE', NULL::integer),
    ('NEET', NULL::integer),
    ('CA', NULL::integer),
    ('CLAT', NULL::integer),
    ('NDA', NULL::integer),
    ('CUET', NULL::integer),
    ('NIFTEE', NULL::integer),
    ('NCHMJEE', NULL::integer),
    ('NEST', NULL::integer)
) AS s(exam_name, exam_session)
JOIN (
  SELECT DISTINCT ON (name) id, name
  FROM public.exam
  ORDER BY name, id
) e ON e.name = s.exam_name
ON CONFLICT (exam_id, year, COALESCE(exam_session, 0)) DO NOTHING;

INSERT INTO public.lms_nvs_exam_config (
  exam_occurrence_id,
  exam_preparing_for,
  visible,
  to_record_off,
  inserted_at,
  updated_at
)
SELECT
  eo.id,
  s.exam_preparing_for,
  true,
  false,
  now() AT TIME ZONE 'UTC',
  now() AT TIME ZONE 'UTC'
FROM (
  VALUES
    ('JEE Mains', 1, 'Engineering'),
    ('JEE Mains', 2, 'Engineering'),
    ('JEE Advanced', NULL::integer, 'Engineering'),
    ('KCET', NULL::integer, 'Engineering'),
    ('MHT CET', NULL::integer, 'Engineering'),
    ('GUJCET', NULL::integer, 'Engineering'),
    ('WBJEE', NULL::integer, 'Engineering'),
    ('NEET', NULL::integer, 'Medical'),
    ('CA', NULL::integer, 'CA'),
    ('CLAT', NULL::integer, 'CLAT'),
    ('NDA', NULL::integer, 'NDA'),
    ('CUET', NULL::integer, NULL::varchar),
    ('NIFTEE', NULL::integer, NULL::varchar),
    ('NCHMJEE', NULL::integer, NULL::varchar),
    ('NEST', NULL::integer, NULL::varchar)
) AS s(exam_name, exam_session, exam_preparing_for)
JOIN (
  SELECT DISTINCT ON (name) id, name
  FROM public.exam
  ORDER BY name, id
) e ON e.name = s.exam_name
JOIN public.exam_occurrence eo
  ON eo.exam_id = e.id
 AND eo.year = 2027
 AND COALESCE(eo.exam_session, 0) = COALESCE(s.exam_session, 0)
ON CONFLICT (exam_occurrence_id) DO NOTHING;
