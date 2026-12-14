-- Mirrors db-service 20261214123329_create_g10_boards.exs at
-- 8243c51f22bd587a295c7a4099d3f745105d9f54 (avantifellows/db-service#921):
-- the G10 Board list (43 boards) that Edit Student, Add Student and Download
-- List read directly. db-service owns and migrates this table; LMS only reads it.
-- The PR's other migration (the one-time PWD- Category fix) repairs production
-- data and is not mirrored. Re-runnable.

CREATE TABLE IF NOT EXISTS g10_boards (
  id bigserial PRIMARY KEY,
  code varchar(255) NOT NULL,
  name varchar(255) NOT NULL,
  board_group varchar(255) NOT NULL,
  sort_order integer NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  search_aliases varchar(255)[] DEFAULT ARRAY[]::varchar[] NOT NULL,
  inserted_at timestamp(0) DEFAULT now() NOT NULL,
  updated_at timestamp(0) DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS g10_boards_code_unique ON g10_boards (code);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'g10_boards_board_group_check'
  ) THEN
    ALTER TABLE g10_boards
      ADD CONSTRAINT g10_boards_board_group_check
      CHECK (board_group IN ('National', 'State', 'Open schooling'));
  END IF;
END $$;

INSERT INTO g10_boards
  (code, name, board_group, sort_order, is_active, search_aliases, inserted_at, updated_at)
VALUES
  ('CBSE', 'Central Board of Secondary Education', 'National', 1, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('CISCE', 'Council for the Indian School Certificate Examinations', 'National', 2, true, ARRAY['ICSE']::varchar[], NOW(), NOW()),
  ('ASSEB', 'Assam State School Education Board', 'State', 3, true, ARRAY['SEBA']::varchar[], NOW(), NOW()),
  ('BSEB', 'Bihar School Examination Board', 'State', 4, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('UPMSP', 'Board of High School and Intermediate Education, Uttar Pradesh', 'State', 5, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('BSEH', 'Board of School Education Haryana', 'State', 6, true, ARRAY['HBSE']::varchar[], NOW(), NOW()),
  ('BSEAP', 'Board of Secondary Education, Andhra Pradesh', 'State', 7, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('MPBSE', 'Board of Secondary Education, Madhya Pradesh', 'State', 8, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('BOSEM', 'Board of Secondary Education, Manipur', 'State', 9, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('BSE Odisha', 'Board of Secondary Education, Odisha', 'State', 10, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('RBSE', 'Board of Secondary Education, Rajasthan', 'State', 11, true, ARRAY['BSER']::varchar[], NOW(), NOW()),
  ('BSE Telangana', 'Board of Secondary Education, Telangana', 'State', 12, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('CGBSE', 'Chhattisgarh Board of Secondary Education', 'State', 13, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('DBSE', 'Delhi Board of School Education', 'State', 14, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('GBSHSE', 'Goa Board of Secondary and Higher Secondary Education', 'State', 15, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('GSEB', 'Gujarat Secondary and Higher Secondary Education Board', 'State', 16, true, ARRAY['GSHSEB']::varchar[], NOW(), NOW()),
  ('HPBOSE', 'H.P. Board of School Education', 'State', 17, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('JKBOSE', 'J&K Board of School Education', 'State', 18, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('JAC', 'Jharkhand Academic Council', 'State', 19, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('KSEAB', 'Karnataka School Examination and Assessment Board', 'State', 20, true, ARRAY['KSEEB']::varchar[], NOW(), NOW()),
  ('KBPE', 'Kerala Board of Public Examination', 'State', 21, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('MSBSHSE', 'Maharashtra State Board of Secondary and Higher Secondary Education', 'State', 22, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('MBOSE', 'Meghalaya Board of School Education', 'State', 23, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('MBSE', 'Mizoram Board of School Education', 'State', 24, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('NBSE', 'Nagaland Board of School Education', 'State', 25, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('PSEB', 'Punjab School Education Board', 'State', 26, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('DGE TN', 'State Board of School Examinations (Secondary), Tamil Nadu', 'State', 27, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('TBSE', 'Tripura Board of Secondary Education', 'State', 28, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('UBSE', 'Uttarakhand Board of School Education', 'State', 29, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('WBBSE', 'West Bengal Board of Secondary Education', 'State', 30, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('APOSS', 'A.P. Open School Society', 'Open schooling', 31, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('BBOSE', 'Bihar Board of Open Schooling & Examination', 'Open schooling', 32, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('BOSSE', 'Board of Open Schooling & Skill Education', 'Open schooling', 33, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('CGSOS', 'Chhattisgarh State Open School', 'Open schooling', 34, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('GSOS', 'Gujarat State Open School', 'Open schooling', 35, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('HOS', 'Haryana Open School', 'Open schooling', 36, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('HPSOS', 'Himachal Pradesh State Open School', 'Open schooling', 37, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('MPSOS', 'M.P. State Open School Education Board', 'Open schooling', 38, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('NIOS', 'National Institute of Open Schooling', 'Open schooling', 39, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('Punjab Open School', 'Punjab Open School', 'Open schooling', 40, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('RSOS', 'Rajasthan State Open School', 'Open schooling', 41, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('TOSS', 'Telangana Open School Society', 'Open schooling', 42, true, ARRAY[]::varchar[], NOW(), NOW()),
  ('WBCROS', 'The West Bengal Council of Rabindra Open Schooling', 'Open schooling', 43, true, ARRAY[]::varchar[], NOW(), NOW())
ON CONFLICT (code) DO NOTHING;
