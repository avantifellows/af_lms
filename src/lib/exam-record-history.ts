import { query } from "@/lib/db";
import {
  EXAM_RECORD_HISTORY_LIMIT,
  sanitizeExamHistoryChanges,
  type ExamRecordHistoryEntry,
} from "@/lib/exam-record-history-format";

export { EXAM_RECORD_HISTORY_LIMIT };

// Server-only reader for `student_exam_record_history` (owned and written by
// the DB Service in the same transaction as every registration/acknowledgement
// change). Shared by the Exams tab and the Blended Learning JEE form (PR 4).

interface HistoryRow {
  id: string | number;
  student_id?: string | number;
  student_exam_record_id: string | number;
  action: string;
  source: string | null;
  actor_email: string | null;
  changes: unknown;
  document_id: string | number | null;
  inserted_at: Date | string;
  live_exam_name: string | null;
}

export interface ExamRecordHistoryResult {
  entries: ExamRecordHistoryEntry[];
  /** Exam id → name map covering every exam referenced in the returned history rows. */
  examNamesById: Record<number, string>;
  /** True when more than `limit` history rows exist for this Student. */
  truncated: boolean;
  /**
   * False when `student_exam_record_history` could not be read (e.g. db-service#889
   * migration not deployed yet). The caller still loads registrations and hides history.
   */
  available: boolean;
}

export interface BatchExamRecordHistoryResult {
  byStudent: Map<number, { entries: ExamRecordHistoryEntry[]; truncated: boolean }>;
  examNamesById: Record<number, string>;
  available: boolean;
}

function toNumber(value: string | number): number {
  return typeof value === "number" ? value : Number(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseChanges(raw: unknown): Record<string, unknown> {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return isPlainObject(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return isPlainObject(raw) ? raw : {};
}

function extractExamIds(changes: Record<string, unknown>): number[] {
  const pair = changes.exam_id;
  if (!Array.isArray(pair)) return [];
  const ids: number[] = [];
  for (const val of pair) {
    if (val === null || val === undefined) continue;
    const n = Number(val);
    if (Number.isInteger(n) && n > 0) ids.push(n);
  }
  return ids;
}

async function resolveExamNamesAndEntries(
  rows: HistoryRow[],
): Promise<{ entries: ExamRecordHistoryEntry[]; examNamesById: Record<number, string> }> {
  const parsedChanges = rows.map((row) => parseChanges(row.changes));

  // Collect every exam_id mentioned in `changes` so deleted registrations and
  // exam_id updates resolve to human exam names.
  const examIdSet = new Set<number>();
  const recordExamId = new Map<number, number>();
  for (let i = 0; i < rows.length; i += 1) {
    const ids = extractExamIds(parsedChanges[i]);
    for (const id of ids) examIdSet.add(id);
    const recId = toNumber(rows[i].student_exam_record_id);
    if (!recordExamId.has(recId) && ids.length > 0) {
      // For `created` [null, id] or `updated` [old, new], the last non-null id is newest;
      // for `deleted` [id, null], it's the only non-null id.
      recordExamId.set(recId, ids[ids.length - 1]);
    }
  }

  const examNamesById: Record<number, string> = {};
  if (examIdSet.size > 0) {
    const examRows = await query<{ id: string | number; name: string }>(
      `SELECT id, name FROM exam WHERE id = ANY($1::bigint[])`,
      [[...examIdSet]],
    );
    for (const exam of examRows) {
      examNamesById[toNumber(exam.id)] = exam.name;
    }
  }

  const entries: ExamRecordHistoryEntry[] = rows.map((row, index) => {
    const recordId = toNumber(row.student_exam_record_id);
    const fallbackExamId = recordExamId.get(recordId);
    const examName =
      row.live_exam_name ??
      (fallbackExamId !== undefined ? (examNamesById[fallbackExamId] ?? null) : null);

    return {
      id: toNumber(row.id),
      student_exam_record_id: recordId,
      action: row.action,
      source: row.source,
      actor_email: row.actor_email,
      changes: sanitizeExamHistoryChanges(parsedChanges[index]),
      document_id: row.document_id == null ? null : toNumber(row.document_id),
      inserted_at:
        row.inserted_at instanceof Date ? row.inserted_at.toISOString() : String(row.inserted_at),
      exam_name: examName,
    };
  });

  return { entries, examNamesById };
}

/**
 * Read a Student's exam registration & acknowledgement history directly from
 * Postgres, newest first, including rows for deleted registrations.
 */
export async function listExamRecordHistory(
  studentId: number,
  limit: number = EXAM_RECORD_HISTORY_LIMIT,
): Promise<{
  entries: ExamRecordHistoryEntry[];
  examNamesById: Record<number, string>;
  truncated: boolean;
}> {
  const allRows = await query<HistoryRow>(
    `SELECT h.id,
            h.student_exam_record_id,
            h.action,
            h.source,
            h.actor_email,
            h.changes,
            h.document_id,
            h.inserted_at AT TIME ZONE 'UTC' AS inserted_at,
            e.name AS live_exam_name
     FROM student_exam_record_history h
     LEFT JOIN student_exam_record ser ON ser.id = h.student_exam_record_id
     LEFT JOIN exam e ON e.id = ser.exam_id
     WHERE h.student_id = $1
     ORDER BY h.id DESC
     LIMIT $2`,
    [studentId, limit + 1],
  );

  const truncated = allRows.length > limit;
  const rows = truncated ? allRows.slice(0, limit) : allRows;
  const { entries, examNamesById } = await resolveExamNamesAndEntries(rows);
  return { entries, examNamesById, truncated };
}

/**
 * Fail-soft wrapper matching `attachAcknowledgements`: if the history table
 * does not exist yet (db-service#889 not deployed), log and return
 * `available: false` so the Exams tab still loads.
 */
export async function tryListExamRecordHistory(
  studentId: number,
  limit: number = EXAM_RECORD_HISTORY_LIMIT,
): Promise<ExamRecordHistoryResult> {
  try {
    const { entries, examNamesById, truncated } = await listExamRecordHistory(studentId, limit);
    return { entries, examNamesById, truncated, available: true };
  } catch (error) {
    console.error(
      "Failed to load exam record history:",
      error instanceof Error ? error.message : error,
    );
    return { entries: [], examNamesById: {}, truncated: false, available: false };
  }
}

/**
 * Batched fail-soft history read for a list of Students (one query + one exam
 * name lookup), capped at `limit` newest-first entries per Student. Used by
 * the Blended Learning JEE Form tab so listing a Mentor's or admin's Mentees
 * never fans out per Student.
 */
export async function tryListExamRecordHistoryForStudents(
  studentIds: number[],
  limit: number = EXAM_RECORD_HISTORY_LIMIT,
): Promise<BatchExamRecordHistoryResult> {
  const byStudent = new Map<number, { entries: ExamRecordHistoryEntry[]; truncated: boolean }>();
  if (studentIds.length === 0) return { byStudent, examNamesById: {}, available: true };

  try {
    const allRows = await query<HistoryRow>(
      `SELECT ranked.id,
              ranked.student_id,
              ranked.student_exam_record_id,
              ranked.action,
              ranked.source,
              ranked.actor_email,
              ranked.changes,
              ranked.document_id,
              ranked.inserted_at,
              ranked.live_exam_name
       FROM (
         SELECT h.id,
                h.student_id,
                h.student_exam_record_id,
                h.action,
                h.source,
                h.actor_email,
                h.changes,
                h.document_id,
                h.inserted_at AT TIME ZONE 'UTC' AS inserted_at,
                e.name AS live_exam_name,
                row_number() OVER (PARTITION BY h.student_id ORDER BY h.id DESC) AS newest
         FROM student_exam_record_history h
         LEFT JOIN student_exam_record ser ON ser.id = h.student_exam_record_id
         LEFT JOIN exam e ON e.id = ser.exam_id
         WHERE h.student_id = ANY($1::bigint[])
       ) ranked
       WHERE ranked.newest <= $2
       ORDER BY ranked.student_id, ranked.id DESC`,
      [studentIds, limit + 1],
    );

    const rowsByStudent = new Map<number, HistoryRow[]>();
    for (const row of allRows) {
      const sid = toNumber(row.student_id ?? 0);
      const list = rowsByStudent.get(sid) ?? [];
      list.push(row);
      rowsByStudent.set(sid, list);
    }

    const keptRows: HistoryRow[] = [];
    const truncatedStudents = new Set<number>();
    for (const [sid, list] of rowsByStudent) {
      if (list.length > limit) {
        truncatedStudents.add(sid);
        keptRows.push(...list.slice(0, limit));
      } else {
        keptRows.push(...list);
      }
    }

    const { entries, examNamesById } = await resolveExamNamesAndEntries(keptRows);
    for (let i = 0; i < keptRows.length; i += 1) {
      const sid = toNumber(keptRows[i].student_id ?? 0);
      const bucket = byStudent.get(sid) ?? { entries: [], truncated: truncatedStudents.has(sid) };
      bucket.entries.push(entries[i]);
      byStudent.set(sid, bucket);
    }

    return { byStudent, examNamesById, available: true };
  } catch (error) {
    console.error(
      "Failed to load exam record history:",
      error instanceof Error ? error.message : error,
    );
    return { byStudent: new Map(), examNamesById: {}, available: false };
  }
}
