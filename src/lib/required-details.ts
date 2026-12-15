// The Required Details rule for JNV NVS (issue #645): the 13 details Avanti
// needs for every active Grade 11 and 12 Student, and which of them a Student
// is missing.
//
// One rule: whatever shows a missing detail asks this module and never decides
// "missing" on its own, so no two screens can disagree about a Student.
//
// A separate list from the physical-centre `INFO_ITEMS` in
// `data-completeness.ts`, which does not change. No server-only imports: the
// card is a client component.

import type { Student } from "@/components/StudentTable";

export interface RequiredDetail {
  /** Stable key: the Student column behind the detail, where there is one. */
  key: string;
  label: string;
}

interface RequiredDetailDefinition extends RequiredDetail {
  isFilled: (student: Student) => boolean;
}

function notBlank(value: unknown): boolean {
  return value != null && String(value).trim() !== "";
}

/** Stored text that is a whole number from 0 to 100; anything else is missing. */
function isGrade10Percentage(value: unknown): boolean {
  if (value == null) return false;
  const text = String(value).trim();
  return /^\d{1,3}$/.test(text) && Number(text) <= 100;
}

/**
 * The stored short form of a Student's G10 Board, or null when there is none.
 * "Others" names no board, so it counts as none.
 */
export function storedG10Board(value: string | null | undefined): string | null {
  const board = value?.trim();
  return board && board.toLowerCase() !== "others" ? board : null;
}

// The fixed list, in the order the card's "Missing:" line, the Edit Student
// banner and the download's Missing details column read it.
const REQUIRED_DETAILS: readonly RequiredDetailDefinition[] = [
  {
    key: "student_name",
    label: "Student Name",
    isFilled: (s) => notBlank(s.first_name) || notBlank(s.last_name),
  },
  { key: "grade", label: "Grade", isFilled: (s) => s.grade != null },
  {
    key: "date_of_birth",
    label: "Date of Birth",
    isFilled: (s) => notBlank(s.date_of_birth),
  },
  { key: "gender", label: "Gender", isFilled: (s) => notBlank(s.gender) },
  // Filled with or without the `PWD-` prefix: the prefix is CWSN's business.
  { key: "category", label: "Category", isFilled: (s) => notBlank(s.category) },
  { key: "phone", label: "Parents Phone Number", isFilled: (s) => notBlank(s.phone) },
  { key: "stream", label: "Exam Preparing For", isFilled: (s) => notBlank(s.stream) },
  {
    // Yes and No are both answers. Blank is missing even when the Category
    // starts with `PWD-`: only the stored CWSN says what was answered.
    key: "physically_handicapped",
    label: "CWSN",
    isFilled: (s) => s.physically_handicapped != null,
  },
  {
    key: "annual_family_income",
    label: "Annual Family Income",
    isFilled: (s) => notBlank(s.annual_family_income),
  },
  {
    key: "board_stream",
    label: "Board Stream",
    isFilled: (s) => notBlank(s.board_stream),
  },
  {
    key: "g10_board",
    label: "G10 board",
    isFilled: (s) => storedG10Board(s.g10_board) !== null,
  },
  {
    key: "percentage_in_grade_10_math",
    label: "Grade 10 % in Maths",
    isFilled: (s) => isGrade10Percentage(s.percentage_in_grade_10_math),
  },
  {
    key: "percentage_in_grade_10_science",
    label: "Grade 10 % in Science",
    isFilled: (s) => isGrade10Percentage(s.percentage_in_grade_10_science),
  },
];

const REQUIRED_GRADES: ReadonlySet<number> = new Set([11, 12]);

/** The rule covers active Grade 11 and 12 Students only. */
export function requiredDetailsApply(student: Student): boolean {
  if (student.status === "dropout") return false;
  return student.grade != null && REQUIRED_GRADES.has(Number(student.grade));
}

/**
 * The Required Details this Student is missing, in list order. Empty when the
 * rule does not apply to them.
 */
export function missingRequiredDetails(student: Student): RequiredDetail[] {
  if (!requiredDetailsApply(student)) return [];
  return REQUIRED_DETAILS.filter((detail) => !detail.isFilled(student)).map(
    ({ key, label }) => ({ key, label }),
  );
}
