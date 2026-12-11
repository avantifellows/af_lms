import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));

import { query } from "@/lib/db";
import {
  EXAM_RECORD_HISTORY_LIMIT,
  listExamRecordHistory,
  tryListExamRecordHistory,
} from "./exam-record-history";

const mockQuery = vi.mocked(query);

beforeEach(() => {
  mockQuery.mockReset();
});

describe("listExamRecordHistory", () => {
  it("queries history newest first with cap and resolves exam names including deleted records", async () => {
    mockQuery
      .mockResolvedValueOnce([
        {
          id: "20",
          student_exam_record_id: "11",
          action: "deleted",
          source: "exams_tab",
          actor_email: "teacher@avantifellows.org",
          changes: { exam_id: [2, null], application_number: ["NEET9", null] },
          document_id: null,
          inserted_at: new Date("2026-12-01T10:05:00Z"),
          live_exam_name: null,
        },
        {
          id: "19",
          student_exam_record_id: "11",
          action: "document_retired",
          source: "exams_tab",
          actor_email: "teacher@avantifellows.org",
          changes: { document_id: 501, exam_session: null, reason: "registration_deleted" },
          document_id: "501",
          inserted_at: new Date("2026-12-01T10:05:00Z"),
          live_exam_name: null,
        },
        {
          id: "18",
          student_exam_record_id: "10",
          action: "updated",
          source: "exams_tab",
          actor_email: "teacher@avantifellows.org",
          changes: { exam_year: [2026, 2027] },
          document_id: null,
          inserted_at: new Date("2026-12-01T09:00:00Z"),
          live_exam_name: "JEE Mains",
        },
      ])
      .mockResolvedValueOnce([{ id: "2", name: "NEET" }]);

    const result = await listExamRecordHistory(7);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/FROM student_exam_record_history h/);
    expect(sql).toMatch(/LEFT JOIN student_exam_record/);
    expect(sql).toMatch(/ORDER BY h\.id DESC/);
    expect(params).toEqual([7, EXAM_RECORD_HISTORY_LIMIT + 1]);

    expect(result.truncated).toBe(false);
    expect(result.examNamesById).toEqual({ 2: "NEET" });
    expect(result.entries.map((e) => [e.id, e.exam_name])).toEqual([
      [20, "NEET"],
      [19, "NEET"],
      [18, "JEE Mains"],
    ]);
  });

  it("sets truncated only when more than limit rows exist and slices to limit", async () => {
    const makeRow = (id: number, examId?: number) => ({
      id: String(id),
      student_exam_record_id: "10",
      action: "updated",
      source: "exams_tab",
      actor_email: "teacher@avantifellows.org",
      changes: examId ? { exam_id: [null, examId] } : { exam_year: [2026, 2027] },
      document_id: null,
      inserted_at: "2026-12-01T09:00:00.000Z",
      live_exam_name: "JEE Mains",
    });

    // Exactly limit rows -> truncated: false
    mockQuery.mockResolvedValueOnce([makeRow(2), makeRow(1)]);
    const exact = await listExamRecordHistory(7, 2);
    expect(mockQuery.mock.calls[0][1]).toEqual([7, 3]);
    expect(exact.truncated).toBe(false);
    expect(exact.entries).toHaveLength(2);

    // limit + 1 rows -> truncated: true, extra row discarded before exam-name lookup
    mockQuery.mockReset();
    mockQuery.mockResolvedValueOnce([makeRow(3), makeRow(2), makeRow(1, 99)]);
    const over = await listExamRecordHistory(7, 2);
    expect(over.truncated).toBe(true);
    expect(over.entries.map((e) => e.id)).toEqual([3, 2]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(over.examNamesById).toEqual({});
  });

  it("skips the exam name lookup query when no exam_id appears in changes", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "5",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: "a@b.org",
        changes: { exam_year: [2026, 2027] },
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
    ]);

    const result = await listExamRecordHistory(7);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(result.examNamesById).toEqual({});
  });

  it("strips unknown and ciphertext keys on the server and reduces application_password to changed", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "7",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: "teacher@avantifellows.org",
        changes: {
          exam_year: [2026, 2027],
          application_password: "leaked-raw-value",
          application_password_ciphertext: "AQICAHhFakeCipher==",
          student_id: [7, 7],
          unknown_secret_key: ["a", "b"],
        },
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
      {
        id: "8",
        student_exam_record_id: "10",
        action: "document_replaced",
        source: "exams_tab",
        actor_email: "teacher@avantifellows.org",
        changes: {
          document_id: 502,
          replaced_document_id: 501,
          exam_session: 1,
          extra_key: "drop-me",
        },
        document_id: "502",
        inserted_at: "2026-12-01T09:05:00.000Z",
        live_exam_name: "JEE Mains",
      },
    ]);

    const result = await listExamRecordHistory(7);

    expect(result.entries[0].changes).toEqual({
      exam_year: [2026, 2027],
      application_password: "changed",
    });
    expect(result.entries[1].changes).toEqual({
      document_id: 502,
      replaced_document_id: 501,
      exam_session: 1,
    });
  });

  // #632: the Exam Data Tab's fields reach the browser, the per-session map
  // only in its known shape: whole-number session keys, each with a reason.
  it("passes on the Exam Data Tab's fields, the per-session map cleaned of anything unknown", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "9",
        student_exam_record_id: "10",
        action: "updated",
        source: "nvs_exam_data",
        actor_email: "principal@avantifellows.org",
        changes: {
          application_status: ["applied", "not_applied"],
          not_applied_reason: [null, "Missed the deadline"],
          session_not_applied: [
            { "2": { reason: "Fee not paid", note: "drop-me" } },
            { "1": { reason: null }, "2": { reason: "Fee not paid" }, extra: { reason: "drop-me" } },
          ],
        },
        document_id: null,
        inserted_at: "2026-12-10T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
    ]);

    const result = await listExamRecordHistory(7);

    expect(result.entries[0].changes).toEqual({
      application_status: ["applied", "not_applied"],
      not_applied_reason: [null, "Missed the deadline"],
      session_not_applied: [
        { "2": { reason: "Fee not paid" } },
        { "1": { reason: null }, "2": { reason: "Fee not paid" } },
      ],
    });
  });

  it("handles JSON-string, invalid JSON, array, and null changes safely", async () => {
    mockQuery.mockResolvedValueOnce([
      {
        id: "1",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: null,
        changes: JSON.stringify({ exam_year: [2026, 2027] }),
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
      {
        id: "2",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: null,
        changes: "{not-json",
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
      {
        id: "3",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: null,
        changes: JSON.stringify([1, 2, 3]),
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
      {
        id: "4",
        student_exam_record_id: "10",
        action: "updated",
        source: "exams_tab",
        actor_email: null,
        changes: null,
        document_id: null,
        inserted_at: "2026-12-01T09:00:00.000Z",
        live_exam_name: "JEE Mains",
      },
    ]);

    const result = await listExamRecordHistory(7);
    expect(result.entries.map((e) => e.changes)).toEqual([
      { exam_year: [2026, 2027] },
      {},
      {},
      {},
    ]);
  });
});

describe("tryListExamRecordHistory", () => {
  it("fails soft with available: false when the history table is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(
      new Error('relation "student_exam_record_history" does not exist'),
    );

    const result = await tryListExamRecordHistory(7);

    expect(result).toEqual({ entries: [], examNamesById: {}, truncated: false, available: false });
  });
});
