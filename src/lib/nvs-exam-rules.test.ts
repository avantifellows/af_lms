import { describe, expect, it } from "vitest";

import {
  canToggleInToRecord,
  compareNvsExams,
  examApplicationCounts,
  examApplicationsFor,
  examTileCounts,
  hasOpened,
  isExamDataStudent,
  isInToRecord,
  isRegistrationDate,
  isValidRegistrationWindow,
  nvsExamName,
  nvsExamOverview,
  nvsExamSwitchesAfter,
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

describe("isRegistrationDate — a whole YYYY-MM-DD day, year 2000–2100", () => {
  it.each(["2000-01-01", "2027-01-15", "2028-02-29", "2100-12-31"])("accepts %s", (value) => {
    expect(isRegistrationDate(value)).toBe(true);
  });

  it.each([
    "",
    "0002-01-15",
    "0020-01-15",
    "0202-01-15",
    "1999-12-31",
    "2101-01-01",
    "2027-02-30",
    "2027-1-15",
    "2027-01-15T00:00:00Z",
    "15-01-2027",
  ])("refuses %j", (value) => {
    expect(isRegistrationDate(value)).toBe(false);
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

describe("examApplicationsFor — a Student's rows mapped onto each NVS Exam's Exam Application Status", () => {
  // One `student_exam_record` row of the exam year, as the mapping reads it.
  const record = (id: number, examId: number, overrides: Record<string, unknown> = {}) => ({
    id,
    examId,
    status: "applied",
    applicationNumber: null as string | null,
    notAppliedReason: null as string | null,
    sessionsApplied: [] as number[],
    sessionNotApplied: {} as Record<string, { reason: string | null }>,
    ...overrides,
  });

  // NVS Exam 3 is NEET (exam 12, no session).
  const neet = [{ id: 3, examId: 12, session: null }];
  // NVS Exams 1 and 2 are JEE Mains Session 1 and 2: one `exam` row (11), one Student row.
  const jeeMains = [
    { id: 1, examId: 11, session: 1 },
    { id: 2, examId: 11, session: 2 },
  ];

  it.each([
    ["no row → Not recorded", [], {}],
    [
      "an applied row → Applied with the row's number",
      [record(501, 12, { applicationNumber: "NEET-1" })],
      { 3: { status: "applied", applicationNumber: "NEET-1", reason: null } },
    ],
    [
      "a not_applied row → Not applied with its reason",
      [record(501, 12, { status: "not_applied", notAppliedReason: "Chose engineering" })],
      { 3: { status: "not_applied", applicationNumber: null, reason: "Chose engineering" } },
    ],
    [
      "a not_applied row without a reason → Not applied, no reason",
      [record(501, 12, { status: "not_applied" })],
      { 3: { status: "not_applied", applicationNumber: null, reason: null } },
    ],
    ["a row for another exam → Not recorded", [record(501, 13, { applicationNumber: "CUET-1" })], {}],
    [
      "several rows → the oldest applied one, whatever order they arrive in",
      [
        record(504, 12, { applicationNumber: "NEET-NEWER" }),
        record(502, 12, { status: "not_applied", notAppliedReason: "Older, but not applied" }),
        record(503, 12, { applicationNumber: "NEET-OLDEST-APPLIED" }),
      ],
      { 3: { status: "applied", applicationNumber: "NEET-OLDEST-APPLIED", reason: null } },
    ],
    [
      "several rows, none applied → the oldest",
      [
        record(505, 12, { status: "not_applied", notAppliedReason: "Newer" }),
        record(502, 12, { status: "not_applied", notAppliedReason: "Oldest" }),
      ],
      { 3: { status: "not_applied", applicationNumber: null, reason: "Oldest" } },
    ],
  ])("exam without a session: %s", (_label, rows, applications) => {
    expect(examApplicationsFor(rows, neet)).toEqual({ applications, sharedNumbers: {} });
  });

  it.each([
    ["no row → both sessions Not recorded, nothing shared", [], {}, {}],
    [
      "applied for both sessions → both Applied with the row's one number",
      [record(601, 11, { applicationNumber: "JEE-1", sessionsApplied: [1, 2] })],
      {
        1: { status: "applied", applicationNumber: "JEE-1", reason: null },
        2: { status: "applied", applicationNumber: "JEE-1", reason: null },
      },
      {},
    ],
    [
      "applied for Session 1 only → Session 2 Not recorded and offered the number",
      [record(601, 11, { applicationNumber: "JEE-1", sessionsApplied: [1] })],
      { 1: { status: "applied", applicationNumber: "JEE-1", reason: null } },
      { 2: "JEE-1" },
    ],
    [
      "applied for Session 2, not applied for Session 1 → one of each, the number offered to Session 1",
      [
        record(601, 11, {
          applicationNumber: "JEE-1",
          sessionsApplied: [2],
          sessionNotApplied: { "1": { reason: "Was unwell in January" } },
        }),
      ],
      {
        1: { status: "not_applied", applicationNumber: null, reason: "Was unwell in January" },
        2: { status: "applied", applicationNumber: "JEE-1", reason: null },
      },
      { 1: "JEE-1" },
    ],
    [
      "a not_applied row naming Session 1 → Session 1 Not applied, Session 2 Not recorded, nothing shared",
      [record(601, 11, { status: "not_applied", sessionNotApplied: { "1": { reason: null } } })],
      { 1: { status: "not_applied", applicationNumber: null, reason: null } },
      {},
    ],
    [
      "a not_applied row naming both sessions → both Not applied, each with its own reason",
      [
        record(601, 11, {
          status: "not_applied",
          sessionNotApplied: { "1": { reason: "Fee not paid" }, "2": { reason: null } },
        }),
      ],
      {
        1: { status: "not_applied", applicationNumber: null, reason: "Fee not paid" },
        2: { status: "not_applied", applicationNumber: null, reason: null },
      },
      {},
    ],
    [
      "an applied row with no sessions (recorded elsewhere) → both Not recorded, the number offered to both",
      [record(601, 11, { applicationNumber: "JEE-1" })],
      {},
      { 1: "JEE-1", 2: "JEE-1" },
    ],
    [
      "an applied row with no sessions, Session 2 marked not applied → Session 2 Not applied, the number offered to both",
      [record(601, 11, { applicationNumber: "JEE-1", sessionNotApplied: { "2": { reason: "Only wrote January" } } })],
      { 2: { status: "not_applied", applicationNumber: null, reason: "Only wrote January" } },
      { 1: "JEE-1", 2: "JEE-1" },
    ],
    [
      "a not_applied row naming no session → both Not recorded",
      [record(601, 11, { status: "not_applied", notAppliedReason: "Row-level reason is not a session's" })],
      {},
      {},
    ],
    [
      "several rows → the oldest applied one decides both sessions",
      [
        record(603, 11, { applicationNumber: "JEE-NEWER", sessionsApplied: [1, 2] }),
        record(601, 11, { status: "not_applied", sessionNotApplied: { "1": { reason: "Older, not applied" } } }),
        record(602, 11, { applicationNumber: "JEE-OLDEST-APPLIED", sessionsApplied: [2] }),
      ],
      { 2: { status: "applied", applicationNumber: "JEE-OLDEST-APPLIED", reason: null } },
      { 1: "JEE-OLDEST-APPLIED" },
    ],
  ])("JEE Mains sessions: %s", (_label, rows, applications, sharedNumbers) => {
    expect(examApplicationsFor(rows, jeeMains)).toEqual({ applications, sharedNumbers });
  });

  it("maps only the NVS Exams it is given: a session whose exam is hidden has no entry, and its number is not shared", () => {
    const rows = [
      record(601, 11, { applicationNumber: "JEE-1", sessionsApplied: [2] }),
      record(501, 12, { applicationNumber: "NEET-1" }),
    ];

    // Session 2 and NEET are hidden: only Session 1 is asked for.
    expect(examApplicationsFor(rows, [{ id: 1, examId: 11, session: 1 }])).toEqual({
      applications: {},
      sharedNumbers: {},
    });
  });

  it("never offers a hidden Session 1's number to a visible Session 2 (#636)", () => {
    // Session 1 (NVS Exam 1) is hidden: only Session 2 (NVS Exam 2) is given.
    const rows = [record(601, 11, { applicationNumber: "N", sessionsApplied: [1] })];

    expect(examApplicationsFor(rows, [{ id: 2, examId: 11, session: 2 }])).toEqual({
      applications: {},
      sharedNumbers: {},
    });
  });

  it("still offers the number when a visible session holds it, though another applied session is hidden", () => {
    // Applied for Sessions 1 and 3; Session 3 is not on the tab, Session 1 is.
    const rows = [record(601, 11, { applicationNumber: "JEE-1", sessionsApplied: [1, 3] })];

    expect(examApplicationsFor(rows, jeeMains)).toEqual({
      applications: { 1: { status: "applied", applicationNumber: "JEE-1", reason: null } },
      sharedNumbers: { 2: "JEE-1" },
    });
  });

  it("offers a number recorded elsewhere without sessions to the one visible session", () => {
    const rows = [record(601, 11, { applicationNumber: "JEE-1" })];

    expect(examApplicationsFor(rows, [{ id: 2, examId: 11, session: 2 }])).toEqual({
      applications: {},
      sharedNumbers: { 2: "JEE-1" },
    });
  });
});

describe("examApplicationCounts and examTileCounts — what cards and tiles count", () => {
  const applied = { status: "applied" as const, applicationNumber: "N-1", reason: null };
  const notApplied = { status: "not_applied" as const, applicationNumber: null, reason: null };
  // Seven listed Students. For NVS Exam 3: Applied by 1, 4 and 5; Not applied
  // by 2 and 6; Not recorded for 3 and 7.
  const students: Array<{ examPreparingFor: string | null; applications: Record<number, typeof applied | typeof notApplied> }> = [
    { examPreparingFor: "Engineering", applications: { 3: applied, 4: notApplied } },
    { examPreparingFor: "Engineering", applications: { 3: notApplied } },
    { examPreparingFor: "Engineering", applications: {} },
    { examPreparingFor: "Medical", applications: { 3: applied } },
    { examPreparingFor: "Medical", applications: { 3: applied } },
    { examPreparingFor: null, applications: { 3: notApplied } },
    { examPreparingFor: "CLAT", applications: { 4: applied } },
  ];

  it.each([
    ["an exam with entries of every kind", 3, { students: 7, applied: 3, notApplied: 2, notRecorded: 2, recorded: 5 }],
    ["an exam two Students have an entry for", 4, { students: 7, applied: 1, notApplied: 1, notRecorded: 5, recorded: 2 }],
    ["an exam nobody has an entry for", 9, { students: 7, applied: 0, notApplied: 0, notRecorded: 7, recorded: 0 }],
  ])("counts %s over the listed Students", (_label, examId, counts) => {
    expect(examApplicationCounts(students, examId)).toEqual(counts);
  });

  it("counts nothing for a School list with no Students", () => {
    expect(examApplicationCounts([], 3)).toEqual({ students: 0, applied: 0, notApplied: 0, notRecorded: 0, recorded: 0 });
  });

  it("gives an exam with an Exam Preparing For stream a second count over the Students with that stream", () => {
    expect(examTileCounts(students, { id: 3, examPreparingFor: "Engineering" })).toEqual({
      all: { students: 7, applied: 3, notApplied: 2, notRecorded: 2, recorded: 5 },
      stream: { students: 3, applied: 1, notApplied: 1, notRecorded: 1, recorded: 2 },
    });
    expect(examTileCounts(students, { id: 3, examPreparingFor: "Medical" }).stream).toEqual({
      students: 2,
      applied: 2,
      notApplied: 0,
      notRecorded: 0,
      recorded: 2,
    });
  });

  it("counts zero in a stream no listed Student has", () => {
    expect(examTileCounts(students, { id: 3, examPreparingFor: "NDA" }).stream).toEqual({
      students: 0,
      applied: 0,
      notApplied: 0,
      notRecorded: 0,
      recorded: 0,
    });
  });

  it("gives an exam with no stream no second count: Students with no stream are not a stream", () => {
    expect(examTileCounts(students, { id: 4, examPreparingFor: null })).toEqual({
      all: { students: 7, applied: 1, notApplied: 1, notRecorded: 5, recorded: 2 },
      stream: null,
    });
  });
});

describe("isValidRegistrationWindow — Closes may not be before Opens", () => {
  it.each([
    [null, null, true],
    ["2026-12-01", null, true],
    [null, "2026-12-01", true],
    ["2026-12-01", "2026-12-01", true],
    ["2026-12-01", "2026-12-02", true],
    ["2026-12-02", "2026-12-01", false],
    ["2027-01-10", "2026-12-31", false],
  ])("Opens %s, Closes %s → %s", (opensOn, closesOn, expected) => {
    expect(isValidRegistrationWindow({ opensOn, closesOn })).toBe(expected);
  });
});

describe("canToggleInToRecord and nvsExamSwitchesAfter — the switch table (PRD §7), today = 2026-12-10", () => {
  const today = "2026-12-10";
  const open = { opensOn: "2026-12-01", closesOn: "2026-12-20" };
  const soon = { opensOn: "2026-12-11", closesOn: "2026-12-20" };
  const closed = { opensOn: "2026-11-01", closesOn: "2026-11-28" };
  const noDates = { opensOn: null, closesOn: null };

  it.each([
    ["visible, open", { ...open, visible: true }, true],
    ["visible, opens today", { opensOn: "2026-12-10", closesOn: "2026-12-20", visible: true }, true],
    ["visible, closed", { ...closed, visible: true }, true],
    ["hidden, open", { ...open, visible: false }, false],
    ["visible, opening soon", { ...soon, visible: true }, false],
    ["visible, no dates", { ...noDates, visible: true }, false],
    ["visible, Opens only", { opensOn: "2026-12-01", closesOn: null, visible: true }, false],
  ])("toggle allowed when %s → %s", (_label, exam, expected) => {
    expect(canToggleInToRecord(exam, today)).toBe(expected);
  });

  it.each([
    // [label, exam before, change, switches after]
    ["toggle off", { ...open, visible: true, toRecordOff: false }, { kind: "inToRecord", inToRecord: false }, { visible: true, toRecordOff: true }],
    ["toggle on", { ...closed, visible: true, toRecordOff: true }, { kind: "inToRecord", inToRecord: true }, { visible: true, toRecordOff: false }],
    ["toggle on a hidden exam", { ...open, visible: false, toRecordOff: false }, { kind: "inToRecord", inToRecord: false }, null],
    ["toggle before opening", { ...soon, visible: true, toRecordOff: false }, { kind: "inToRecord", inToRecord: false }, null],
    ["toggle without dates", { ...noDates, visible: true, toRecordOff: false }, { kind: "inToRecord", inToRecord: true }, null],
    ["Closes extended after a manual off", { ...open, visible: true, toRecordOff: true }, { kind: "dates", opensOn: "2026-12-01", closesOn: "2027-01-15" }, { visible: true, toRecordOff: true }],
    ["Opens moved into the future", { ...open, visible: true, toRecordOff: true }, { kind: "dates", opensOn: "2026-12-11", closesOn: "2026-12-20" }, { visible: true, toRecordOff: false }],
    ["Closes cleared", { ...open, visible: true, toRecordOff: true }, { kind: "dates", opensOn: "2026-12-01", closesOn: null }, { visible: true, toRecordOff: false }],
    ["dates on a hidden exam after a manual off", { ...open, visible: false, toRecordOff: true }, { kind: "dates", opensOn: "2026-12-02", closesOn: "2026-12-20" }, { visible: false, toRecordOff: true }],
    ["hide while on", { ...open, visible: true, toRecordOff: false }, { kind: "visible", visible: false }, { visible: false, toRecordOff: false }],
    ["hide after a manual off", { ...open, visible: true, toRecordOff: true }, { kind: "visible", visible: false }, { visible: false, toRecordOff: true }],
    ["make visible after it opened", { ...open, visible: false, toRecordOff: false }, { kind: "visible", visible: true }, { visible: true, toRecordOff: true }],
    ["make visible after it closed", { ...closed, visible: false, toRecordOff: false }, { kind: "visible", visible: true }, { visible: true, toRecordOff: true }],
    ["make visible before it opens", { ...soon, visible: false, toRecordOff: true }, { kind: "visible", visible: true }, { visible: true, toRecordOff: false }],
    ["make visible without dates", { ...noDates, visible: false, toRecordOff: true }, { kind: "visible", visible: true }, { visible: true, toRecordOff: false }],
    ["make an already visible exam visible", { ...open, visible: true, toRecordOff: true }, { kind: "visible", visible: true }, { visible: true, toRecordOff: true }],
  ] as const)("%s", (_label, exam, change, expected) => {
    expect(nvsExamSwitchesAfter(exam, change, today)).toEqual(expected);
  });
});
