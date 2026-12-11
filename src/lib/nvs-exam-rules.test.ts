import { describe, expect, it } from "vitest";

import { compareNvsExams, hasOpened, isExamDataStudent, isInToRecord, nvsExamName } from "./nvs-exam-rules";

// The NVS exam rules (#613) through their public functions. Expected values
// are written by hand from the PRD's rules, never recomputed.

const rosterStudent = (overrides: Record<string, unknown> = {}) => ({
  status: "active",
  grade: 12,
  program_id: 64,
  student_program_ids: [64],
  ...overrides,
});

describe("isExamDataStudent — the listed-Student rule", () => {
  it.each([
    ["a Grade 12 Student in a current JNV NVS batch", rosterStudent(), true],
    ["a Grade 12 Student in both a CoE and a JNV NVS batch", rosterStudent({ program_id: 1, student_program_ids: [1, 64] }), true],
    ["a Grade 12 Student whose program ids come back as text", rosterStudent({ student_program_ids: ["64"] }), true],
    ["a Grade 12 NVS Student read without the program id list", rosterStudent({ student_program_ids: undefined }), true],
    ["a Grade 11 NVS Student", rosterStudent({ grade: 11 }), false],
    ["a Grade 13 NVS Student", rosterStudent({ grade: 13 }), false],
    ["a Student with no grade", rosterStudent({ grade: null }), false],
    ["a Grade 12 NVS Student marked dropped out", rosterStudent({ status: "dropout" }), false],
    ["a Grade 12 Student who dropped out of NVS", rosterStudent({ status: "dropout", student_program_ids: [] }), false],
    ["a Grade 12 CoE-only Student", rosterStudent({ program_id: 1, student_program_ids: [1] }), false],
    ["a Grade 12 Student with no current batch", rosterStudent({ program_id: null, student_program_ids: [] }), false],
  ])("%s → %s", (_label, student, listed) => {
    expect(isExamDataStudent(student)).toBe(listed);
  });
});

describe("nvsExamName", () => {
  it.each([
    ["JEE Mains", 1, "JEE Mains Session 1"],
    ["JEE Mains", 2, "JEE Mains Session 2"],
    ["NEET", null, "NEET"],
    ["MHT CET", null, "MHT CET"],
  ])("%s with session %s → %s", (examName, session, name) => {
    expect(nvsExamName(examName, session)).toBe(name);
  });
});

describe("compareNvsExams — list order", () => {
  const exam = (examName: string, examPreparingFor: string | null, session: number | null = null) => ({
    examName,
    session,
    examPreparingFor,
  });
  const names = (exams: ReturnType<typeof exam>[]) =>
    [...exams].sort(compareNvsExams).map((e) => nvsExamName(e.examName, e.session));

  it("orders the 15 starting NVS Exams by Exam Preparing For, then the competitive-exam order, then session", () => {
    // Shuffled on purpose; the seed table of the PRD (§1).
    const seeded = [
      exam("NEST", null),
      exam("NDA", "NDA"),
      exam("GUJCET", "Engineering"),
      exam("JEE Mains", "Engineering", 2),
      exam("CUET", null),
      exam("CLAT", "CLAT"),
      exam("KCET", "Engineering"),
      exam("NEET", "Medical"),
      exam("NCHMJEE", null),
      exam("WBJEE", "Engineering"),
      exam("CA", "CA"),
      exam("JEE Advanced", "Engineering"),
      exam("NIFTEE", null),
      exam("MHT CET", "Engineering"),
      exam("JEE Mains", "Engineering", 1),
    ];

    expect(names(seeded)).toEqual([
      "JEE Mains Session 1",
      "JEE Mains Session 2",
      "JEE Advanced",
      "MHT CET",
      "KCET",
      "WBJEE",
      "GUJCET",
      "NEET",
      "CA",
      "CLAT",
      "NDA",
      "CUET",
      "NEST",
      "NIFTEE",
      "NCHMJEE",
    ]);
  });

  it("puts Exam Preparing For before the competitive-exam order", () => {
    // With no Exam Preparing For, CUET would come after NEET; given Engineering,
    // it joins the Engineering block, ahead of MHT CET by the competitive-exam order.
    expect(
      names([exam("NEET", "Medical"), exam("MHT CET", "Engineering"), exam("CUET", "Engineering"), exam("IPMAT", null)]),
    ).toEqual(["CUET", "MHT CET", "NEET", "IPMAT"]);
  });
});

describe("hasOpened — both dates set and Opens on or before today (IST)", () => {
  const window = (opensOn: string | null, closesOn: string | null) => ({ opensOn, closesOn });

  it.each([
    ["the IST day before Opens", false, window("2026-12-10", "2026-12-20"), "2026-12-09"],
    ["Opens itself, from IST midnight", true, window("2026-12-10", "2026-12-20"), "2026-12-10"],
    ["a day inside the window", true, window("2026-12-10", "2026-12-20"), "2026-12-15"],
    ["Closes itself", true, window("2026-12-10", "2026-12-20"), "2026-12-20"],
    ["after Closes (it has still opened)", true, window("2026-12-10", "2026-12-20"), "2026-12-21"],
    ["a new year after an Opens in December", true, window("2026-12-31", "2027-01-15"), "2027-01-02"],
    ["a December day before an Opens in January", false, window("2027-01-02", "2027-01-15"), "2026-12-31"],
    ["only Opens set, today after it", false, window("2026-12-10", null), "2026-12-15"],
    ["only Closes set", false, window(null, "2026-12-20"), "2026-12-15"],
    ["no dates", false, window(null, null), "2026-12-15"],
  ])("%s → %s", (_label, opened, exam, today) => {
    expect(hasOpened(exam, today)).toBe(opened);
  });
});

describe("isInToRecord — visible AND opened AND NOT switched off", () => {
  const exam = (overrides: Partial<{ visible: boolean; toRecordOff: boolean; opensOn: string | null; closesOn: string | null }> = {}) => ({
    visible: true,
    toRecordOff: false,
    opensOn: "2026-12-10",
    closesOn: "2026-12-20",
    ...overrides,
  });

  it.each([
    ["visible, open, switch not turned off", true, exam(), "2026-12-15"],
    ["on by itself on the day it opens", true, exam(), "2026-12-10"],
    ["not yet on the day before it opens", false, exam(), "2026-12-09"],
    ["still on after it closes", true, exam(), "2026-12-28"],
    ["switched off by an Admin", false, exam({ toRecordOff: true }), "2026-12-15"],
    ["hidden", false, exam({ visible: false }), "2026-12-15"],
    ["hidden and switched off", false, exam({ visible: false, toRecordOff: true }), "2026-12-15"],
    ["dates not set", false, exam({ opensOn: null, closesOn: null }), "2026-12-15"],
    ["only Opens set", false, exam({ closesOn: null }), "2026-12-15"],
  ])("%s → %s", (_label, inToRecord, nvsExam, today) => {
    expect(isInToRecord(nvsExam, today)).toBe(inToRecord);
  });
});
