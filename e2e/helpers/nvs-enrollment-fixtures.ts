import type { Pool } from "pg";

import { CURRENT_ACADEMIC_YEAR } from "../../src/lib/constants";
import {
  TEST_ATTENDANCE_SCHOOL_CODE,
  removeTestAttendanceFixture,
  seedTestAttendanceFixture,
  type NvsFixtureStudent,
} from "./test-attendance-fixtures";

// The NVS Enrollment journey's roster (#663), at the School and for the PMU
// Govt School User of the Test Attendance fixture. `nvs-enrollment.spec.ts`
// hand-counts its expected numbers from these rows: change one, recount there.

/** A Student's stored details; one left out is blank. */
interface StoredDetails {
  gender?: string;
  date_of_birth?: string;
  phone?: string;
  category?: string;
  physically_handicapped?: boolean;
  annual_family_income?: string;
  board_stream?: string;
  g10_board?: string;
  percentage_in_grade_10_math?: string;
  percentage_in_grade_10_science?: string;
}

interface EnrollmentStudent extends NvsFixtureStudent {
  details: StoredDetails;
  dropout?: true;
}

const ROSTER: readonly EnrollmentStudent[] = [
  // Complete.
  {
    email: "e2e-nvs-enrollment-1@test.local", first: "Asha", last: "Pillai", studentId: "E2E-NE-1", grade: 11, stream: "Engineering",
    details: {
      gender: "Female", date_of_birth: "2010-01-11", phone: "9000066301", category: "Gen", physically_handicapped: false,
      annual_family_income: "Less than Rs. 1,00,000", board_stream: "PCM", g10_board: "CBSE",
      percentage_in_grade_10_math: "0", percentage_in_grade_10_science: "100",
    },
  },
  // Missing CWSN, G10 board and Grade 10 % in Maths: the journey fills them.
  {
    email: "e2e-nvs-enrollment-2@test.local", first: "Bharat", last: "Rao", studentId: "E2E-NE-2", grade: 11, stream: "Engineering",
    details: {
      gender: "Male", date_of_birth: "2010-02-12", phone: "9000066302", category: "OBC",
      annual_family_income: "Rs. 1,00,000-2,00,000", board_stream: "PCM",
      percentage_in_grade_10_science: "78",
    },
  },
  // Missing Annual Family Income and G10 board: "Others" names no board.
  {
    email: "e2e-nvs-enrollment-3@test.local", first: "Chitra", last: "Rao", studentId: "E2E-NE-3", grade: 11, stream: "Medical",
    details: {
      gender: "Female", date_of_birth: "2010-03-13", phone: "9000066303", category: "SC", physically_handicapped: false,
      board_stream: "PCB", g10_board: "Others",
      percentage_in_grade_10_math: "55", percentage_in_grade_10_science: "66",
    },
  },
  // Missing CWSN, which a PWD- Category does not answer, and Grade 10 % in
  // Science, which is stored but not a whole number.
  {
    email: "e2e-nvs-enrollment-4@test.local", first: "Dev", last: "Rao", studentId: "E2E-NE-4", grade: 12, stream: "Engineering",
    details: {
      gender: "Male", date_of_birth: "2009-04-14", phone: "9000066304", category: "PWD-OBC",
      annual_family_income: "Rs. 1,00,000-2,00,000", board_stream: "PCM", g10_board: "RBSE",
      percentage_in_grade_10_math: "72", percentage_in_grade_10_science: "91.5",
    },
  },
  // Missing Parents Phone Number and CWSN.
  {
    email: "e2e-nvs-enrollment-5@test.local", first: "Esha", last: "Pillai", studentId: "E2E-NE-5", grade: 12, stream: "Medical",
    details: {
      gender: "Female", date_of_birth: "2009-05-15", category: "ST",
      annual_family_income: "Less than Rs. 1,00,000", board_stream: "PCB", g10_board: "CBSE",
      percentage_in_grade_10_math: "81", percentage_in_grade_10_science: "83",
    },
  },
  // Every detail blank, but nothing is asked of another grade or a dropout.
  {
    email: "e2e-nvs-enrollment-6@test.local", first: "Farhan", last: "Khan", studentId: "E2E-NE-6", grade: 10, batchGrade: 11, stream: "Engineering",
    details: {},
  },
  {
    email: "e2e-nvs-enrollment-7@test.local", first: "Gita", last: "Sen", studentId: "E2E-NE-7", grade: 12, stream: "Medical",
    details: {},
    dropout: true,
  },
];

/**
 * The current School `enrollment_record` the edit route finds a Student's School
 * by. Every enrolled Student has one; the Test Attendance fixture leaves it out,
 * and its clean-up takes it away.
 */
export async function enrolAtNvsSchool(pool: Pool, studentIds: readonly string[]): Promise<void> {
  await pool.query(
    `INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, start_date, inserted_at, updated_at)
     SELECT st.user_id, sc.id, 'school', $2, true, DATE '2026-04-01', (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC')
       FROM student st, school sc
      WHERE st.student_id = ANY($3) AND sc.code = $1`,
    [TEST_ATTENDANCE_SCHOOL_CODE, CURRENT_ACADEMIC_YEAR, studentIds],
  );
}

async function storeDetails(pool: Pool, { studentId, details }: EnrollmentStudent): Promise<void> {
  await pool.query(
    `UPDATE "user" u SET gender = $2, date_of_birth = $3::date, phone = $4
       FROM student st WHERE st.user_id = u.id AND st.student_id = $1`,
    [studentId, details.gender, details.date_of_birth, details.phone],
  );
  await pool.query(
    `UPDATE student
        SET category = $2, physically_handicapped = $3, annual_family_income = $4, board_stream = $5,
            g10_board = $6, percentage_in_grade_10_math = $7, percentage_in_grade_10_science = $8
      WHERE student_id = $1`,
    [
      studentId,
      details.category,
      details.physically_handicapped,
      details.annual_family_income,
      details.board_stream,
      details.g10_board,
      details.percentage_in_grade_10_math,
      details.percentage_in_grade_10_science,
    ],
  );
}

/** As the DB Service leaves a dropout: the status set, every enrollment ended. */
async function dropOut(pool: Pool, studentId: string): Promise<void> {
  await pool.query(`UPDATE student SET status = 'dropout' WHERE student_id = $1`, [studentId]);
  await pool.query(
    `UPDATE enrollment_record er SET is_current = false, end_date = DATE '2026-08-01'
       FROM student st WHERE st.user_id = er.user_id AND st.student_id = $1`,
    [studentId],
  );
}

/** Seed the roster, replacing what an earlier run left of it. */
export async function seedNvsEnrollmentFixture(pool: Pool): Promise<void> {
  await seedTestAttendanceFixture(pool, ROSTER);
  await enrolAtNvsSchool(pool, ROSTER.map(({ studentId }) => studentId));
  for (const student of ROSTER) {
    await storeDetails(pool, student);
    if (student.dropout) await dropOut(pool, student.studentId);
  }
}

/** Remove everything {@link seedNvsEnrollmentFixture} added. */
export async function removeNvsEnrollmentFixture(pool: Pool): Promise<void> {
  await removeTestAttendanceFixture(pool, ROSTER);
}
