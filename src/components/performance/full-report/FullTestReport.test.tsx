import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FullTestReport from "./FullTestReport";
import { allCentresMarks, rankByMarks } from "./ComparisonTab";
import type { ChapterTestReportData, QuestionStat, SchoolComparisonRow } from "@/types/question-analytics";
import type { ScoreJourneyData, ScoreJourneyRow } from "@/types/student-support";

vi.mock("../chapter-report/QuestionContentView", () => ({ default: () => <div>question content</div> }));

function q(position: number, overrides: Partial<QuestionStat>): QuestionStat {
  return {
    question_id: `q${position}`, cms_question_id: null, position, difficulty: "easy", subject: "Physics",
    chapter_id: null, chapter_name: `Chapter ${position + 1}`, priority: "Medium", question_type: "single-choice",
    topics: [], responses: 48, attempted: 20, correct: 10, incorrect: 10, skipped: 28, avg_time_seconds: 90,
    ...overrides,
  };
}

function centre(school: string, avg_marks: number, students: number, mine = false): SchoolComparisonRow {
  return {
    school, udise: school, program: "EMRS CoE", students, avg_attempt_rate: 30, avg_accuracy: 50, avg_score: 15,
    avg_marks, is_this_school: mine,
  };
}

const REPORT: ChapterTestReportData = {
  test: {
    session_id: "s4", test_name: "AIAT-04", test_format: "major_test", start_date: "2026-10-19", test_grade: 12,
    exam: "JEE Mains", subject: null, cms_test_id: "14611", chapter_code: null, chapter_name: null, priority: null,
    duration_minutes: null, total_questions: 75, max_marks: 300,
  },
  overview: { students: 48, avg_attempt_rate: 31.4, avg_accuracy: 57.6, avg_score: 14.6, appeared: 48, enrolled: 52, avg_time_minutes: 165 },
  gender: [{ gender: "female", students: 19, avg_attempt_rate: 30, avg_accuracy: 55, avg_score: 14 }],
  questions: [
    q(0, { correct: 4, incorrect: 13, attempted: 17, skipped: 31, priority: "High" }),
    q(25, { subject: "Chemistry", chapter_name: "Mole Concept", correct: 22, incorrect: 22 }),
  ],
  comparison: [centre("Centre A", 60, 30), centre("EMRS Bhopal", 43.7, 48, true), centre("Centre B", 60, 10)],
  subject_comparison: [
    { subject: "Physics", schools: [centre("Centre A", 20, 30), centre("EMRS Bhopal", 11.7, 48, true)] },
  ],
};

function row(name: string, results: Record<string, [string, number]>): ScoreJourneyRow {
  return {
    uid: name, studentId: null, name, gender: null, category: null, stream: "engineering", examStream: "engineering",
    predicted: null, mode: null, status: null, latestAl: null, toNext: null as unknown as ScoreJourneyRow["toNext"],
    trend: null, change: null, latestPct: null,
    results: Object.fromEntries(
      Object.entries(results).map(([sid, [level, marks]]) => [sid, { level, marks, max: 300, retest: false }]),
    ),
  };
}

const JOURNEY: ScoreJourneyData = {
  tests: [
    { sessionId: "s3", name: "AIAT-03", date: "2026-08-29", stream: "engineering", max: 300, retest: false },
    { sessionId: "s4", name: "AIAT-04", date: "2026-10-19", stream: "engineering", max: 300, retest: false },
  ],
  students: [row("Asha", { s3: ["M2", 61], s4: ["M1", 83] }), row("Ravi", { s4: ["Not Qualified", 20] })],
};

function mockFetch() {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url.includes("student-support") ? JOURNEY : REPORT),
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderReport() {
  return render(
    <FullTestReport
      schoolUdise="2332" grade={12} sessionId="s4" program="EMRS CoE" stream="engineering"
      classPerformance={<div>class performance</div>}
    />,
  );
}

describe("FullTestReport", () => {
  it("opens on Class Performance and fetches nothing else until another tab opens", () => {
    const fetchMock = mockFetch();
    renderReport();
    expect(screen.getByText("class performance")).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shares one report fetch between the question-level tabs", async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Questions to Revise" }));
    await screen.findByText("What to revise first");
    await user.click(screen.getByRole("button", { name: "Comparison" }));
    await screen.findByText("Comparison with Other Centres");
    const reportCalls = fetchMock.mock.calls.filter(([url]) => url.includes("chapter-test-report"));
    expect(reportCalls).toHaveLength(1);
    expect(screen.getByText("class performance")).not.toBeVisible();
  });

  it("shows one subject's questions with their chapter and priority, and the revision lists", async () => {
    mockFetch();
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Questions to Revise" }));
    expect(
      await screen.findByText("Q1 (Chapter 1, High priority): only 4 of 48 got it right — 13 wrong, 31 skipped"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Mole Concept")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chemistry" }));
    expect((await screen.findAllByText("Mole Concept")).length).toBeGreaterThan(0);
  });

  it("ranks centres by average marks, ties sharing a rank, per subject too", async () => {
    mockFetch();
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Comparison" }));
    const table = (await screen.findAllByRole("table")).at(-1)!;
    const ranks = within(table).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(ranks[0]).toMatch(/^1Centre A/);
    expect(ranks[1]).toMatch(/^1Centre B/);
    expect(ranks[2]).toMatch(/^3EMRS Bhopal/);
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Physics" }));
    expect(await screen.findByText("2 of 2")).toBeInTheDocument();
  });

  it("has neither Academic Levels nor Comparison for JNV NVS", () => {
    mockFetch();
    render(
      <FullTestReport
        schoolUdise="2332" grade={12} sessionId="s4" program="JNV NVS"
        classPerformance={<div>class performance</div>}
      />,
    );
    expect(screen.getByRole("button", { name: "Questions to Revise" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comparison" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Academic Levels" })).not.toBeInTheDocument();
  });

  it.each([
    [5, "2 of 5 students who appeared have a level here. The other 3 have no level on this test"],
    [3, "2 of 3 students who appeared have a level here. The other 1 has no level on this test"],
  ])("says how many of the %i who appeared have a level", async (appeared, text) => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes("student-support") ? { ...JOURNEY, appeared } : REPORT) }),
      ),
    );
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Academic Levels" }));
    expect(await screen.findByText((_, el) => el?.tagName === "P" && el.textContent!.startsWith(text))).toBeInTheDocument();
  });

  it("adds no levelled line when every student who appeared has a level", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes("student-support") ? { ...JOURNEY, appeared: 2 } : REPORT) }),
      ),
    );
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Academic Levels" }));
    await screen.findByText("M2 → M1");
    expect(screen.queryByText(/students who appeared have a level/)).not.toBeInTheDocument();
  });

  it.each([
    ["s9", JOURNEY, /at least 20% of a stream's students sat, not JEE Advanced/],
    ["s4", { ...JOURNEY, tests: JOURNEY.tests.map((t) => ({ ...t, retest: t.sessionId === "s4" })) }, /This is a retest/],
    ["s4", { ...JOURNEY, tests: JOURNEY.tests.map((t) => ({ ...t, stream: "cuet" })) }, /They are set for JEE, NEET, CA Foundation and CLAT/],
    ["s4", { ...JOURNEY, students: [] }, /No student has an academic level on this test yet/],
  ])("says why %s has no Academic Levels", async (sessionId, journey, why) => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes("student-support") ? journey : REPORT) }),
      ),
    );
    const user = userEvent.setup();
    render(
      <FullTestReport
        schoolUdise="2332" grade={12} sessionId={sessionId} program="EMRS CoE"
        classPerformance={<div>class performance</div>}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Academic Levels" }));
    expect(await screen.findByText(why)).toBeInTheDocument();
  });

  it("reads Academic Levels on its own: the Score journey for the session, and who moved", async () => {
    const fetchMock = mockFetch();
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Academic Levels" }));
    expect(await screen.findByText("M2 → M1")).toBeInTheDocument();
    expect(screen.getByText("61 → 83")).toBeInTheDocument();
    expect(screen.getByText("No students moved down.")).toBeInTheDocument();
    // First-test students as a count; the names behind it.
    expect(screen.getByText(/1 student sat their first full test/)).toBeInTheDocument();
    expect(screen.getByText("Ravi")).not.toBeVisible();
    const journeyCall = fetchMock.mock.calls.find(([url]) => url.includes("student-support"))!;
    expect(journeyCall[0]).toContain("sessionId=s4");
    expect(journeyCall[0]).toContain("program=EMRS+CoE");
    // It does not wait on, or start, the question-level report.
    expect(fetchMock.mock.calls.some(([url]) => url.includes("chapter-test-report"))).toBe(false);
  });

  it("still shows Academic Levels when the question-level report fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve(
          url.includes("student-support")
            ? { ok: true, json: () => Promise.resolve(JOURNEY) }
            : { ok: false, status: 404, json: () => Promise.resolve({ error: "No results" }) },
        ),
      ),
    );
    const user = userEvent.setup();
    renderReport();
    await user.click(screen.getByRole("button", { name: "Questions to Revise" }));
    await screen.findByText("No results");
    await user.click(screen.getByRole("button", { name: "Academic Levels" }));
    expect(await screen.findByText("M2 → M1")).toBeVisible();
  });

  it.each([
    ["EMRS CoE", true],
    ["JNV NVS", false],
  ])("asks for question text on a numbered CMS test only at a physical centre (%s)", async (program, shown) => {
    const withIds = { ...REPORT, questions: REPORT.questions.map((x, i) => ({ ...x, cms_question_id: 9000 + i })) };
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({ ok: true, json: () => Promise.resolve(url.includes("student-support") ? JOURNEY : withIds) }),
      ),
    );
    const user = userEvent.setup();
    render(
      <FullTestReport
        schoolUdise="2332" grade={12} sessionId="s4" program={program}
        classPerformance={<div>class performance</div>}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Questions to Revise" }));
    await user.click((await screen.findAllByRole("button", { name: /Q1/ }))[0]);
    expect(screen.queryAllByText("question content").length > 0).toBe(shown);
  });
});

describe("comparison helpers", () => {
  it("weights all centres by students", () => {
    expect(allCentresMarks([centre("A", 60, 30), centre("B", 40, 10)])).toBe(55);
    expect(allCentresMarks([])).toBeNull();
  });

  it("gives equal marks the same rank", () => {
    expect(rankByMarks([centre("A", 50, 1), centre("B", 60, 1), centre("C", 60, 1)]).map((r) => [r.row.school, r.rank])).toEqual([
      ["B", 1], ["C", 1], ["A", 3],
    ]);
  });
});
