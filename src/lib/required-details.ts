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
import {
  groupFilterKey,
  infoFilterKey,
  type CompletenessFilterKey,
  type CompletenessItem,
} from "@/lib/data-completeness";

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

/** The fields a Grade 10 % is stored in, as text. */
export const GRADE_10_PERCENTAGE_FIELDS = [
  "percentage_in_grade_10_math",
  "percentage_in_grade_10_science",
] as const;

/** A Student without their two Grade 10 % values, which only JNV NVS shows. */
export function withoutGrade10Percentages(student: Student): Student {
  const rest = { ...student };
  for (const field of GRADE_10_PERCENTAGE_FIELDS) delete rest[field];
  return rest;
}

export const GRADE_10_PERCENTAGE_ERROR = "Enter a whole number from 0 to 100";

/**
 * A Grade 10 % as it is stored, without leading zeros, or null when the value
 * is not a whole number from 0 to 100. The one check: what counts as missing,
 * what Edit Student shows and sends, and what the edit route accepts.
 */
export function grade10Percentage(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return /^\d{1,3}$/.test(text) && Number(text) <= 100 ? String(Number(text)) : null;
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
    isFilled: (s) => grade10Percentage(s.percentage_in_grade_10_math) !== null,
  },
  {
    key: "percentage_in_grade_10_science",
    label: "Grade 10 % in Science",
    isFilled: (s) => grade10Percentage(s.percentage_in_grade_10_science) !== null,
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

/**
 * The Required Details an edit would blank, as field → error. Keyed by the
 * field the edit carries: the whole Student Name travels as `first_name`.
 * Edit Student and the student edit route both refuse these, so a filled
 * detail can be changed but not emptied.
 */
export function blankedRequiredDetails(edit: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const { key, label } of REQUIRED_DETAILS) {
    const field = key === "student_name" ? "first_name" : key;
    if (Object.hasOwn(edit, field) && !notBlank(edit[field])) {
      errors[field] = `${label} is required`;
    }
  }
  return errors;
}

/** The NVS Data completeness section's numbers, for the Students in view. */
export interface NvsDataCompleteness {
  /** Students in view the rule applies to: active, Grade 11 or 12. */
  total: number;
  /** Students missing nothing. */
  completeCount: number;
  /** `completeCount` of `total`, rounded; 0 when there is nobody to count. */
  completePct: number;
  /** Share of (Student × detail) slots filled, rounded; 0 likewise. */
  infoPct: number;
  /** Details at least one Student is missing, worst first, ties in list order. */
  items: CompletenessItem[];
  /** Labels of the details nobody is missing, in list order. */
  completeLabels: string[];
}

/** The filter key behind the Incomplete chip and the Info label. */
export const INCOMPLETE_FILTER_KEY: CompletenessFilterKey = groupFilterKey("info");

function missingLabel(label: string): string {
  return `Missing ${label}`;
}

/**
 * True when this Student belongs in the list a chip opens: missing that detail,
 * or missing anything for Incomplete. An unknown key matches nobody.
 */
export function studentMatchesRequiredDetailsFilter(
  student: Student,
  filterKey: CompletenessFilterKey,
): boolean {
  const missing = missingRequiredDetails(student);
  if (filterKey === INCOMPLETE_FILTER_KEY) return missing.length > 0;
  return missing.some(({ key }) => infoFilterKey(key) === filterKey);
}

/**
 * A filter's wording, or null for a key that is not on the list. Read from the
 * fixed list rather than the chips on screen, so it still names a detail nobody
 * in view is missing.
 */
export function requiredDetailsFilterLabel(
  filterKey: CompletenessFilterKey,
): string | null {
  if (filterKey === INCOMPLETE_FILTER_KEY) return "Incomplete";
  const detail = REQUIRED_DETAILS.find(({ key }) => infoFilterKey(key) === filterKey);
  return detail ? missingLabel(detail.label) : null;
}

function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/** Counts the Students it is given, leaving out those the rule does not cover. */
export function buildNvsDataCompleteness(students: Student[]): NvsDataCompleteness {
  const counted = students.filter(requiredDetailsApply);
  const total = counted.length;
  if (total === 0) {
    return {
      total,
      completeCount: 0,
      completePct: 0,
      infoPct: 0,
      items: [],
      completeLabels: [],
    };
  }

  const missingByKey = new Map<string, number>();
  let completeCount = 0;
  let missingSlots = 0;
  for (const student of counted) {
    const missing = missingRequiredDetails(student);
    if (missing.length === 0) completeCount++;
    missingSlots += missing.length;
    for (const { key } of missing) {
      missingByKey.set(key, (missingByKey.get(key) ?? 0) + 1);
    }
  }

  const items: CompletenessItem[] = [];
  const completeLabels: string[] = [];
  for (const { key, label } of REQUIRED_DETAILS) {
    const missing = missingByKey.get(key);
    if (!missing) {
      completeLabels.push(label);
      continue;
    }
    items.push({
      key: infoFilterKey(key),
      label,
      missing,
      expected: total,
      filterLabel: missingLabel(label),
      // All 13 are required and editable, so neither mark would say anything.
      locked: false,
      required: false,
    });
  }
  // Array.sort is stable, so equal counts keep the list order.
  items.sort((a, b) => b.missing - a.missing);

  const slots = total * REQUIRED_DETAILS.length;
  return {
    total,
    completeCount,
    completePct: percent(completeCount, total),
    infoPct: percent(slots - missingSlots, slots),
    items,
    completeLabels,
  };
}
