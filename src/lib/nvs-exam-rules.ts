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

/** Where an NVS Exam's registration window stands on a given IST day. */
export type NvsExamWindowState = "dates_not_set" | "opening_soon" | "open" | "closed";

/**
 * Window state for `today` (IST): `dates_not_set` while either date is
 * missing, `opening_soon` before Opens, `open` from Opens through Closes
 * (the closing date is inclusive), `closed` from the day after.
 */
export function nvsExamWindowState(exam: NvsExamWindow, today: string): NvsExamWindowState {
  if (exam.opensOn == null || exam.closesOn == null) return "dates_not_set";
  if (today < exam.opensOn) return "opening_soon";
  return today <= exam.closesOn ? "open" : "closed";
}

/** A calendar date (YYYY-MM-DD) as a day count, so two dates subtract without any time zone. */
function dayNumber(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/**
 * Days left to register: Closes − `today` in IST calendar days, 0 on the
 * closing day. Null unless the window is open.
 */
export function registrationDaysLeft(exam: NvsExamWindow, today: string): number | null {
  if (exam.closesOn == null || nvsExamWindowState(exam, today) !== "open") return null;
  return dayNumber(exam.closesOn) - dayNumber(today);
}

/** At or below this many days left, a To record card turns red. */
const CLOSING_SOON_DAYS = 7;

/** A To record card's colour and its one state line. */
export interface ToRecordCardState {
  tone: "green" | "red" | "amber";
  line: string;
}

/**
 * State of a To record card for an exam that has opened: green while more
 * than 7 days are left, red from 7 days down to the closing day, amber once
 * registration has closed (the exam stays in To record until an Admin
 * switches it off).
 */
export function toRecordCardState(exam: NvsExamWindow, today: string): ToRecordCardState {
  const daysLeft = registrationDaysLeft(exam, today);
  if (daysLeft == null) return { tone: "amber", line: "Registration closed · finish recording" };
  if (daysLeft > CLOSING_SOON_DAYS) return { tone: "green", line: `Open · ${daysLeft} days left` };
  if (daysLeft === 0) return { tone: "red", line: "Closes today" };
  return { tone: "red", line: `Closes in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}` };
}

/** The four sections of the Exam Data Tab's overview. */
export interface NvsExamOverview<T> {
  /** *In To record* exams: open ones, closing soonest first; then closed ones, most recently closed first. */
  toRecord: T[];
  /** Both dates set and Opens in the future, opening soonest first. */
  openingSoon: T[];
  /** Opened and not *In To record*: still open to recording and corrections. In list order. */
  otherExams: T[];
  /** Missing either date. In list order. */
  datesNotAnnounced: T[];
}

/**
 * Splits the visible NVS Exams (given in list order) into the overview's
 * sections for `today` (IST). Every exam lands in exactly one section; exams
 * with the same date keep their list order.
 */
export function nvsExamOverview<T extends NvsExamWindow & { inToRecord: boolean }>(
  exams: readonly T[],
  today: string,
): NvsExamOverview<T> {
  const open: T[] = [];
  const closed: T[] = [];
  const overview: NvsExamOverview<T> = { toRecord: [], openingSoon: [], otherExams: [], datesNotAnnounced: [] };

  for (const exam of exams) {
    const state = nvsExamWindowState(exam, today);
    if (state === "dates_not_set") overview.datesNotAnnounced.push(exam);
    else if (state === "opening_soon") overview.openingSoon.push(exam);
    else if (!exam.inToRecord) overview.otherExams.push(exam);
    else (state === "open" ? open : closed).push(exam);
  }

  // Dates are YYYY-MM-DD, so they order as text; Array.prototype.sort is stable.
  const byDate = (a: string | null, b: string | null) => (a ?? "").localeCompare(b ?? "");
  open.sort((a, b) => byDate(a.closesOn, b.closesOn));
  closed.sort((a, b) => byDate(b.closesOn, a.closesOn));
  overview.toRecord = [...open, ...closed];
  overview.openingSoon.sort((a, b) => byDate(a.opensOn, b.opensOn));
  return overview;
}
