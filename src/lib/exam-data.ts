import { examSessionsFor, LATEST_EXAM_YEAR, type ExamOption } from "@/lib/competitive-exams";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";
import { query } from "@/lib/db";
import { listNvsExams, type NvsExam } from "@/lib/nvs-exam-list";
import {
  compareNvsExams,
  examApplicationsFor,
  isExamDataStudent,
  isInToRecord,
  nvsExamName,
  nvsExamWindowState,
  storedText,
  type ExamRecordRow,
} from "@/lib/nvs-exam-rules";
import { getSchoolRoster } from "@/lib/school-students";
import { listExamOptions } from "@/lib/student-exam-records";
import { examPreparingFor } from "@/lib/test-attendance-rules";
import type {
  ExamDataResponse,
  ExamDataStudent,
  NvsExamAddableExam,
  NvsExamAdminExam,
  NvsExamAdminResponse,
} from "@/types/exam-data";

// Exam Data loader (#613): the Exam Data Tab's read model. Server-only. It
// never selects a password column: the roster is read without its
// exam-registration summaries, and the one `student_exam_record` read below
// names its columns.

export type ListedStudent = Omit<ExamDataStudent, "applications" | "sharedNumbers">;

/**
 * The School's listed Students, in roster order, or null when its roster has
 * none: the School page's rule for showing the Exam Data Tab
 * (`roster.some(isExamDataStudent)`), which the gate applies too. A roster row
 * with no student record cannot hold an Exam Application, so it is left out.
 */
export async function loadListedStudents(schoolId: string | number): Promise<ListedStudent[] | null> {
  const { students } = await getSchoolRoster(schoolId, { examRecords: false });
  if (!students.some(isExamDataStudent)) return null;
  return students
    .filter(isExamDataStudent)
    .map((student) => ({ student, id: Number(student.student_pk_id) }))
    .filter(({ student, id }) => student.student_pk_id != null && Number.isInteger(id) && id > 0)
    .map(({ student, id }) => ({
      id,
      name: [student.first_name, student.last_name].filter(Boolean).join(" "),
      studentId: storedText(student.student_id),
      apaarId: storedText(student.apaar_id),
      category: storedText(student.category),
      gender: storedText(student.gender),
      // One of the five streams, matched without regard to case; a blank or
      // unrecognised value is none ("Not set"), as on Test Attendance.
      examPreparingFor: examPreparingFor(student.stream),
    }));
}

/** The seven non-secret `student_exam_record` columns shared by Exam Data reads and saves. Never a password column. */
export interface ExamRecordDbFields {
  id: string | number;
  exam_id: string | number;
  application_status: string;
  application_number: string | null;
  not_applied_reason: string | null;
  sessions_applied: Array<string | number> | null;
  session_not_applied: Record<string, { reason: string | null }> | null;
}

/** Normalizes the seven shared `student_exam_record` columns from Postgres into an `ExamRecordRow`. */
export function normalizeExamRecordRow(row: ExamRecordDbFields): ExamRecordRow {
  return {
    id: Number(row.id),
    examId: Number(row.exam_id),
    status: row.application_status,
    applicationNumber: row.application_number,
    notAppliedReason: row.not_applied_reason,
    sessionsApplied: (row.sessions_applied ?? []).map(Number),
    sessionNotApplied: row.session_not_applied ?? {},
  };
}

interface ExamRecordDbRow extends ExamRecordDbFields {
  student_id: string | number;
}

/**
 * The one read of `student_exam_record`: these Students' rows for the exam
 * year and the given `exam` rows, by student id. Entries are read by Student,
 * not by School, so they follow a Student who moves. No password column.
 */
async function readExamRecords(studentIds: number[], examIds: number[]): Promise<Map<number, ExamRecordRow[]>> {
  const byStudent = new Map<number, ExamRecordRow[]>();
  if (studentIds.length === 0 || examIds.length === 0) return byStudent;
  const rows = await query<ExamRecordDbRow>(
    `SELECT ser.id,
            ser.student_id,
            ser.exam_id,
            ser.application_status,
            ser.application_number,
            ser.not_applied_reason,
            ser.sessions_applied,
            ser.session_not_applied
       FROM student_exam_record ser
      WHERE ser.student_id = ANY($1::bigint[])
        AND ser.exam_year = $2
        AND ser.exam_id = ANY($3::bigint[])
      ORDER BY ser.id`,
    [studentIds, LATEST_EXAM_YEAR, examIds],
  );
  for (const row of rows) {
    const studentId = Number(row.student_id);
    const record = normalizeExamRecordRow(row);
    const existing = byStudent.get(studentId);
    if (existing) existing.push(record);
    else byStudent.set(studentId, [record]);
  }
  return byStudent;
}

/** The year's visible NVS Exams, in list order. Hidden exams are nowhere on the tab. */
export async function loadVisibleNvsExams(): Promise<NvsExam[]> {
  return (await listNvsExams(LATEST_EXAM_YEAR)).filter((exam) => exam.visible).sort(compareNvsExams);
}

/** One Student's saved entries for the visible NVS Exams, read fresh. */
export async function loadStudentApplications(
  studentId: number,
  visibleExams: NvsExam[],
): Promise<Pick<ExamDataStudent, "id" | "applications" | "sharedNumbers">> {
  const records = await readExamRecords([studentId], [...new Set(visibleExams.map((exam) => exam.examId))]);
  return { id: studentId, ...examApplicationsFor(records.get(studentId) ?? [], visibleExams) };
}

/** The listed Students with their saved entries for the visible NVS Exams. */
async function loadStudents(listed: ListedStudent[], visibleExams: NvsExam[]): Promise<ExamDataStudent[]> {
  const records = await readExamRecords(
    listed.map((student) => student.id),
    [...new Set(visibleExams.map((exam) => exam.examId))],
  );
  return listed.map((student) => ({
    ...student,
    ...examApplicationsFor(records.get(student.id) ?? [], visibleExams),
  }));
}

/**
 * The tab's read model for one School and `today` (IST date): the visible
 * NVS Exams in list order and the School's listed Students (as the gate
 * read them). Hidden exams and their entries are nowhere in it. The caller
 * must already have run the gate.
 */
export async function loadExamData({
  listed,
  canEdit,
  today,
}: {
  listed: ListedStudent[];
  canEdit: boolean;
  today: string;
}): Promise<ExamDataResponse> {
  const visibleExams = await loadVisibleNvsExams();
  const session1ByExamId = new Map(
    visibleExams.filter((exam) => exam.session === 1).map((exam) => [exam.examId, exam.id]),
  );
  const exams = visibleExams.map((exam) => {
    const session1ExamId = exam.session != null && exam.session > 1 ? session1ByExamId.get(exam.examId) : undefined;
    return {
      id: exam.id,
      name: nvsExamName(exam.examName, exam.session),
      examPreparingFor: exam.examPreparingFor,
      opensOn: exam.opensOn,
      closesOn: exam.closesOn,
      inToRecord: isInToRecord(exam, today),
      ...(session1ExamId != null ? { session1ExamId } : {}),
    };
  });
  const students = await loadStudents(listed, visibleExams);
  return { examYear: LATEST_EXAM_YEAR, academicYear: CURRENT_ACADEMIC_YEAR, today, canEdit, exams, students };
}

/**
 * The exams an Admin can still add to the year's list: each competitive exam
 * in the `exam` table (given in competitive-exam order) that is not on it,
 * hidden NVS Exams counting as on it. An exam that runs in sessions is offered
 * once per session not on the list.
 */
function addableNvsExams(examOptions: readonly ExamOption[], onList: readonly NvsExam[]): NvsExamAddableExam[] {
  const taken = new Set(onList.map((exam) => `${exam.examId}:${exam.session ?? 0}`));
  return examOptions.flatMap(({ id, name }) => {
    const sessions = examSessionsFor(name);
    return (sessions.length ? sessions : [null])
      .filter((session) => !taken.has(`${id}:${session ?? 0}`))
      .map((session) => ({ examId: id, examSession: session, name: nvsExamName(name, session) }));
  });
}

/** One NVS Exam as the `/admin/nvs-exams` screen shows it for `today` (IST date). */
export function nvsExamAdminRow(exam: NvsExam, today: string): NvsExamAdminExam {
  return {
    id: exam.id,
    name: nvsExamName(exam.examName, exam.session),
    examPreparingFor: exam.examPreparingFor,
    opensOn: exam.opensOn,
    closesOn: exam.closesOn,
    windowState: nvsExamWindowState(exam, today),
    inToRecord: isInToRecord(exam, today),
    visible: exam.visible,
  };
}

/**
 * The `/admin/nvs-exams` screen's read model for `today` (IST date): every
 * NVS Exam of the year, hidden ones included, in list order, with its window
 * state and effective *In To record*, and the exams that can still be added.
 * The caller must already have run the admin guard.
 */
export async function loadNvsExamAdminList(today: string): Promise<NvsExamAdminResponse> {
  const [onList, examOptions] = await Promise.all([listNvsExams(LATEST_EXAM_YEAR), listExamOptions()]);
  const addableExams = addableNvsExams(examOptions, onList);
  const exams = [...onList].sort(compareNvsExams).map((exam) => nvsExamAdminRow(exam, today));
  return { examYear: LATEST_EXAM_YEAR, academicYear: CURRENT_ACADEMIC_YEAR, today, exams, addableExams };
}
