import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import StudentResultsTable from "./StudentResultsTable";
import type { StudentDeepDiveRow, StudentQuestionRow } from "@/types/quiz";

const STUDENTS: StudentDeepDiveRow[] = [
  {
    student_name: "Asha Rao",
    enrollment_user_id: "368592",
    gender: "F",
    category: "OBC",
    academic_level: "Not Qualified",
    qualification_status: "Not Qualified",
    marks_scored: 40,
    max_marks: 100,
    percentage: 40,
    accuracy: 50,
    attempt_rate: 60,
    has_quiz_ended: true,
    subject_scores: [
      {
        subject: "Physics",
        percentage: 40,
        marks_scored: 10,
        max_marks: 25,
        accuracy: 50,
        attempt_rate: 60,
        chapters: [
          {
            subject: "Physics",
            chapter_name: "Kinematics",
            chapter_id: "c-kin",
            marks_scored: 4,
            max_marks: 8,
            accuracy: 50,
            attempt_rate: 100,
            total_questions: 2,
          },
        ],
      },
    ],
  },
];

const QUESTIONS: StudentQuestionRow[] = [
  { enrollment_user_id: "368592", chapter_id: "c-kin", chapter_name: "Kinematics", question_id: "q1", position_index: 0, status: "correct" },
  { enrollment_user_id: "368592", chapter_id: "c-kin", chapter_name: "Kinematics", question_id: "q2", position_index: 1, status: "skipped" },
];

const props = {
  students: STUDENTS,
  schoolUdise: "1234",
  grade: 12,
  sessionId: "sess-1",
};

function mockFetchOk(questions: StudentQuestionRow[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ questions }),
      })
    )
  );
}

beforeEach(() => {
  mockFetchOk(QUESTIONS);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("StudentResultsTable", () => {
  it("renders student rows without fetching question detail upfront", () => {
    render(<StudentResultsTable {...props} />);
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("badges a student who never submitted the test", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], has_quiz_ended: false }]}
      />
    );
    expect(screen.getByText("Test Incomplete")).toBeInTheDocument();
  });

  it("does not let an unsubmitted student consume a rank position", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[
          { ...STUDENTS[0], student_name: "Top Scorer", enrollment_user_id: "1", percentage: 90, has_quiz_ended: true },
          { ...STUDENTS[0], student_name: "Walked Out", enrollment_user_id: "2", percentage: 4, has_quiz_ended: false },
          { ...STUDENTS[0], student_name: "Second", enrollment_user_id: "3", percentage: 50, has_quiz_ended: true },
        ]}
      />
    );
    const rowFor = (name: string) =>
      screen.getByText(name).closest("tr") as HTMLElement;
    expect(rowFor("Top Scorer").textContent).toContain("01");
    expect(rowFor("Second").textContent).toContain("02");
    // Not "03" — ranking a non-participant misstates the "of N" a teacher reads.
    expect(rowFor("Walked Out").textContent).toContain("—");
  });

  it("sorts unsubmitted attempts below submitted ones on an equal score", () => {
    // A genuine 0% (negative marking, submitted) must outrank a 0% walkout,
    // otherwise the ranked column reads out of order.
    render(
      <StudentResultsTable
        {...props}
        students={[
          { ...STUDENTS[0], student_name: "Walked Out", enrollment_user_id: "1", percentage: 0, has_quiz_ended: false },
          { ...STUDENTS[0], student_name: "Scored Zero", enrollment_user_id: "2", percentage: 0, has_quiz_ended: true },
        ]}
      />
    );
    const names = screen.getAllByRole("row").slice(1).map((r) => r.textContent || "");
    const iZero = names.findIndex((t) => t.includes("Scored Zero"));
    const iOut = names.findIndex((t) => t.includes("Walked Out"));
    expect(iZero).toBeLessThan(iOut);
  });

  it("gives two Students with the same name their own rank", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[
          { ...STUDENTS[0], student_name: "Priya Kumari", enrollment_user_id: "1001", percentage: 80 },
          { ...STUDENTS[0], student_name: "Priya Kumari", enrollment_user_id: "1002", percentage: 30 },
          // No id: the row falls back to the name and still gets a rank.
          { ...STUDENTS[0], student_name: "No Id", enrollment_user_id: null, percentage: 50 },
        ]}
      />
    );
    const ranks = screen
      .getAllByRole("row")
      .slice(1)
      .map((r) => r.querySelector("td")?.textContent);
    expect(ranks).toEqual(["01", "02", "03"]);
  });

  it("expands only the clicked Student when two Students share a name", async () => {
    render(
      <StudentResultsTable
        {...props}
        students={[
          { ...STUDENTS[0], student_name: "Priya Kumari", enrollment_user_id: "1001", percentage: 80 },
          { ...STUDENTS[0], student_name: "Priya Kumari", enrollment_user_id: "1002", percentage: 30 },
        ]}
      />
    );
    fireEvent.click(screen.getAllByText("Priya Kumari")[0]);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText("Physics")).toHaveLength(1);
  });

  it("shows no badge when submission status is unknown", () => {
    // Report docs written before etl-next carried the flag have no value at all.
    // Treating that as unsubmitted would badge every historical test.
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], has_quiz_ended: null }]}
      />
    );
    expect(screen.queryByText("Test Incomplete")).not.toBeInTheDocument();
  });

  it("shows no badge for a submitted attempt", () => {
    render(<StudentResultsTable {...props} />);
    expect(screen.queryByText("Test Incomplete")).not.toBeInTheDocument();
  });

  it("renders the student's social category as a chip", () => {
    render(<StudentResultsTable {...props} />);
    expect(screen.getByText("Category")).toBeInTheDocument();
    expect(screen.getByText("OBC")).toBeInTheDocument();
  });

  it("renders an em-dash for a student with no recorded category", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], category: null }]}
      />
    );
    // The category badge's dash (the time cell, empty here, has its own).
    expect(screen.getAllByText("—").some((el) => el.tagName === "SPAN")).toBe(true);
  });

  it("shortens the long AL values so they fit a table cell", () => {
    render(<StudentResultsTable {...props} />);
    expect(screen.getByText("AL")).toBeInTheDocument();
    // "Not Qualified" -> "NQ"; the raw value must not leak into the cell.
    expect(screen.getByText("NQ")).toBeInTheDocument();
    expect(screen.queryByText("Not Qualified")).not.toBeInTheDocument();
  });

  it("renders M1/B1-style ALs verbatim", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], academic_level: "M1" }]}
      />
    );
    expect(screen.getByText("M1")).toBeInTheDocument();
  });

  it("shows NA for a test with no AL (e.g. a chapter test)", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], academic_level: null }]}
      />
    );
    expect(screen.getByText("NA")).toBeInTheDocument();
  });

  // Advanced papers still carry an AL on the fact row, but the warehouse
  // excludes them from dim_student.academic_level — showing one here would
  // contradict the student's real level (#326 review).
  it("drops the AL column entirely for an Advanced test", () => {
    render(
      <StudentResultsTable {...props} testName="Advanced MoT 2 (Paper-1)-PB" />
    );
    expect(screen.queryByText("AL")).not.toBeInTheDocument();
    expect(screen.queryByText("NQ")).not.toBeInTheDocument();
    // The rest of the row is untouched.
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByText("40/100")).toBeInTheDocument();
  });

  // qualification_status is derived from the AL codes by the same fact model —
  // on Advanced rows it restates them 1:1 — so leaving it visible would
  // republish the hidden verdict under another name.
  it("drops On Track too for an Advanced test, since it restates the AL", () => {
    render(
      <StudentResultsTable {...props} testName="Advanced MoT 2 (Paper-1)-PB" />
    );
    expect(screen.queryByText("On Track")).not.toBeInTheDocument();
    expect(screen.queryByText("Off track")).not.toBeInTheDocument();
    expect(screen.queryByText("On track")).not.toBeInTheDocument();
  });

  it("matches Advanced on the name however it is cased or embedded", () => {
    for (const name of [
      "JEE ADVANCED MOCK 5 - PAPER 1",
      "CT06-NLM-ADVANCED-N",
      "11C3 - Periodic Table - JEE Advanced",
    ]) {
      const { unmount } = render(
        <StudentResultsTable {...props} testName={name} />
      );
      expect(screen.queryByText("AL")).not.toBeInTheDocument();
      unmount();
    }
  });

  it("keeps the AL and On Track columns for a non-Advanced test", () => {
    render(<StudentResultsTable {...props} testName="Major Test 4" />);
    expect(screen.getByText("AL")).toBeInTheDocument();
    expect(screen.getByText("NQ")).toBeInTheDocument();
    expect(screen.getByText("On Track")).toBeInTheDocument();
    expect(screen.getByText("Off track")).toBeInTheDocument();
  });

  it("drops the AL and On Track columns for JNV NVS", () => {
    render(<StudentResultsTable {...props} program="JNV NVS" testName="Major Test 4" />);
    expect(screen.queryByText("AL")).not.toBeInTheDocument();
    expect(screen.queryByText("NQ")).not.toBeInTheDocument();
    expect(screen.queryByText("On Track")).not.toBeInTheDocument();
    expect(screen.queryByText("Off track")).not.toBeInTheDocument();
    // The rest of the row is untouched.
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByText("40/100")).toBeInTheDocument();
  });

  // The expanded row must span the whole table in every column variant, so the
  // subject breakdown never leaves a ragged gap under the trailing columns.
  it.each([
    // Every program has Time Spent; NVS has no AL / On Track.
    ["JNV NVS", { program: "JNV NVS", testName: "Major Test 4" }, 9],
    ["non-NVS", { program: "CoE", testName: "Major Test 4" }, 11],
    ["Advanced", { program: "CoE", testName: "Advanced MoT 2 (Paper-1)-PB" }, 9],
  ])("spans every header column in the expanded row (%s)", (_label, extra, columns) => {
    const { container } = render(<StudentResultsTable {...props} {...extra} />);
    const headerCells = container.querySelectorAll(":scope table > thead > tr > th");
    expect(headerCells).toHaveLength(columns);

    fireEvent.click(screen.getByText("Asha Rao"));
    const expandedCell = container.querySelector(":scope table > tbody > tr > td[colspan]");
    expect(expandedCell).toHaveAttribute("colspan", String(columns));
  });

  it("flags on-track / off-track from qualification_status (#28 item 2)", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], qualification_status: "Qualified" }]}
      />
    );
    expect(screen.getByText("On Track")).toBeInTheDocument();
    expect(screen.getByText("On track")).toBeInTheDocument();
  });

  it("shows Off track for a Not Qualified student using defined warning theme tokens", () => {
    render(<StudentResultsTable {...props} />);
    const badge = screen.getByText("Off track");
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveClass("bg-warning-bg", "text-warning-text", "border-warning-border/30");
    expect(badge).not.toHaveClass("text-warning", "border-warning/30");
  });

  it("shows NA rather than guessing when qualification_status is absent", () => {
    render(
      <StudentResultsTable
        {...props}
        students={[{ ...STUDENTS[0], qualification_status: null }]}
      />
    );
    expect(screen.getByText("NA")).toBeInTheDocument();
    expect(screen.queryByText("On track")).not.toBeInTheDocument();
    expect(screen.queryByText("Off track")).not.toBeInTheDocument();
  });

  it("fetches question detail once on first student expand and drills down to question level (0-based index -> Q1)", async () => {
    render(<StudentResultsTable {...props} />);

    // Expand the student -> triggers the one-time fetch.
    fireEvent.click(screen.getByText("Asha Rao"));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const url = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(url).toContain("/api/quiz-analytics/1234/student-questions");
    expect(url).toContain("grade=12");
    expect(url).toContain("sessionId=sess-1");

    // Drill: subject -> chapter -> questions.
    fireEvent.click(screen.getByText("Physics"));
    fireEvent.click(await screen.findByText("Kinematics"));

    // position_index 0 renders as Q1 (off-by-one fix), 1 -> Q2.
    await screen.findByText("Q1");
    expect(screen.getByText("Q2")).toBeInTheDocument();
    expect(screen.getByText("Correct")).toBeInTheDocument();
    expect(screen.getByText("Skipped")).toBeInTheDocument();
  });

  it("styles partially correct question status with the defined text-warning-text token", async () => {
    mockFetchOk([
      {
        enrollment_user_id: "368592",
        chapter_id: "c-kin",
        chapter_name: "Kinematics",
        question_id: "q-partial",
        position_index: 0,
        status: "partial",
      },
    ]);
    render(<StudentResultsTable {...props} />);

    fireEvent.click(screen.getByText("Asha Rao"));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Physics"));
    fireEvent.click(await screen.findByText("Kinematics"));

    const partialCell = await screen.findByText("Partially correct");
    expect(partialCell).toHaveClass("text-warning-text");
    expect(partialCell).not.toHaveClass("text-warning");
  });

  it("does not re-fetch when the student is collapsed and re-expanded", async () => {
    render(<StudentResultsTable {...props} />);

    fireEvent.click(screen.getByText("Asha Rao"));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Asha Rao")); // collapse
    fireEvent.click(screen.getByText("Asha Rao")); // re-expand

    // Still only the single initial fetch — data is cached.
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows an error banner when the question fetch fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 500,
          json: () => Promise.resolve({ error: "BQ outage" }),
        })
      )
    );
    render(<StudentResultsTable {...props} />);
    fireEvent.click(screen.getByText("Asha Rao"));
    await screen.findByText(/BQ outage/);
  });

  describe("JNV NVS Time Spent column", () => {
    const nvsStudent = (
      name: string,
      seconds: number | null | undefined,
      extra: Partial<StudentDeepDiveRow> = {}
    ): StudentDeepDiveRow => ({
      ...STUDENTS[0],
      student_name: name,
      // Each row is a different Student, so each gets its own id.
      enrollment_user_id: `id-${name}`,
      time_spent_seconds: seconds,
      ...extra,
    });
    const headerTexts = (container: HTMLElement) =>
      [...container.querySelectorAll(":scope table > thead > tr > th")].map(
        (th) => th.textContent
      );
    const bodyOrder = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.querySelector("td:nth-child(2)")?.textContent || "");

    it("shows Time Spent (min) right after Attempt Rate, with minutes or an em-dash", () => {
      const { container } = render(
        <StudentResultsTable
          {...props}
          program="JNV NVS"
          students={[
            nvsStudent("Asha Rao", 1530),
            nvsStudent("No Time", null, { percentage: 10 }),
            nvsStudent("Quick", 20, { percentage: 5 }),
          ]}
        />
      );
      const headers = headerTexts(container);
      expect(headers[headers.length - 2]).toBe("Attempt Rate");
      expect(headers[headers.length - 1]).toBe("Time Spent (min)");

      const cells = (name: string) =>
        [...(screen.getByText(name).closest("tr") as HTMLElement).querySelectorAll("td")];
      expect(cells("Asha Rao").at(-1)!.textContent).toBe("26");
      expect(cells("No Time").at(-1)!.textContent).toBe("—");
      expect(cells("Quick").at(-1)!.textContent).toBe("<1");
    });

    it("shows subject times and a blank time cell on chapter rows", () => {
      render(
        <StudentResultsTable
          {...props}
          program="JNV NVS"
          students={[
            nvsStudent("Asha Rao", 1530, {
              subject_scores: [
                { ...STUDENTS[0].subject_scores[0], time_spent_seconds: 610 },
              ],
            }),
          ]}
        />
      );
      fireEvent.click(screen.getByText("Asha Rao"));
      const subjectHeaders = [
        ...(screen.getByText("Subject").closest("tr") as HTMLElement).querySelectorAll("th"),
      ].map((th) => th.textContent);
      expect(subjectHeaders.at(-1)).toBe("Time Spent (min)");

      const subjectCells = [
        ...(screen.getByText("Physics").closest("tr") as HTMLElement).querySelectorAll("td"),
      ];
      expect(subjectCells).toHaveLength(6);
      expect(subjectCells.at(-1)!.textContent).toBe("10");

      fireEvent.click(screen.getByText("Physics"));
      const chapterCells = [
        ...(screen.getByText("Kinematics").closest("tr") as HTMLElement).querySelectorAll("td"),
      ];
      expect(chapterCells).toHaveLength(6);
      expect(chapterCells.at(-1)!.textContent).toBe("");
    });

    it("widens question rows by one column so they stay aligned", async () => {
      // The mocked QUESTIONS belong to STUDENTS[0], so keep its id.
      const student = nvsStudent("Asha Rao", 1530, {
        enrollment_user_id: STUDENTS[0].enrollment_user_id,
      });
      render(<StudentResultsTable {...props} program="JNV NVS" students={[student]} />);
      fireEvent.click(screen.getByText("Asha Rao"));
      fireEvent.click(screen.getByText("Physics"));
      // The default 1 s wait is too short on a busy CI runner (this test failed there
      // several times on unrelated branches); wait longer for each async step.
      fireEvent.click(await screen.findByText("Kinematics", {}, { timeout: 5000 }));
      const q1Row = (await screen.findByText("Q1", {}, { timeout: 5000 })).closest("tr") as HTMLElement;
      expect(q1Row.querySelector("td[colspan]")).toHaveAttribute("colspan", "5");
    }, 15000);

    it("sorts by time with nulls last in both directions, keeping unsubmitted below", () => {
      render(
        <StudentResultsTable
          {...props}
          program="JNV NVS"
          students={[
            nvsStudent("Slow", 3000),
            nvsStudent("Unknown", null),
            nvsStudent("Fast", 600),
            nvsStudent("Walked Out", 60, { has_quiz_ended: false }),
            nvsStudent("Middle", 1500),
          ]}
        />
      );
      const header = screen.getByText("Time Spent (min)");

      fireEvent.click(header); // desc first
      expect(bodyOrder().map((t) => t.replace(/Test Incomplete|[▶▼]/g, "").trim())).toEqual([
        "Slow",
        "Middle",
        "Fast",
        "Unknown",
        "Walked Out",
      ]);

      fireEvent.click(header); // asc
      expect(bodyOrder().map((t) => t.replace(/Test Incomplete|[▶▼]/g, "").trim())).toEqual([
        "Fast",
        "Middle",
        "Slow",
        "Unknown",
        "Walked Out",
      ]);
    });

    it("has the time column for a physical centre too", () => {
      render(
        <StudentResultsTable {...props} program="JNV CoE" students={[nvsStudent("Asha Rao", 1530)]} />
      );
      expect(screen.getByText("Time Spent (min)")).toBeInTheDocument();
      expect(screen.getByText("26")).toBeInTheDocument();
    });
  });
});
