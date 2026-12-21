// NVS exam rules (#613): the pure rules both the server and the browser apply
// to the Exam Data Tab. Client-safe: no database, permission or network
// imports here, and no clock — `today` (an IST date string, YYYY-MM-DD) is
// always passed in.

import type { ExamApplication } from "@/types/exam-data";

import { APPLICATION_NUMBER_MAX_LENGTH, compareExamNames } from "./competitive-exams";
import { PMU_PROGRAM_ID } from "./constants";
import { isDateString } from "./curriculum-date-helpers";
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

/** The Exam Preparing For streams, in list order; an exam (or a Student) with none comes after them. */
export const NVS_EXAM_PREPARING_FOR = ["Engineering", "Medical", "CA", "CLAT", "NDA"] as const;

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

/** The years an NVS Exam registration date may fall in. */
const REGISTRATION_YEAR_MIN = 2000;
const REGISTRATION_YEAR_MAX = 2100;

/**
 * Whether `value` is a whole registration date: a real `YYYY-MM-DD` day whose
 * year is 2000–2100. A date input being typed reports partial years such as
 * `0002-01-15` or `0202-01-15`, which are real days but never a registration
 * date, so both the admin screen and its API refuse them.
 */
export function isRegistrationDate(value: string): boolean {
  if (!isDateString(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= REGISTRATION_YEAR_MIN && year <= REGISTRATION_YEAR_MAX;
}

/**
 * Whether a registration window can be saved: Closes may not be before Opens.
 * One date alone is fine (the exam stays `dates_not_set`).
 */
export function isValidRegistrationWindow(exam: NvsExamWindow): boolean {
  return exam.opensOn == null || exam.closesOn == null || exam.opensOn <= exam.closesOn;
}

/** What an Admin may change on an NVS Exam: its visibility and the manual-off override behind *In To record*. */
export interface NvsExamSwitches {
  visible: boolean;
  /** `lms_nvs_exam_config.to_record_off`. */
  toRecordOff: boolean;
}

/** Whether an Admin may toggle *In To record*: only while the exam is visible and has opened. */
export function canToggleInToRecord(exam: NvsExamWindow & { visible: boolean }, today: string): boolean {
  return exam.visible && hasOpened(exam, today);
}

/** One `/admin/nvs-exams` change: new dates, visibility, or the *In To record* switch. */
export type NvsExamAdminChange =
  | { kind: "dates"; opensOn: string | null; closesOn: string | null }
  | { kind: "visible"; visible: boolean }
  | { kind: "inToRecord"; inToRecord: boolean };

/**
 * The switches after an Admin change (PRD §7 "Switch state"), or null when the
 * change is refused (toggling a hidden or not-opened exam):
 *
 * - toggle: `to_record_off` = the opposite of the requested state;
 * - dates: if the exam has not opened with the new dates, `to_record_off`
 *   becomes false; otherwise it is left as it is;
 * - hide: `visible` = false, `to_record_off` unchanged;
 * - make visible: `visible` = true, `to_record_off` = opened. Asking an exam
 *   that is already visible to be visible changes nothing.
 */
export function nvsExamSwitchesAfter(
  exam: NvsExamWindow & NvsExamSwitches,
  change: NvsExamAdminChange,
  today: string,
): NvsExamSwitches | null {
  const { visible, toRecordOff } = exam;
  switch (change.kind) {
    case "inToRecord":
      return canToggleInToRecord(exam, today) ? { visible, toRecordOff: !change.inToRecord } : null;
    case "dates": {
      const opened = hasOpened({ opensOn: change.opensOn, closesOn: change.closesOn }, today);
      return { visible, toRecordOff: opened && toRecordOff };
    }
    case "visible":
      if (!change.visible) return { visible: false, toRecordOff };
      if (visible) return { visible, toRecordOff };
      return { visible: true, toRecordOff: hasOpened(exam, today) };
  }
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

/** One `student_exam_record` row of a Student for the exam year, as the mapping reads it. */
export interface ExamRecordRow {
  id: number;
  /** The `exam` row. Both JEE Mains sessions share one. */
  examId: number;
  /** `application_status`: `applied`, else not applied. */
  status: string;
  applicationNumber: string | null;
  notAppliedReason: string | null;
  sessionsApplied: number[];
  /** `session_not_applied`: session number (as text) → its optional reason. */
  sessionNotApplied: Record<string, { reason: string | null }>;
}

/** What ties an NVS Exam to the rows behind it: its `exam` row and, for JEE Mains, its session. */
export interface NvsExamRecordKey {
  /** The NVS Exam id (`lms_nvs_exam_config.id`). */
  id: number;
  examId: number;
  session: number | null;
}

/** A Student's saved entries, keyed by NVS Exam id. An exam with no key is Not recorded. */
export interface ExamApplications {
  applications: Record<number, ExamApplication>;
  /** For a session that is not Applied: the number its `applied` row already holds. */
  sharedNumbers: Record<number, string>;
}

/**
 * The row an NVS Exam reads and writes, out of a Student's rows for the exam
 * year: their oldest `applied` row for the exam, else their oldest.
 */
export function examRecordTargetRow<T extends { id: number; examId: number; status: string }>(
  rows: readonly T[],
  examId: number,
): T | undefined {
  const oldestFirst = rows.filter((row) => row.examId === examId).sort((a, b) => a.id - b.id);
  return oldestFirst.find((row) => row.status === "applied") ?? oldestFirst[0];
}

const appliedEntry = (row: ExamRecordRow): ExamApplication => ({
  status: "applied",
  applicationNumber: row.applicationNumber,
  reason: null,
});

const notAppliedEntry = (reason: string | null | undefined): ExamApplication => ({
  status: "not_applied",
  applicationNumber: null,
  reason: reason ?? null,
});

/** What one row says about one NVS Exam: its entry, if any, and a number to offer, if any. */
interface RowReading {
  application?: ExamApplication;
  sharedNumber?: string;
}

/** An exam without a session: the row is the entry. */
function readWholeExam(row: ExamRecordRow): RowReading {
  return { application: row.status === "applied" ? appliedEntry(row) : notAppliedEntry(row.notAppliedReason) };
}

/**
 * The number an `applied` row offers its sessions that are not Applied, or
 * null. `visibleSessions` are the row's exam's sessions on the tab: the
 * number is offered only when the row names no session, or names at least
 * one of those, so a number held only for a hidden session never reaches a
 * visible one (#636).
 */
export function sharedApplicationNumber(
  row: { status: string; applicationNumber: string | null; sessionsApplied: readonly number[] },
  visibleSessions: ReadonlySet<number>,
): string | null {
  if (row.status !== "applied") return null;
  const numberIsVisible =
    row.sessionsApplied.length === 0 || row.sessionsApplied.some((applied) => visibleSessions.has(applied));
  return (numberIsVisible && storedText(row.applicationNumber)) || null;
}

/** One session of a row that covers several (JEE Mains). */
function readSession(row: ExamRecordRow, session: number, visibleSessions: ReadonlySet<number>): RowReading {
  if (row.status === "applied" && row.sessionsApplied.includes(session)) return { application: appliedEntry(row) };
  const notApplied = row.sessionNotApplied[String(session)];
  return {
    application: notApplied && notAppliedEntry(notApplied.reason),
    sharedNumber: sharedApplicationNumber(row, visibleSessions) ?? undefined,
  };
}

/** The sessions of one `exam` row among the given NVS Exams. */
export function sessionsOf(exams: readonly NvsExamRecordKey[], examId: number): Set<number> {
  return new Set(
    exams.flatMap((exam) => (exam.examId === examId && exam.session != null ? [exam.session] : [])),
  );
}

/**
 * One Student's Exam Application Status for each given NVS Exam, from their
 * `student_exam_record` rows of the exam year (PRD §5). Only the given exams
 * are mapped, so a hidden exam never gets an entry.
 *
 * - Exam without a session: `applied` → Applied with the row's number;
 *   anything else → Not applied with `not_applied_reason`.
 * - Exam with session `s` (JEE Mains): `s` in `sessions_applied` of an
 *   `applied` row → Applied; `"s"` a key of `session_not_applied` → Not
 *   applied with that reason; otherwise Not recorded. An `applied` row's one
 *   number is offered to every given session that is not Applied, so a row
 *   recorded elsewhere without sessions offers it to both; a row applied only
 *   for sessions not given (hidden) offers it to none.
 */
export function examApplicationsFor(
  rows: readonly ExamRecordRow[],
  exams: readonly NvsExamRecordKey[],
): ExamApplications {
  const result: ExamApplications = { applications: {}, sharedNumbers: {} };
  for (const exam of exams) {
    const row = examRecordTargetRow(rows, exam.examId);
    if (!row) continue;
    const { application, sharedNumber } =
      exam.session == null ? readWholeExam(row) : readSession(row, exam.session, sessionsOf(exams, exam.examId));
    if (application) result.applications[exam.id] = application;
    if (sharedNumber) result.sharedNumbers[exam.id] = sharedNumber;
  }
  return result;
}

/** How many listed Students stand where for one NVS Exam. */
export interface ExamApplicationCounts {
  /** The listed Students counted. */
  students: number;
  applied: number;
  notApplied: number;
  notRecorded: number;
  /** Applied + Not applied: the `x` of a card's `x of y recorded`. */
  recorded: number;
}

/** A listed Student as the counts read them. */
type CountedStudent = { applications: Record<number, ExamApplication> };

const noDraft = () => false;

/**
 * Counts the given listed Students' Exam Application Status for one NVS Exam.
 * A draft (Applied chosen in the browser, no valid number saved yet) counts
 * as Not recorded, whatever the server still holds for that Student.
 */
export function examApplicationCounts<S extends CountedStudent>(
  students: readonly S[],
  examId: number,
  isDraft: (student: S) => boolean = noDraft,
): ExamApplicationCounts {
  let applied = 0;
  let notApplied = 0;
  for (const student of students) {
    if (isDraft(student)) continue;
    const status = student.applications[examId]?.status;
    if (status === "applied") applied += 1;
    else if (status === "not_applied") notApplied += 1;
  }
  const recorded = applied + notApplied;
  return { students: students.length, applied, notApplied, notRecorded: students.length - recorded, recorded };
}

/**
 * The tiles' two lines for a picked NVS Exam: every listed Student, and, for
 * an exam with an Exam Preparing For stream, the Students with that stream.
 * An exam with no stream has no second line.
 */
export function examTileCounts<S extends CountedStudent & { examPreparingFor: string | null }>(
  students: readonly S[],
  exam: { id: number; examPreparingFor: string | null },
  isDraft: (student: S) => boolean = noDraft,
): { all: ExamApplicationCounts; stream: ExamApplicationCounts | null } {
  const stream = exam.examPreparingFor;
  return {
    all: examApplicationCounts(students, exam.id, isDraft),
    stream:
      stream == null
        ? null
        : examApplicationCounts(
            students.filter((student) => student.examPreparingFor === stream),
            exam.id,
            isDraft,
          ),
  };
}

/** Where a listed Student stands for one NVS Exam. */
export type ExamListStatus = "applied" | "not_applied" | "not_recorded";

/**
 * A listed Student's Exam Application Status for one NVS Exam as the list,
 * its filter and the download read it: a draft is Not recorded, whatever the
 * server still holds.
 */
export function examListStatus<S extends CountedStudent>(
  student: S,
  examId: number,
  isDraft: (student: S) => boolean = noDraft,
): ExamListStatus {
  if (isDraft(student)) return "not_recorded";
  return student.applications[examId]?.status ?? "not_recorded";
}

/** The status filter's values, in button order. */
export const EXAM_STATUS_FILTERS = ["all", "not_recorded", "applied", "not_applied"] as const;
export type ExamStatusFilter = (typeof EXAM_STATUS_FILTERS)[number];

/** The Exam Preparing For filter's value for Students with no stream. */
export const EXAM_PREPARING_FOR_NOT_SET = "not_set";

/**
 * Lists only the drafts that still need an application number (none typed, or
 * one already used for another exam): what the missing-number note's
 * `Show them` asks for. Not one of the status buttons.
 */
export const EXAM_DRAFTS_ONLY = "drafts";

/** What narrows the Students list of a picked NVS Exam. */
export interface ExamStudentFilters {
  status: ExamStatusFilter | typeof EXAM_DRAFTS_ONLY;
  /** "all", one of the Exam Preparing For streams, or `EXAM_PREPARING_FOR_NOT_SET`. */
  examPreparingFor: string;
  /** Matched against name, Student ID and APAAR ID, without regard to case. */
  search: string;
}

/** No filter: every listed Student. */
export const ALL_EXAM_STUDENTS: ExamStudentFilters = { status: "all", examPreparingFor: "all", search: "" };

/** A listed Student as the list filters read them. */
type FilteredStudent = CountedStudent & {
  name: string;
  studentId: string | null;
  apaarId: string | null;
  examPreparingFor: string | null;
};

/** Whether a Student passes the Exam Preparing For filter and the search: everything but the status. */
function matchesStreamAndSearch(student: FilteredStudent, filters: ExamStudentFilters): boolean {
  if (filters.examPreparingFor !== "all") {
    const stream = student.examPreparingFor ?? EXAM_PREPARING_FOR_NOT_SET;
    if (stream !== filters.examPreparingFor) return false;
  }
  const search = filters.search.trim().toLowerCase();
  if (search === "") return true;
  return [student.name, student.studentId, student.apaarId].some((value) => value?.toLowerCase().includes(search));
}

/**
 * The listed Students the filters leave, in the order given: status, Exam
 * Preparing For and search all have to match. A draft is Not recorded, and
 * `EXAM_DRAFTS_ONLY` leaves only the drafts that `needsNumber` picks (every
 * draft when left out). A draft whose save failed for another reason (a
 * server or network error) is not one of them.
 */
export function filterExamStudents<S extends FilteredStudent>(
  students: readonly S[],
  examId: number,
  filters: ExamStudentFilters,
  isDraft: (student: S) => boolean = noDraft,
  needsNumber: (student: S) => boolean = isDraft,
): S[] {
  const hasStatus = (student: S) => {
    if (filters.status === "all") return true;
    if (filters.status === EXAM_DRAFTS_ONLY) return needsNumber(student);
    return examListStatus(student, examId, isDraft) === filters.status;
  };
  return students.filter((student) => matchesStreamAndSearch(student, filters) && hasStatus(student));
}

/**
 * The count on each status filter button: how many Students that button
 * would list with the Exam Preparing For filter and the search as they are.
 */
export function examStatusFilterCounts<S extends FilteredStudent>(
  students: readonly S[],
  examId: number,
  filters: ExamStudentFilters,
  isDraft: (student: S) => boolean = noDraft,
): Record<ExamStatusFilter, number> {
  const counts = examApplicationCounts(
    students.filter((student) => matchesStreamAndSearch(student, filters)),
    examId,
    isDraft,
  );
  return { all: counts.students, not_recorded: counts.notRecorded, applied: counts.applied, not_applied: counts.notApplied };
}

/** The longest Not applied reason the DB Service stores. */
export const NOT_APPLIED_REASON_MAX_LENGTH = 1000;

/** Length as the DB Service counts it: characters, not UTF-16 units. */
const characterCount = (value: string) => [...value].length;

/** Text as it is stored: trimmed, and null when nothing is left. */
export function storedText(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

/** Whether an application number can be saved: 1 to 255 characters once trimmed. */
export function isValidApplicationNumber(value: string | null | undefined): boolean {
  const number = storedText(value);
  return number != null && characterCount(number) <= APPLICATION_NUMBER_MAX_LENGTH;
}

/** Whether a Not applied reason can be saved: optional, up to 1000 characters once trimmed. */
export function isValidNotAppliedReason(value: string | null | undefined): boolean {
  return characterCount(storedText(value) ?? "") <= NOT_APPLIED_REASON_MAX_LENGTH;
}

/** Whether two application numbers are the same number: compared trimmed and without regard to case. */
export function sameApplicationNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const [left, right] = [storedText(a), storedText(b)];
  return left != null && right != null && left.toLowerCase() === right.toLowerCase();
}
