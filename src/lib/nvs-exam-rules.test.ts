import { describe, expect, it } from "vitest";

import {
  compareNvsExams,
  hasOpened,
  isExamDataStudent,
  isInToRecord,
  nvsExamName,
  nvsExamOverview,
  nvsExamWindowState,
  registrationDaysLeft,
  toRecordCardState,
} from "./nvs-exam-rules";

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

describe("nvsExamWindowState — IST calendar dates, closing date inclusive", () => {
  const window = (opensOn: string | null, closesOn: string | null) => ({ opensOn, closesOn });

  it.each([
    ["no dates", "dates_not_set", window(null, null), "2026-12-15"],
    ["only Opens set, already past", "dates_not_set", window("2026-12-10", null), "2026-12-15"],
    ["only Closes set, already past", "dates_not_set", window(null, "2026-12-01"), "2026-12-15"],
    ["the IST day before Opens", "opening_soon", window("2026-12-10", "2026-12-20"), "2026-12-09"],
    ["Opens itself, from IST midnight", "open", window("2026-12-10", "2026-12-20"), "2026-12-10"],
    ["a day inside the window", "open", window("2026-12-10", "2026-12-20"), "2026-12-15"],
    ["the closing day itself", "open", window("2026-12-10", "2026-12-20"), "2026-12-20"],
    ["the day after Closes, from IST midnight", "closed", window("2026-12-10", "2026-12-20"), "2026-12-21"],
    ["a one-day window on its day", "open", window("2026-12-10", "2026-12-10"), "2026-12-10"],
    ["a window that runs into the new year, on 1 Jan", "open", window("2026-12-20", "2027-01-05"), "2027-01-01"],
    ["a January window seen from December", "opening_soon", window("2027-01-02", "2027-01-15"), "2026-12-31"],
  ])("%s → %s", (_label, state, exam, today) => {
    expect(nvsExamWindowState(exam, today)).toBe(state);
  });
});

describe("registrationDaysLeft — Closes − today in IST calendar days, while the window is open", () => {
  const window = (opensOn: string | null, closesOn: string | null) => ({ opensOn, closesOn });

  it.each([
    ["the closing day", 0, window("2026-12-01", "2026-12-20"), "2026-12-20"],
    ["the day before Closes", 1, window("2026-12-01", "2026-12-20"), "2026-12-19"],
    ["a week before Closes", 7, window("2026-12-01", "2026-12-20"), "2026-12-13"],
    ["eight days before Closes", 8, window("2026-12-01", "2026-12-20"), "2026-12-12"],
    ["the opening day of a 20-day window", 19, window("2026-12-01", "2026-12-20"), "2026-12-01"],
    ["across the new year", 6, window("2026-12-20", "2027-01-05"), "2026-12-30"],
    ["across the end of February 2027 (not a leap year)", 2, window("2027-02-01", "2027-03-01"), "2027-02-27"],
    ["across 29 Feb 2028", 3, window("2028-02-01", "2028-03-02"), "2028-02-28"],
    ["a whole month of 31 days", 31, window("2026-12-01", "2027-01-01"), "2026-12-01"],
    ["the day after Closes", null, window("2026-12-01", "2026-12-20"), "2026-12-21"],
    ["the day before Opens", null, window("2026-12-01", "2026-12-20"), "2026-11-30"],
    ["only Closes set", null, window(null, "2026-12-20"), "2026-12-15"],
    ["no dates", null, window(null, null), "2026-12-15"],
  ])("%s → %s", (_label, days, exam, today) => {
    expect(registrationDaysLeft(exam, today)).toBe(days);
  });
});

describe("toRecordCardState — the colour and state line of a To record card", () => {
  // Opens 1 Dec 2026, Closes 20 Dec 2026.
  const exam = { opensOn: "2026-12-01", closesOn: "2026-12-20" };

  it.each([
    ["19 days left, on the opening day", "2026-12-01", "green", "Open · 19 days left"],
    ["8 days left", "2026-12-12", "green", "Open · 8 days left"],
    ["7 days left", "2026-12-13", "red", "Closes in 7 days"],
    ["2 days left", "2026-12-18", "red", "Closes in 2 days"],
    ["1 day left", "2026-12-19", "red", "Closes in 1 day"],
    ["the closing day", "2026-12-20", "red", "Closes today"],
    ["the day after Closes", "2026-12-21", "amber", "Registration closed · finish recording"],
    ["months after Closes", "2027-03-05", "amber", "Registration closed · finish recording"],
  ])("%s (%s) → %s, %s", (_label, today, tone, line) => {
    expect(toRecordCardState(exam, today)).toEqual({ tone, line });
  });
});

describe("nvsExamOverview — the four sections of the Exam Data Tab's overview", () => {
  const exam = (name: string, opensOn: string | null, closesOn: string | null, inToRecord = false) => ({
    name,
    opensOn,
    closesOn,
    inToRecord,
  });
  const names = (exams: Array<{ name: string }>) => exams.map((e) => e.name);
  const sections = (exams: ReturnType<typeof exam>[], today: string) => {
    const overview = nvsExamOverview(exams, today);
    return {
      toRecord: names(overview.toRecord),
      openingSoon: names(overview.openingSoon),
      otherExams: names(overview.otherExams),
      datesNotAnnounced: names(overview.datesNotAnnounced),
    };
  };

  it("puts every visible exam in exactly one section, each in its own order", () => {
    // Visible exams in list order, seen on 15 Dec 2026.
    const exams = [
      exam("JEE Mains Session 1", "2026-11-01", "2026-11-30", true), // closed 30 Nov, still In To record
      exam("JEE Mains Session 2", "2027-02-01", "2027-02-25"), // opens 1 Feb
      exam("JEE Advanced", null, null),
      exam("MHT CET", "2026-12-01", "2026-12-31", true), // open, closes 31 Dec
      exam("KCET", "2026-12-10", "2026-12-18", true), // open, closes 18 Dec
      exam("WBJEE", "2026-10-01", "2026-10-31", false), // closed, switched off
      exam("GUJCET", "2026-12-01", "2027-01-10", false), // open, switched off
      exam("NEET", "2026-11-10", "2026-12-10", true), // closed 10 Dec, still In To record
      exam("CA", "2027-01-05", "2027-01-20"), // opens 5 Jan
      exam("CLAT", "2026-12-01", null), // only Opens
      exam("NDA", null, "2026-12-20"), // only Closes
      exam("CUET", "2026-12-15", "2026-12-15", true), // opens and closes today
    ];

    expect(sections(exams, "2026-12-15")).toEqual({
      // Open ones, closing soonest first; then closed ones, most recently closed first.
      toRecord: ["CUET", "KCET", "MHT CET", "NEET", "JEE Mains Session 1"],
      // Opening soonest first.
      openingSoon: ["CA", "JEE Mains Session 2"],
      // Opened and not In To record, in list order.
      otherExams: ["WBJEE", "GUJCET"],
      datesNotAnnounced: ["JEE Advanced", "CLAT", "NDA"],
    });
  });

  it("moves an exam from Opening soon to To record on its opening day, and keeps it there after Closes", () => {
    const exams = (inToRecord: boolean) => [exam("NEET", "2026-12-10", "2026-12-20", inToRecord)];
    const empty = { toRecord: [], openingSoon: [], otherExams: [], datesNotAnnounced: [] };

    expect(sections(exams(false), "2026-12-09")).toEqual({ ...empty, openingSoon: ["NEET"] });
    expect(sections(exams(true), "2026-12-10")).toEqual({ ...empty, toRecord: ["NEET"] });
    expect(sections(exams(true), "2026-12-21")).toEqual({ ...empty, toRecord: ["NEET"] });
    // Switched off by an Admin, or made visible after it opened.
    expect(sections(exams(false), "2026-12-10")).toEqual({ ...empty, otherExams: ["NEET"] });
    expect(sections(exams(false), "2026-12-21")).toEqual({ ...empty, otherExams: ["NEET"] });
  });

  it("keeps list order between exams with the same date", () => {
    const exams = [
      exam("JEE Advanced", "2026-12-01", "2026-12-20", true),
      exam("KCET", "2026-12-05", "2026-12-20", true),
      exam("NEET", "2026-11-01", "2026-11-30", true),
      exam("CLAT", "2026-11-05", "2026-11-30", true),
      exam("NDA", "2027-01-05", "2027-01-20"),
      exam("CUET", "2027-01-05", "2027-01-31"),
    ];

    expect(sections(exams, "2026-12-15")).toEqual({
      toRecord: ["JEE Advanced", "KCET", "NEET", "CLAT"],
      openingSoon: ["NDA", "CUET"],
      otherExams: [],
      datesNotAnnounced: [],
    });
  });

  it("has four empty sections when there are no visible exams", () => {
    expect(sections([], "2026-12-15")).toEqual({ toRecord: [], openingSoon: [], otherExams: [], datesNotAnnounced: [] });
  });
});
