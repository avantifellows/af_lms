import { describe, it, expect } from "vitest";
import {
  formatExamHistorySource,
  formatExamHistoryTime,
  formatExamRecordHistoryEntry,
  type ExamRecordHistoryEntry,
} from "./exam-record-history-format";

function makeEntry(overrides: Partial<ExamRecordHistoryEntry> = {}): ExamRecordHistoryEntry {
  return {
    id: 1,
    student_exam_record_id: 10,
    action: "updated",
    source: "exams_tab",
    actor_email: "teacher@avantifellows.org",
    changes: {},
    document_id: null,
    inserted_at: "2026-12-01T06:30:00.000Z", // 12:00 pm IST
    exam_name: "JEE Mains",
    ...overrides,
  };
}

describe("formatExamHistoryTime", () => {
  it("formats UTC ISO timestamps in Asia/Kolkata (IST)", () => {
    const formatted = formatExamHistoryTime("2026-12-01T06:30:00.000Z");
    expect(formatted).toContain("1 Dec 2026");
    expect(formatted.toLowerCase()).toContain("12:00 pm");
  });
});

describe("formatExamHistorySource", () => {
  it("maps known sources and falls back to Other", () => {
    expect(formatExamHistorySource("exams_tab")).toBe("Exams tab");
    expect(formatExamHistorySource("bl_jee_form")).toBe("Blended Learning JEE form");
    expect(formatExamHistorySource("nvs_exam_data")).toBe("Exam Data tab");
    expect(formatExamHistorySource(null)).toBe("Other");
    expect(formatExamHistorySource("import_script")).toBe("Other");
  });
});

describe("formatExamRecordHistoryEntry", () => {
  it("formats created registrations with human labels and unknown actor fallback", () => {
    const formatted = formatExamRecordHistoryEntry(
      makeEntry({
        action: "created",
        actor_email: null,
        source: "bl_jee_form",
        changes: {
          student_id: [null, 7],
          exam_id: [null, 1],
          exam_year: [null, 2027],
          application_number: [null, "JEE123"],
          sessions_applied: [null, [1, 2]],
          application_password: "changed",
        },
      }),
      { 1: "JEE Mains" },
    );

    expect(formatted.who).toBe("Unknown");
    expect(formatted.source).toBe("Blended Learning JEE form");
    expect(formatted.summary).toBe(
      "Added JEE Mains registration (Exam: JEE Mains; Exam year: 2027; Application number: JEE123; Sessions: Session 1, Session 2; Password changed)",
    );
  });

  it("formats updates as old → new with exam names and sessions", () => {
    const formatted = formatExamRecordHistoryEntry(
      makeEntry({
        action: "updated",
        changes: {
          exam_id: [1, 2],
          exam_year: [2026, 2027],
          application_number: ["OLD1", "NEW2"],
          sessions_applied: [[1], [1, 2]],
        },
      }),
      { 1: "JEE Mains", 2: "NEET" },
    );

    expect(formatted.summary).toBe(
      "Updated JEE Mains: Exam: JEE Mains → NEET; Exam year: 2026 → 2027; Application number: OLD1 → NEW2; Sessions: Session 1 → Session 1, Session 2",
    );
  });

  it("never renders password values or unknown keys", () => {
    const formatted = formatExamRecordHistoryEntry(
      makeEntry({
        action: "updated",
        changes: {
          application_password: "should-never-appear",
          application_password_ciphertext: "TOPSECRET_CIPHER",
          unknown_secret_field: ["a", "SUPER_SECRET"],
          exam_year: [null, 2027],
        },
      }),
    );

    expect(formatted.summary).toBe("Updated JEE Mains: Exam year: None → 2027; Password changed");
    expect(formatted.summary).not.toContain("should-never-appear");
    expect(formatted.summary).not.toContain("TOPSECRET_CIPHER");
    expect(formatted.summary).not.toContain("SUPER_SECRET");
  });

  // The `changes` below are the ones db-service#915's own history tests assert.
  it("labels a flip to Not applied, with its reason", () => {
    const formatted = formatExamRecordHistoryEntry(
      makeEntry({
        action: "updated",
        source: "nvs_exam_data",
        changes: {
          application_status: ["applied", "not_applied"],
          application_number: ["APP150", null],
          sessions_applied: [[1], null],
          not_applied_reason: [null, "Missed the deadline"],
        },
      }),
    );

    expect(formatted.source).toBe("Exam Data tab");
    expect(formatted.summary).toBe(
      "Updated JEE Mains: Status: Applied → Not applied; Reason not applied: None → Missed the deadline; Application number: APP150 → None; Sessions: Session 1 → None",
    );
  });

  it("summarises the sessions not applied for by session, never printing the stored map", () => {
    const added = formatExamRecordHistoryEntry(
      makeEntry({
        action: "created",
        source: "nvs_exam_data",
        changes: {
          student_id: [null, 7],
          exam_id: [null, 1],
          exam_year: [null, 2027],
          application_status: [null, "not_applied"],
          not_applied_reason: [null, "Not interested"],
          session_not_applied: [null, { "1": { reason: "Fee not paid" }, "2": { reason: null } }],
        },
      }),
      { 1: "JEE Mains" },
    );
    const flippedBack = formatExamRecordHistoryEntry(
      makeEntry({
        action: "updated",
        changes: {
          application_status: ["not_applied", "applied"],
          application_number: [null, "APP151"],
          sessions_applied: [null, [1]],
          not_applied_reason: ["Missed the deadline", null],
          session_not_applied: [null, { "2": { reason: "Will not sit Session 2" } }],
        },
      }),
    );

    expect(added.summary).toBe(
      "Added JEE Mains registration (Exam: JEE Mains; Exam year: 2027; Status: Not applied; Reason not applied: Not interested; Sessions not applied: Session 1 (Fee not paid), Session 2)",
    );
    expect(flippedBack.summary).toBe(
      "Updated JEE Mains: Status: Not applied → Applied; Reason not applied: Missed the deadline → None; Application number: None → APP151; Sessions: None → Session 1; Sessions not applied: None → Session 2 (Will not sit Session 2)",
    );
    for (const { summary } of [added, flippedBack]) {
      expect(summary).not.toMatch(/[{}"]|reason:/);
    }
  });

  it("leaves out a status that is just Applied when a registration is added or removed", () => {
    const added = formatExamRecordHistoryEntry(
      makeEntry({
        action: "created",
        changes: {
          student_id: [null, 7],
          exam_id: [null, 1],
          application_number: [null, "APP100"],
          application_status: [null, "applied"],
          sessions_applied: [null, [1, 2]],
          exam_year: [null, 2026],
        },
      }),
      { 1: "JEE Mains" },
    );
    const removed = formatExamRecordHistoryEntry(
      makeEntry({
        action: "deleted",
        exam_name: "NEET",
        changes: {
          exam_id: [2, null],
          exam_year: [2027, null],
          application_number: ["N9", null],
          application_status: ["applied", null],
        },
      }),
      { 2: "NEET" },
    );

    expect(added.summary).toBe(
      "Added JEE Mains registration (Exam: JEE Mains; Exam year: 2026; Application number: APP100; Sessions: Session 1, Session 2)",
    );
    expect(removed.summary).toBe(
      "Removed NEET registration (Exam: NEET; Exam year: 2027; Application number: N9)",
    );
  });

  it("formats deleted registrations", () => {
    const formatted = formatExamRecordHistoryEntry(
      makeEntry({
        action: "deleted",
        changes: { exam_id: [2, null], exam_year: [2027, null], application_number: ["N9", null] },
        exam_name: "NEET",
      }),
      { 2: "NEET" },
    );

    expect(formatted.summary).toBe(
      "Removed NEET registration (Exam: NEET; Exam year: 2027; Application number: N9)",
    );
  });

  it("formats document added, replaced, and removed events", () => {
    expect(
      formatExamRecordHistoryEntry(
        makeEntry({ action: "document_added", changes: { exam_session: 1 } }),
      ).summary,
    ).toBe("JEE Mains: Session 1 acknowledgement uploaded");

    expect(
      formatExamRecordHistoryEntry(
        makeEntry({ action: "document_replaced", changes: { exam_session: 2 } }),
      ).summary,
    ).toBe("JEE Mains: Session 2 acknowledgement replaced");

    expect(
      formatExamRecordHistoryEntry(
        makeEntry({ action: "document_removed", exam_name: "NEET", changes: { exam_session: null } }),
      ).summary,
    ).toBe("NEET: Acknowledgement removed");
  });

  it("formats all six retirement reasons", () => {
    const cases: Array<[string, string]> = [
      ["session_unticked", "the session was unticked"],
      ["exam_changed", "the exam changed"],
      ["year_changed", "the exam year changed"],
      ["application_number_changed", "the application number changed"],
      ["registration_deleted", "the registration was removed"],
      ["marked_not_applied", "the Student was marked as not applied"],
    ];
    for (const [reason, expected] of cases) {
      const formatted = formatExamRecordHistoryEntry(
        makeEntry({
          action: "document_retired",
          changes: { exam_session: 1, reason },
        }),
      );
      expect(formatted.summary).toBe(`JEE Mains: Session 1 acknowledgement removed because ${expected}`);
    }
  });
});
