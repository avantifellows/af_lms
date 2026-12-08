import { describe, expect, it } from "vitest";
import { levelMovement } from "./level-movement";
import type { JourneyTest, ScoreJourneyData, ScoreJourneyRow, TestResult } from "@/types/student-support";

function test(sessionId: string, date: string, overrides: Partial<JourneyTest> = {}): JourneyTest {
  return { sessionId, name: sessionId.toUpperCase(), date, stream: "engineering", max: 300, retest: false, ...overrides };
}

const T1 = test("t1", "2026-07-01");
const T2 = test("t2", "2026-08-29");
const NEET = test("neet", "2026-09-10", { stream: "medical" });
const RETEST = test("t2r", "2026-09-15", { retest: true });
const T3 = test("t3", "2026-10-19");

function student(name: string, results: Record<string, [string, number | null] | TestResult>): ScoreJourneyRow {
  return {
    uid: name.toLowerCase(),
    studentId: null,
    name,
    gender: null,
    category: null,
    stream: "engineering",
    examStream: "engineering",
    predicted: null,
    mode: null,
    status: null,
    latestAl: null,
    toNext: null as unknown as ScoreJourneyRow["toNext"],
    trend: null,
    change: null,
    latestPct: null,
    results: Object.fromEntries(
      Object.entries(results).map(([sid, r]) => [
        sid,
        Array.isArray(r) ? { level: r[0], marks: r[1], max: 300, retest: false } : r,
      ]),
    ),
  };
}

function journey(students: ScoreJourneyRow[]): ScoreJourneyData {
  return { tests: [T1, T2, NEET, RETEST, T3], students };
}

describe("levelMovement", () => {
  it("counts each test's levels, reading Not Qualified as M3", () => {
    const m = levelMovement(
      journey([
        student("Asha", { t1: ["M2", 60], t2: ["M2", 70], t3: ["M1", 90] }),
        student("Ravi", { t1: ["Not Qualified", 20], t3: ["Not Qualified", 25] }),
        student("Meena", { t2: ["M1", 100], t3: ["M2", 70] }),
      ]),
      "t3",
    )!;
    expect(m.levels).toEqual(["M1", "M2", "M3"]);
    expect(m.previous?.sessionId).toBe("t2");
    // NEET and retest columns are not this stream's history.
    expect(m.history.map((h) => [h.test.sessionId, h.counts])).toEqual([
      ["t1", { M1: 0, M2: 1, M3: 1 }],
      ["t2", { M1: 1, M2: 1, M3: 0 }],
      ["t3", { M1: 1, M2: 1, M3: 1 }],
    ]);
  });

  it("compares each student with their own previous test", () => {
    const m = levelMovement(
      journey([
        // Missed t2: compared with t1.
        student("Ravi", { t1: ["M3", 20], t3: ["M2", 45] }),
        student("Asha", { t1: ["M2", 60], t2: ["M2", 70], t3: ["M1", 90] }),
      ]),
      "t3",
    )!;
    expect(m.movedUp.map((x) => [x.name, x.from.test.sessionId, x.from.level, x.to.level, x.change])).toEqual([
      ["Asha", "t2", "M2", "M1", 20],
      ["Ravi", "t1", "M3", "M2", 25],
    ]);
  });

  it("skips a student's retest when finding their previous test", () => {
    const retest: TestResult = { level: "M1", marks: 99, max: 300, retest: true };
    const m = levelMovement(journey([student("Asha", { t2: ["M2", 50], t2r: retest, t3: ["M2", 55] })]), "t3")!;
    expect(m.stayed).toEqual([
      { level: "M2", students: [expect.objectContaining({ name: "Asha", change: 5 })] },
    ]);
  });

  it("orders movers by transition, then by size of change", () => {
    const m = levelMovement(
      journey([
        student("A", { t2: ["M2", 60], t3: ["M1", 80] }),
        student("B", { t2: ["M3", 20], t3: ["M1", 80] }),
        student("C", { t2: ["M2", 50], t3: ["M1", 90] }),
        student("D", { t2: ["M1", 90], t3: ["M3", 20] }),
        student("E", { t2: ["M1", 80], t3: ["M2", 70] }),
        student("F", { t2: ["M1", 95], t3: ["M2", 60] }),
        student("G", { t2: ["M2", 40], t3: ["M3", 25] }),
      ]),
      "t3",
    )!;
    expect(m.movedUp.map((x) => x.name)).toEqual(["B", "C", "A"]);
    expect(m.movedDown.map((x) => x.name)).toEqual(["F", "E", "D", "G"]);
  });

  it("groups the students who stayed by level, biggest gain first", () => {
    const m = levelMovement(
      journey([
        student("A", { t2: ["M2", 50], t3: ["M2", 40] }),
        student("B", { t2: ["M2", 40], t3: ["M2", 66] }),
        student("C", { t2: ["M1", 90], t3: ["M1", 90] }),
      ]),
      "t3",
    )!;
    expect(m.stayed.map((g) => [g.level, g.students.map((s) => [s.name, s.change])])).toEqual([
      ["M1", [["C", 0]]],
      ["M2", [["B", 26], ["A", -10]]],
    ]);
  });

  it("names students sitting their first test instead of listing them", () => {
    const m = levelMovement(journey([student("New", { t3: ["M2", 50] })]), "t3")!;
    expect(m.firstTest).toEqual(["New"]);
    expect(m.movedUp).toEqual([]);
  });

  it("uses the B levels for a NEET test", () => {
    const ira = { ...student("Ira", { neet: ["Not Qualified", 150] }), stream: "medical" };
    const m = levelMovement(journey([ira]), "neet")!;
    expect(m.levels).toEqual(["B1", "B2", "B3"]);
    expect(m.history.at(-1)?.counts).toEqual({ B1: 0, B2: 0, B3: 1 });
    expect(m.previous).toBeNull();
  });

  it("is null for a test the journey does not level, or a retest", () => {
    expect(levelMovement(journey([]), "unknown")).toBeNull();
    expect(levelMovement(journey([student("A", { t2r: ["M1", 99] })]), "t2r")).toBeNull();
    expect(levelMovement(journey([]), "t3")).toBeNull();
  });

  it("reads CA Foundation on its own two levels, and leaves out other streams' tests", () => {
    const ca1 = test("ca1", "2026-10-06", { stream: "ca", max: 400 });
    const ca2 = test("ca2", "2026-11-19", { stream: "ca", max: 400 });
    const m = levelMovement(
      {
        tests: [T1, ca1, ca2],
        students: [
          student("Asha", { ca1: ["Not Qualified", 120], ca2: ["Cf1", 210] }),
          student("Ravi", { t1: ["M2", 60], ca1: ["Cf1", 220], ca2: ["Cf1", 230] }),
        ],
      },
      "ca2",
    )!;
    expect(m.levels).toEqual(["Cf1", "Not Qualified"]);
    expect(m.history.map((h) => [h.test.sessionId, h.counts])).toEqual([
      ["ca1", { Cf1: 1, "Not Qualified": 1 }],
      ["ca2", { Cf1: 2, "Not Qualified": 0 }],
    ]);
    expect(m.movedUp.map((x) => `${x.name} ${x.from.level}→${x.to.level}`)).toEqual(["Asha Not Qualified→Cf1"]);
    expect(m.stayed).toEqual([{ level: "Cf1", students: [expect.objectContaining({ name: "Ravi", change: 10 })] }]);
  });

  it("has nothing for a test without levels (CET, CUET, NDA)", () => {
    const cet = test("cet", "2026-11-19", { stream: "cet" });
    const m = levelMovement(
      { tests: [cet], students: [student("Asha", { cet: ["Not Eligible for Academic Level", 80] })] },
      "cet",
    );
    expect(m).toBeNull();
  });

  it("is null for a stream with no levels of its own, whatever its rows say", () => {
    const cet = test("cet", "2026-11-19", { stream: "cet" });
    expect(levelMovement({ tests: [T1, cet], students: [student("Asha", { t1: ["M2", 60], cet: ["M1", 80] })] }, "cet")).toBeNull();
  });

  it("leaves a NEET student out of a JEE test at a physical centre, but not at JNV NVS", () => {
    const neetStudent = { ...student("Ira", { t2: ["M2", 50], t3: ["M1", 90] }), stream: "Medical" };
    const students = [student("Asha", { t2: ["M2", 60], t3: ["M2", 70] }), neetStudent];
    const centre = levelMovement(journey(students), "t3", "EMRS CoE")!;
    expect(centre.history.at(-1)?.counts).toEqual({ M1: 0, M2: 1, M3: 0 });
    expect(centre.movedUp).toEqual([]);
    const nvs = levelMovement(journey(students), "t3", "JNV NVS")!;
    expect(nvs.history.at(-1)?.counts).toEqual({ M1: 1, M2: 1, M3: 0 });
    expect(nvs.movedUp.map((x) => x.name)).toEqual(["Ira"]);
  });

  it("lists a mover with no marks change last, gains and drops alike", () => {
    const m = levelMovement(
      journey([
        student("A", { t2: ["M1", null], t3: ["M2", 70] }),
        student("B", { t2: ["M1", 90], t3: ["M2", 80] }),
        student("C", { t2: ["M2", null], t3: ["M1", 95] }),
        student("D", { t2: ["M2", 60], t3: ["M1", 80] }),
      ]),
      "t3",
    )!;
    expect(m.movedDown.map((x) => x.name)).toEqual(["B", "A"]);
    expect(m.movedUp.map((x) => x.name)).toEqual(["D", "C"]);
  });

  it("reads a stream-less test on the JEE scale only, leaving B levels out", () => {
    const open = test("open", "2026-11-01", { stream: null });
    const m = levelMovement(
      { tests: [open], students: [student("Asha", { open: ["M2", 60] }), student("Ira", { open: ["B1", 90] })] },
      "open",
    )!;
    expect(m.history.at(-1)?.counts).toEqual({ M1: 0, M2: 1, M3: 0 });
    expect(m.firstTest).toEqual(["Asha"]);
  });
});
