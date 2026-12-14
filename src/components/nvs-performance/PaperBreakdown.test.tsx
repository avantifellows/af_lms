import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import PaperBreakdown from "./PaperBreakdown";
import { paperBreakdown, type NvsSheet } from "@/lib/nvs-performance-rules";
import type { NvsChapterResult, NvsMonthResponse, NvsPerformancePaper, NvsQuestionResult } from "@/types/nvs-performance";

// A Paper's Chapters to focus on and subjects → chapters → questions table
// (#553, PF-D0, PF-D3–PF-D6): render details only. Rows are made up; every
// figure is worked out by hand beside it.

const paper = (label: string, grade: number): NvsPerformancePaper => ({
  key: `2026-11/G${grade} ${label}`,
  month: "2026-11",
  seriesKey: `G${grade} ${label}`,
  seriesLabel: `Grade ${grade} · ${label}`,
  grade,
  sessions: [{ quizId: `q-${label}`, sessionId: "1", sessionKey: "k", name: label }],
  opensAt: null,
  closesAt: null,
  status: "results",
});
const JEE = paper("JEE", 11);
const CLAT = paper("CLAT", 12);

const chapter = (userId: string, subject: string, name: string, marks: number, maxMarks: number, engineering: string | null = null): NvsChapterResult => ({
  userId,
  paperKey: JEE.key,
  subject,
  chapter: name,
  marks,
  maxMarks,
  correct: null,
  attempted: null,
  questions: null,
  timeSpent: null,
  chapterOrder: null,
  priority: { engineering, medical: null },
});
const question = (paperKey: string, subject: string, name: string | null, questionNumber: number, incorrect: number): NvsQuestionResult => ({
  paperKey,
  subject,
  chapter: name,
  questionNumber,
  tookTest: 2,
  correct: 2 - incorrect,
  incorrect,
  notAttempted: 0,
});

// Physics: Optics 97/500 = 19.4% → "19%" (red, to focus on); Waves 49/250 =
// 19.6% → "20%" (not red); Heat 3/4 = 75%. Chemistry: Atoms 0/4 = 0%.
const DETAIL: NvsMonthResponse = {
  month: "2026-11",
  chapters: [
    chapter("A", "Physics", "Heat", 3, 4),
    chapter("A", "Physics", "Optics", 97, 500, "High"),
    chapter("A", "Physics", "Waves", 49, 250),
    chapter("A", "Chemistry", "Atoms", 0, 4),
  ],
  questions: [
    question(JEE.key, "Physics", "Optics", 7, 1),
    question(JEE.key, "Physics", "Optics", 8, 2),
    question(JEE.key, "Chemistry", "Atoms", 20, 2),
  ],
};

function renderJee(onDownload: (sheets: NvsSheet[]) => Promise<void> = async () => {}) {
  return render(<PaperBreakdown breakdown={paperBreakdown({ papers: [JEE], results: [] }, DETAIL, JEE.key)} onDownload={onDownload} />);
}

const table = () => screen.getByRole("table", { name: "Subjects, chapters and questions" });
const rowOf = (name: string) => within(table()).getByRole("row", { name: new RegExp(`^${name}\\b`) });

describe("PaperBreakdown", () => {
  it("marks a chapter red on its rounded value: 19% is, 20% is not", () => {
    renderJee();

    expect(within(rowOf("Optics")).getByText("19%")).toHaveClass("text-danger");
    expect(within(rowOf("Waves")).getByText("20%")).not.toHaveClass("text-danger");
  });

  it("heads Chapters to focus on with the count and groups the tiles by subject, never saying reteach", () => {
    renderJee();

    const section = screen.getByRole("region", { name: /Chapters to focus on/ });
    expect(within(section).getByRole("heading", { level: 4, name: "Chapters to focus on · 2 of 4" })).toBeInTheDocument();
    expect(within(section).getAllByRole("heading", { level: 5 }).map((h) => h.textContent)).toEqual(["Physics", "Chemistry"]);
    expect(within(section).getByRole("button", { name: /Optics/ })).toHaveTextContent(/19%.*High/);
    expect(document.body.textContent).not.toMatch(/reteach/i);
  });

  it("opens a chapter's questions, most incorrect first, from its tile", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderJee();
    expect(screen.queryByRole("table", { name: "Questions · Optics" })).not.toBeInTheDocument();

    await userEvent.click(within(screen.getByRole("region", { name: /Chapters to focus on/ })).getByRole("button", { name: /Optics/ }));

    const questions = screen.getByRole("table", { name: "Questions · Optics" });
    expect(within(questions).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Q8", "Q7"]);
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("shows a priority column on a JEE Paper", () => {
    renderJee();

    expect(within(table()).getByRole("columnheader", { name: /Priority/ })).toBeInTheDocument();
    expect(within(rowOf("Optics")).getByText("High")).toBeInTheDocument();
  });

  it("says so when no chapter is under 20%", () => {
    const strong = { ...DETAIL, chapters: DETAIL.chapters.filter((c) => c.chapter === "Heat") };
    render(<PaperBreakdown breakdown={paperBreakdown({ papers: [JEE], results: [] }, strong, JEE.key)} onDownload={async () => {}} />);

    expect(screen.getByText("No chapter is under 20% on this paper")).toBeInTheDocument();
  });

  it("goes from subjects straight to questions on a Paper with no chapter level, with no Chapters to focus on or priority", () => {
    const detail: NvsMonthResponse = { month: "2026-11", chapters: [], questions: [question(CLAT.key, "English", null, 1, 1)] };
    render(<PaperBreakdown breakdown={paperBreakdown({ papers: [CLAT], results: [] }, detail, CLAT.key)} onDownload={async () => {}} />);

    expect(screen.queryByRole("region", { name: /Chapters to focus on/ })).not.toBeInTheDocument();
    expect(within(table()).queryByRole("columnheader", { name: /Priority/ })).not.toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Questions · English" })).toBeInTheDocument();
  });

  it("shows a run-together warehouse subject name with spaces, on screen and in the download (#553 browser check 3)", async () => {
    const detail: NvsMonthResponse = {
      month: "2026-11",
      chapters: [],
      questions: [question(CLAT.key, "QuantitativeAptitude", null, 1, 1), question(CLAT.key, "GK", null, 2, 0)],
    };
    const onDownload = vi.fn<(sheets: NvsSheet[]) => Promise<void>>(async () => {});
    render(<PaperBreakdown breakdown={paperBreakdown({ papers: [CLAT], results: [] }, detail, CLAT.key)} onDownload={onDownload} />);

    expect(within(table()).getByRole("button", { name: /^Quantitative Aptitude/ })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Questions · Quantitative Aptitude" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Questions · GK" })).toBeInTheDocument();
    expect(screen.queryByText("QuantitativeAptitude")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));
    const [subjects] = onDownload.mock.calls[0][0];
    expect(subjects.rows.map((row) => row[0])).toEqual(expect.arrayContaining(["Quantitative Aptitude", "GK"]));
  });

  it("names the sheets beside Download for teachers and hands them over on click", async () => {
    const onDownload = vi.fn<(sheets: NvsSheet[]) => Promise<void>>(async () => {});
    renderJee(onDownload);

    expect(screen.getByText("Subjects · Subjects + chapters · Subjects + chapters + questions")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));

    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDownload.mock.calls[0][0].map((sheet) => sheet.name)).toEqual(["Subjects", "Subjects + chapters", "Subjects + chapters + questions"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("downloads the table in the order on screen after a sort", async () => {
    const onDownload = vi.fn<(sheets: NvsSheet[]) => Promise<void>>(async () => {});
    renderJee(onDownload);
    // Default: chapters weakest first (Optics 19%, Waves 20%, Heat 75%); the
    // subjects carry no score here (no year results), so they keep their order.
    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));
    expect(onDownload.mock.calls[0][0][1].rows.map((row) => `${row[0]}|${row[1]}`)).toEqual([
      "Physics|",
      "Physics|Optics",
      "Physics|Waves",
      "Physics|Heat",
      "Chemistry|",
      "Chemistry|Atoms",
    ]);

    // Subject / chapter, A → Z: Chemistry first; Physics' chapters Heat, Optics, Waves.
    await userEvent.click(within(table()).getByRole("button", { name: /Subject \/ chapter/ }));
    expect(within(table()).getAllByRole("rowheader").map((cell) => cell.textContent?.replace(/^[▾▸]/, ""))).toEqual([
      "Chemistry",
      "Atoms",
      "Physics",
      "Heat",
      "Optics",
      "Waves",
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));

    const sorted = onDownload.mock.calls[1][0];
    expect(sorted[0].rows.map((row) => row[0])).toEqual(["Chemistry", "Physics"]);
    expect(sorted[1].rows.map((row) => `${row[0]}|${row[1]}`)).toEqual([
      "Chemistry|",
      "Chemistry|Atoms",
      "Physics|",
      "Physics|Heat",
      "Physics|Optics",
      "Physics|Waves",
    ]);
    expect(sorted[2].rows.map((row) => `${row[1]}|${row[2]}`).filter((key) => key.endsWith("|Q8") || key.endsWith("|Q7"))).toEqual([
      "Optics|Q8",
      "Optics|Q7",
    ]);
  });

  it("downloads a chapter's questions in the order its question table is sorted (#610 review #8)", async () => {
    const onDownload = vi.fn<(sheets: NvsSheet[]) => Promise<void>>(async () => {});
    renderJee(onDownload);
    const opticsQuestions = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));
      const sheets = onDownload.mock.calls.at(-1)![0];
      return sheets[2].rows.filter((row) => row[1] === "Optics" && row[2] !== "").map((row) => row[2]);
    };

    // Default: most incorrect first (Q8 has 2, Q7 has 1).
    expect(await opticsQuestions()).toEqual(["Q8", "Q7"]);

    // Question, high → low, then low → high: the download follows the table on screen.
    await userEvent.click(within(table()).getByRole("button", { name: /Optics/ }));
    const questions = screen.getByRole("table", { name: "Questions · Optics" });
    await userEvent.click(within(questions).getByRole("button", { name: /Question/ }));
    await userEvent.click(within(questions).getByRole("button", { name: /Question/ }));
    expect(within(questions).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Q7", "Q8"]);
    expect(await opticsQuestions()).toEqual(["Q7", "Q8"]);
  });

  it("downloads a chapterless subject's questions in the order its question table is sorted", async () => {
    const detail: NvsMonthResponse = {
      month: "2026-11",
      chapters: [],
      questions: [question(CLAT.key, "English", null, 1, 2), question(CLAT.key, "English", null, 2, 1)],
    };
    const onDownload = vi.fn<(sheets: NvsSheet[]) => Promise<void>>(async () => {});
    render(<PaperBreakdown breakdown={paperBreakdown({ papers: [CLAT], results: [] }, detail, CLAT.key)} onDownload={onDownload} />);
    const questions = screen.getByRole("table", { name: "Questions · English" });

    // Question, high → low: Q2 then Q1.
    await userEvent.click(within(questions).getByRole("button", { name: /Question/ }));
    expect(within(questions).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Q2", "Q1"]);
    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));

    const [, withQuestions] = onDownload.mock.calls[0][0];
    expect(withQuestions.rows.filter((row) => row[1] !== "").map((row) => row[1])).toEqual(["Q2", "Q1"]);
  });

  it("says so beside the button when the file cannot be built", async () => {
    renderJee(async () => {
      throw new Error("chunk failed");
    });

    await userEvent.click(screen.getByRole("button", { name: "Download for teachers" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this list. Please try again.");
  });

  it("sets aria-sort ascending on first click of Subject / chapter (A → Z) and descending on second click (Z → A)", async () => {
    renderJee();
    const nameHeader = within(table()).getByRole("columnheader", { name: /Subject \/ chapter/ });

    await userEvent.click(within(nameHeader).getByRole("button"));
    expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    expect(nameHeader).toHaveTextContent("↑");

    await userEvent.click(within(nameHeader).getByRole("button"));
    expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    expect(nameHeader).toHaveTextContent("↓");
  });

  it("renders a stacked mobile card layout with mobile sorting, expandable chapters and inline questions", async () => {
    renderJee();
    const list = screen.getByRole("list", { name: "Subjects, chapters and questions" });

    // Mobile cards mark 19% red and 20% not red, and show JEE priority.
    const opticsButton = within(list).getByRole("button", { name: /Optics/ });
    const opticsCard = opticsButton.closest("li")!;
    expect(within(opticsCard).getByText("19%")).toHaveClass("text-danger");
    expect(within(opticsCard).getByText("High")).toBeInTheDocument();

    const wavesCard = within(list).getByRole("button", { name: /Waves/ }).closest("li")!;
    expect(within(wavesCard).getByText("20%")).not.toHaveClass("text-danger");

    // Expand Optics in the mobile layout and verify inline questions list (most incorrect first).
    expect(opticsButton).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(opticsButton);
    expect(opticsButton).toHaveAttribute("aria-expanded", "true");
    const mobileQuestions = within(opticsCard).getByRole("list", { name: "Questions · Optics" });
    expect(within(mobileQuestions).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Q8/),
      expect.stringMatching(/^Q7/),
    ]);

    // Mobile sort control reorders subjects & chapters A → Z.
    const mobileSort = screen.getByRole("combobox", { name: "Sort Subjects, chapters and questions by" });
    await userEvent.selectOptions(mobileSort, "name");
    const topSubjects = Array.from(list.children).map((item) => within(item as HTMLElement).getAllByRole("button")[0].textContent);
    expect(topSubjects).toEqual(["▾Chemistry", "▾Physics"]);
  });

  it("renders mobile questions directly under subjects on a chapter-free paper with spaced subject names", () => {
    const detail: NvsMonthResponse = {
      month: "2026-11",
      chapters: [],
      questions: [question(CLAT.key, "QuantitativeAptitude", null, 1, 1)],
    };
    render(<PaperBreakdown breakdown={paperBreakdown({ papers: [CLAT], results: [] }, detail, CLAT.key)} onDownload={async () => {}} />);

    const list = screen.getByRole("list", { name: "Subjects, chapters and questions" });
    expect(within(list).getByRole("button", { name: /Quantitative Aptitude/ })).toHaveAttribute("aria-expanded", "true");
    const questions = within(list).getByRole("list", { name: "Questions · Quantitative Aptitude" });
    expect(within(questions).getByText("Q1")).toBeInTheDocument();
  });

  it("keeps desktop and mobile question sort state synchronized", async () => {
    renderJee();
    await userEvent.click(within(table()).getByRole("button", { name: /Optics/ }));

    const desktopQuestions = screen.getByRole("table", { name: "Questions · Optics" });
    const mobileQuestions = screen.getByRole("list", { name: "Questions · Optics" });

    // Default order: Q8 (2 incorrect), Q7 (1 incorrect). Sort by Question high → low, then low → high.
    await userEvent.click(within(desktopQuestions).getByRole("button", { name: /Question/ }));
    await userEvent.click(within(desktopQuestions).getByRole("button", { name: /Question/ }));

    expect(within(desktopQuestions).getAllByRole("rowheader").map((cell) => cell.textContent)).toEqual(["Q7", "Q8"]);
    expect(within(mobileQuestions).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^Q7/),
      expect.stringMatching(/^Q8/),
    ]);
  });
});
