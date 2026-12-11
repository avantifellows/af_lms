// NVS exam rules (#613): the pure rules both the server and the browser apply
// to the Exam Data Tab. Client-safe: no database, permission or network
// imports here, and no clock — `today` (an IST date string, YYYY-MM-DD) is
// always passed in.

import { compareExamNames } from "./competitive-exams";
import { PMU_PROGRAM_ID } from "./constants";
import { studentHasCurrentProgram } from "./enrollment-stats";

/** The only grade the Exam Data Tab lists. */
const EXAM_DATA_GRADE = 12;

/** The roster fields the listed-Student rule reads. */
export interface ExamDataRosterStudent {
  status?: string | null;
  grade: number | null;
  program_id: number | null;
  student_program_ids?: Array<number | string> | null;
}

/**
 * Whether a School roster Student is a listed Student of the Exam Data Tab:
 * not dropped out, in a current JNV NVS batch, Grade 12. The School roster is
 * already the current academic year's (`CURRENT_ACADEMIC_YEAR`, 2026-2027).
 * The School page uses it to decide whether the tab shows, so it must agree
 * with what the server lists.
 */
export function isExamDataStudent(student: ExamDataRosterStudent): boolean {
  return (
    student.status !== "dropout" &&
    studentHasCurrentProgram(student, PMU_PROGRAM_ID) &&
    student.grade != null &&
    Number(student.grade) === EXAM_DATA_GRADE
  );
}

/** An NVS Exam's name: its `exam.name`, plus " Session N" when its occurrence has a session. */
export function nvsExamName(examName: string, session: number | null): string {
  return session == null ? examName : `${examName} Session ${session}`;
}

/** Exam Preparing For values of an NVS Exam, in list order; an exam with none comes after them. */
const NVS_EXAM_PREPARING_FOR = ["Engineering", "Medical", "CA", "CLAT", "NDA"] as const;

/** The fields that decide an NVS Exam's place in the list. */
export interface NvsExamOrderFields {
  examName: string;
  session: number | null;
  examPreparingFor: string | null;
}

function preparingForRank(value: string | null): number {
  const rank = (NVS_EXAM_PREPARING_FOR as readonly string[]).indexOf(value ?? "");
  return rank === -1 ? NVS_EXAM_PREPARING_FOR.length : rank;
}

/**
 * NVS Exam list order: Exam Preparing For (Engineering, Medical, CA, CLAT,
 * NDA, none), then the existing competitive-exam order, then session.
 */
export function compareNvsExams(a: NvsExamOrderFields, b: NvsExamOrderFields): number {
  return (
    preparingForRank(a.examPreparingFor) - preparingForRank(b.examPreparingFor) ||
    compareExamNames(a.examName, b.examName) ||
    (a.session ?? 0) - (b.session ?? 0)
  );
}

/** An NVS Exam's registration window, as IST calendar dates (YYYY-MM-DD); null = not set. */
export interface NvsExamWindow {
  opensOn: string | null;
  closesOn: string | null;
}

/**
 * Whether an NVS Exam's registration has opened: both dates set and Opens on
 * or before `today` (IST). It stays opened after Closes.
 */
export function hasOpened(exam: NvsExamWindow, today: string): boolean {
  return exam.opensOn != null && exam.closesOn != null && exam.opensOn <= today;
}

/**
 * Effective *In To record*: visible AND opened AND NOT switched off
 * (`to_record_off`). It turns on by itself at Opens and never off by itself.
 */
export function isInToRecord(
  exam: NvsExamWindow & { visible: boolean; toRecordOff: boolean },
  today: string,
): boolean {
  return exam.visible && hasOpened(exam, today) && !exam.toRecordOff;
}
