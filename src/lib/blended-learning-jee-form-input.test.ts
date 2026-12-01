import { describe, expect, it } from "vitest";

import {
  JEE_FORM_REASONS,
  acknowledgementsRetiredByJeeSave,
  jeeFormFlagComment,
  validateJeeForm,
} from "./blended-learning-jee-form-input";
import type { ExamAcknowledgement } from "./exam-acknowledgements";

describe("the JEE form reasons", () => {
  it("are the program team's ten reasons, worded as their sheet, then Other", () => {
    expect(JEE_FORM_REASONS.map((reason) => reason.label)).toEqual([
      "Certificate is not available",
      "Issue In Documents",
      "Difficulty in filling the form",
      "Will fill the form after parent's get the salary",
      "Personal Issues",
      "Not interested for JEE exam",
      "Not prepared for the exam",
      "Will attempt Phase -2 test",
      "Not sharing registration details",
      "Not aware about the exam",
      "Other",
    ]);
  });
});

describe("validateJeeForm", () => {
  it("needs a status", () => {
    expect(validateJeeForm({})).toEqual({ ok: false, fieldErrors: { status: "Choose Filled or Not filled." } });
    expect(validateJeeForm({ status: "maybe" }).ok).toBe(false);
  });

  it("takes a trimmed application number for Filled and ignores the Not filled fields", () => {
    expect(
      validateJeeForm({ status: "filled", applicationNumber: " 2703 ", sessions: [1], reasons: ["other"], details: "x" })
    ).toEqual({
      ok: true,
      input: { status: "filled", applicationNumber: "2703", password: null, sessions: [1] },
    });
    expect(validateJeeForm({ status: "filled", applicationNumber: " ", sessions: [1] })).toEqual({
      ok: false,
      fieldErrors: { applicationNumber: "Enter the application number." },
    });
    expect(validateJeeForm({ status: "filled", applicationNumber: "1".repeat(256), sessions: [1] }).ok).toBe(false);
    expect(validateJeeForm({ status: "filled", applicationNumber: "1".repeat(255), sessions: [1] }).ok).toBe(true);
  });

  it("needs the exam portal password for Filled while none is saved, and keeps a saved one when left blank", () => {
    const filled = { status: "filled", applicationNumber: "2703", sessions: [1, 2] };
    expect(validateJeeForm({ ...filled, password: "  " }, { requirePassword: true })).toEqual({
      ok: false,
      fieldErrors: { password: "Enter the exam portal password." },
    });
    // Both missing fields are named at once.
    expect(validateJeeForm({ status: "filled", applicationNumber: "", sessions: [1] }, { requirePassword: true })).toEqual({
      ok: false,
      fieldErrors: { applicationNumber: "Enter the application number.", password: "Enter the exam portal password." },
    });
    expect(validateJeeForm({ ...filled, password: " fake-secret-1 " }, { requirePassword: true })).toEqual({
      ok: true,
      input: { status: "filled", applicationNumber: "2703", password: "fake-secret-1", sessions: [1, 2] },
    });
    expect(validateJeeForm({ ...filled, password: "" })).toEqual({
      ok: true,
      input: { status: "filled", applicationNumber: "2703", password: null, sessions: [1, 2] },
    });
  });

  it("needs at least one session for Filled, as numbers (the tab) or text (multipart), deduped and sorted", () => {
    const filled = { status: "filled", applicationNumber: "2703" };
    const required = "Choose the session the student applied for: Session 1, Session 2 or both.";
    for (const sessions of [undefined, null, []]) {
      expect(validateJeeForm({ ...filled, sessions })).toEqual({ ok: false, fieldErrors: { sessions: required } });
    }
    // Named with the other missing fields at once.
    expect(validateJeeForm({ status: "filled", applicationNumber: "" })).toEqual({
      ok: false,
      fieldErrors: { applicationNumber: "Enter the application number.", sessions: required },
    });
    expect(validateJeeForm({ ...filled, sessions: ["2", "1", "2"] })).toEqual({
      ok: true,
      input: { status: "filled", applicationNumber: "2703", password: null, sessions: [1, 2] },
    });
    expect(validateJeeForm({ ...filled, sessions: [2] })).toMatchObject({ ok: true, input: { sessions: [2] } });
  });

  it("refuses a session the Exams tab doesn't allow for JEE Mains", () => {
    const filled = { status: "filled", applicationNumber: "2703" };
    const allowed = "Sessions applied for JEE Mains must be Session 1 or Session 2";
    for (const sessions of [[3], ["0"], [1, "x"], ["1.5"], [true], [null]]) {
      expect(validateJeeForm({ ...filled, sessions })).toEqual({ ok: false, fieldErrors: { sessions: allowed } });
    }
    expect(validateJeeForm({ ...filled, sessions: "1" })).toEqual({
      ok: false,
      fieldErrors: { sessions: "Sessions applied for JEE Mains is not valid" },
    });
  });

  it("ignores sessions for Not filled", () => {
    expect(validateJeeForm({ status: "not_filled", reasons: ["not_aware"], sessions: [9] })).toEqual({
      ok: true,
      input: { status: "not_filled", reasons: ["not_aware"], details: null },
    });
  });

  it("refuses a password that isn't text or is over 255 characters, and ignores it for Not filled", () => {
    const filled = { status: "filled", applicationNumber: "2703", sessions: [1, 2] };
    expect(validateJeeForm({ ...filled, password: 42 })).toEqual({
      ok: false,
      fieldErrors: { password: "The password must be text." },
    });
    expect(validateJeeForm({ ...filled, password: "p".repeat(256) }).ok).toBe(false);
    expect(validateJeeForm({ ...filled, password: "p".repeat(255) }).ok).toBe(true);
    expect(
      validateJeeForm({ status: "not_filled", reasons: ["not_aware"], password: "" }, { requirePassword: true })
    ).toEqual({ ok: true, input: { status: "not_filled", reasons: ["not_aware"], details: null } });
  });

  it("takes Not filled reasons in the list's order without repeats, with optional details", () => {
    expect(
      validateJeeForm({ status: "not_filled", reasons: ["not_aware", "personal_issues", "not_aware"], details: "  " })
    ).toEqual({ ok: true, input: { status: "not_filled", reasons: ["personal_issues", "not_aware"], details: null } });
  });

  it("needs at least one known reason", () => {
    expect(validateJeeForm({ status: "not_filled", reasons: [] })).toEqual({
      ok: false,
      fieldErrors: { reasons: "Choose at least one reason." },
    });
    expect(validateJeeForm({ status: "not_filled" }).ok).toBe(false);
    expect(validateJeeForm({ status: "not_filled", reasons: ["not_aware", "Not aware about the exam"] })).toEqual({
      ok: false,
      fieldErrors: { reasons: "Choose reasons from the list." },
    });
  });

  it("needs details when Other is chosen, and caps them at 2000 characters", () => {
    expect(validateJeeForm({ status: "not_filled", reasons: ["other"], details: " " })).toEqual({
      ok: false,
      fieldErrors: { details: "Describe the other reason." },
    });
    expect(validateJeeForm({ status: "not_filled", reasons: ["other"], details: " Moved house " })).toEqual({
      ok: true,
      input: { status: "not_filled", reasons: ["other"], details: "Moved house" },
    });
    expect(validateJeeForm({ status: "not_filled", reasons: ["not_aware"], details: "a".repeat(2001) }).ok).toBe(false);
    expect(validateJeeForm({ status: "not_filled", reasons: ["not_aware"], details: 5 }).ok).toBe(false);
  });
});

describe("acknowledgementsRetiredByJeeSave", () => {
  const ack = (id: number, session: number | null): ExamAcknowledgement => ({
    id,
    exam_session: session,
    pages: [{ page_number: 1, mime_type: "application/pdf" }],
    uploaded_by: "mentor@example.org",
    uploaded_at: "2026-12-01T08:00:00.000Z",
  });

  const saved2027 = {
    recordId: 77,
    recordExamYear: 2027,
    recordApplicationNumber: "270310000001",
    acknowledgements: [ack(10, 1), ack(11, 2)],
  };

  it("returns empty for Not filled, unselected status, missing record, or no acknowledgements", () => {
    expect(
      acknowledgementsRetiredByJeeSave(saved2027, {
        status: "not_filled",
        applicationNumber: "OTHER",
        sessions: [],
      }),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(saved2027, {
        status: null,
        applicationNumber: "OTHER",
        sessions: [],
      }),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, recordId: null },
        { status: "filled", applicationNumber: "OTHER", sessions: [1] },
      ),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, acknowledgements: [] },
        { status: "filled", applicationNumber: "OTHER", sessions: [1] },
      ),
    ).toEqual([]);
  });

  it("warns only about sessions being unticked when year and application number are unchanged", () => {
    expect(
      acknowledgementsRetiredByJeeSave(saved2027, {
        status: "filled",
        applicationNumber: " 270310000001 ",
        sessions: [1, 2],
      }),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(saved2027, {
        status: "filled",
        applicationNumber: "270310000001",
        sessions: [1],
      }),
    ).toEqual(["Session 2 exam acknowledgement"]);
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, acknowledgements: [ack(10, 1)] },
        { status: "filled", applicationNumber: "270310000001", sessions: [1] },
      ),
    ).toEqual([]);
  });

  it("warns about all acknowledgements on a real application number change, but ignores case and outer whitespace", () => {
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, recordApplicationNumber: "ab12" },
        { status: "filled", applicationNumber: "  AB12  ", sessions: [1, 2] },
      ),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(saved2027, {
        status: "filled",
        applicationNumber: "270310000099",
        sessions: [1, 2],
      }),
    ).toEqual(["Session 1 exam acknowledgement", "Session 2 exam acknowledgement"]);
  });

  it("warns about all acknowledgements on takeover from a set prior year, but keeps them on NULL → 2027", () => {
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, recordExamYear: 2026 },
        { status: "filled", applicationNumber: "270310000001", sessions: [1, 2] },
      ),
    ).toEqual(["Session 1 exam acknowledgement", "Session 2 exam acknowledgement"]);
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, recordExamYear: null },
        { status: "filled", applicationNumber: "270310000001", sessions: [1, 2] },
      ),
    ).toEqual([]);
    expect(
      acknowledgementsRetiredByJeeSave(
        { ...saved2027, recordExamYear: null },
        { status: "filled", applicationNumber: "270310000001", sessions: [2] },
      ),
    ).toEqual(["Session 1 exam acknowledgement"]);
  });
});

describe("jeeFormFlagComment", () => {
  it("names the exam and the reasons, then the details when given", () => {
    expect(jeeFormFlagComment({ reasons: ["phase_two"], details: null })).toBe(
      "JEE Main 2027 form not filled: Will attempt Phase -2 test"
    );
    expect(jeeFormFlagComment({ reasons: ["form_difficulty", "other"], details: "Portal was down" })).toBe(
      "JEE Main 2027 form not filled: Difficulty in filling the form; Other\nDetails: Portal was down"
    );
  });
});
