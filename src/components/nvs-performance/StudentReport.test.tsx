import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import StudentReport from "./StudentReport";
import { downloadStudentReportPdf } from "@/lib/nvs-performance-pdf";
import { studentReport } from "@/lib/nvs-performance-rules";
import type { NvsPaperResult, NvsPerformancePaper, NvsPerformanceResponse } from "@/types/nvs-performance";

// The Student report (#553, PF-I2–PF-I6): render details only. Results are
// made up; every figure is worked out by hand beside it.

// The real PDF builder, wrapped so a test can hold a download in flight.
vi.mock("@/lib/nvs-performance-pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/nvs-performance-pdf")>();
  return { ...actual, downloadStudentReportPdf: vi.fn(actual.downloadStudentReportPdf) };
});

const paper = (month: string): NvsPerformancePaper => ({
  key: `${month}/G12 JEE`,
  month,
  seriesKey: "G12 JEE",
  seriesLabel: "Grade 12 · JEE",
  grade: 12,
  sessions: [{ quizId: `${month}-JEE`, sessionId: "1", sessionKey: "k", name: "JEE" }],
  opensAt: null,
  closesAt: null,
  status: "results",
});

const SEP = paper("2026-09");
const OCT = paper("2026-10");
const NOV = paper("2026-11");

const result = (userId: string, p: NvsPerformancePaper, marks: number, physics: number, timeSpent = 7200): NvsPaperResult => ({
  userId,
  paperKey: p.key,
  quizId: p.key,
  submitted: true,
  overall: { marks, maxMarks: 100, correct: null, attempted: null, questions: null, timeSpent },
  subjects: [{ subject: "Physics", marks: physics, maxMarks: 50, correct: null, attempted: null, questions: null, timeSpent: null }],
});

// Grade 12 JEE, Sep–Nov; Asha and Bala enrolled throughout.
//   Sep: Asha 0 (Physics 0 → 0%, 50m), Bala 40 (Physics 20 → 40%): class 20%, Physics 20% → Asha red on both.
//   Oct: Asha not attempted; Bala 30.
//   Nov: Asha 39.6 → "40%" vs class (39.6 + 40.4) / 2 = 40% → not red on the shown values.
//        Physics: Asha 20 → 40%, Bala 20 → 40%: not red; change since Sep +40 pts.
const DATA: Pick<NvsPerformanceResponse, "papers" | "results" | "students" | "enrolled"> = {
  papers: [SEP, OCT, NOV],
  students: [
    { userId: "A", name: "Asha", studentId: "S-A", grade: 12, examPreparingFor: "Engineering" },
    { userId: "B", name: "Bala", studentId: "S-B", grade: 12, examPreparingFor: "Medical" },
  ],
  enrolled: ["2026-09", "2026-10", "2026-11"].map((month) => ({ month, grade: 12, userIds: ["A", "B"] })),
  results: [
    result("A", SEP, 0, 0, 3000),
    result("B", SEP, 40, 20),
    result("B", OCT, 30, 15),
    result("A", NOV, 39.6, 20),
    result("B", NOV, 40.4, 20),
  ],
};

const renderReport = (onSwitch = vi.fn(), onBack = vi.fn()) =>
  render(<StudentReport report={studentReport(DATA, "A", "G12 JEE")!} schoolName="JNV Test School" onSwitch={onSwitch} onBack={onBack} />);

describe("StudentReport", () => {
  it("shows the score red below the class average on the shown values, and \"—\" for a sitting not attempted", () => {
    renderReport();
    const table = screen.getByRole("table", { name: "Sitting by sitting" });
    const score = within(table).getByRole("row", { name: /^Score/ });
    const cells = within(score).getAllByRole("cell");
    // Columns newest first: Nov, Oct, Sep.
    expect(cells.map((cell) => cell.textContent)).toEqual(["40%", "—", "0%"]);
    expect(within(cells[0]).getByText("40%")).not.toHaveClass("text-danger");
    expect(within(cells[2]).getByText("0%")).toHaveClass("text-danger");
    const notes = within(table).getByRole("row", { name: /^Notes/ });
    expect(within(notes).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["", "Not attempted", "StruggledUnder 90 min"]);
  });

  it("shows subjects red below the class average, with the change since the previous sitting", () => {
    renderReport();
    const table = screen.getByRole("table", { name: "Subjects sitting by sitting" });
    const physics = within(table).getByRole("row", { name: /^Physics/ });
    const cells = within(physics).getAllByRole("cell");
    // Nov 40% (+40 pts since Sep), Oct not attempted, Sep 0% below the class's 20%.
    expect(cells.map((cell) => cell.textContent)).toEqual(["40%+40 pts", "—", "0%—"]);
    expect(within(cells[0]).getByText("40%")).not.toHaveClass("text-danger");
    expect(within(cells[2]).getByText("0%")).toHaveClass("text-danger");
  });

  it("writes each sitting's figure and the class's under the chart, oldest first", () => {
    renderReport();
    const chart = screen.getByRole("region", { name: "Average score by sitting" });
    expect(within(chart).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      // Sep: 0% vs (0 + 40) / 2 = 20%; Oct: Bala alone 30%; Nov: "40%" vs 40%.
      "Sep0%Class 20%",
      "Oct—Class 30%",
      "Nov40%Class 40%",
    ]);
  });

  it("keeps 12 sittings apart on a phone: each column at least 4.5rem, the drawing and its text scrolling sideways together (#610 review #5)", () => {
    // Twelve monthly sittings (Jan–Dec), Asha and Bala in each.
    const year = Array.from({ length: 12 }, (_, index) => paper(`2026-${String(index + 1).padStart(2, "0")}`));
    const data: typeof DATA = {
      ...DATA,
      papers: year,
      enrolled: year.map((p) => ({ month: p.month, grade: 12, userIds: ["A", "B"] })),
      results: year.flatMap((p) => [result("A", p, 40, 20), result("B", p, 60, 30)]),
    };
    render(<StudentReport report={studentReport(data, "A", "G12 JEE")!} schoolName="JNV Test School" onSwitch={vi.fn()} onBack={vi.fn()} />);

    for (const name of ["Average score", "Accuracy", "Attempt rate", "Time spent"]) {
      const chart = screen.getByRole("region", { name: `${name} by sitting` });
      const strip = within(chart).getByRole("list");
      expect(within(strip).getAllByRole("listitem")).toHaveLength(12);
      expect(strip.style.gridTemplateColumns).toBe("repeat(12, minmax(4.5rem, 1fr))");
      // 12 columns of 4.5rem and 11 gaps of 0.25rem = 56.75rem (908px): wider than a 390px phone, so it scrolls rather than overlapping.
      const content = strip.parentElement!;
      expect(content.style.minWidth).toBe("56.75rem");
      expect(content.parentElement).toHaveClass("overflow-x-auto");
      // The drawing scrolls with its text, so each dot stays over its sitting.
      expect(content.querySelector("[data-chart-drawing]")).not.toBeNull();
    }
  });

  it("scrolls wide sitting and subject tables horizontally inside their desktop wrappers", () => {
    renderReport();

    expect(screen.getByRole("table", { name: "Sitting by sitting" }).parentElement).toHaveClass("hidden", "sm:block", "overflow-x-auto");
    expect(screen.getByRole("table", { name: "Subjects sitting by sitting" }).parentElement).toHaveClass("hidden", "sm:block", "overflow-x-auto");
  });

  it("goes back to All year", async () => {
    const onBack = vi.fn();
    renderReport(vi.fn(), onBack);
    await userEvent.click(screen.getByRole("button", { name: "← Back to All year" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
  describe("Download PDF", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      vi.mocked(downloadStudentReportPdf).mockClear();
    });

    /** Captures the file the browser is handed to save: its name and bytes. */
    function captureSave() {
      const saved: { name?: string; blob?: Blob } = {};
      Object.assign(URL, { createObjectURL: (blob: Blob) => ((saved.blob = blob), "blob:report"), revokeObjectURL: () => {} });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        saved.name = this.download;
      });
      return saved;
    }

    it("saves the report as a PDF named for the student and paper, carrying the sittings and subjects", async () => {
      const saved = captureSave();
      renderReport();

      await userEvent.click(screen.getByRole("button", { name: "Download PDF" }));

      await waitFor(() => expect(saved.name).toBe("Asha-Grade 12 · JEE.pdf"));
      expect(saved.blob?.type).toBe("application/pdf");
      const text = new TextDecoder("latin1").decode(await saved.blob!.arrayBuffer());
      expect(text.startsWith("%PDF")).toBe(true);
      // By hand (fixture): 2 of 3 sittings; Sep Struggled and Under 90 min (separate pills); Oct not attempted; Nov 39.6 / 100; Physics +40 pts.
      for (const words of ["Asha", "2 of 3", "Struggled", "Under 90 min", "Not attempted", "39.6 / 100", "Physics", "+40 pts"]) expect(text).toContain(words);
      // The header names the School and the day the PDF was made (#553 browser check 5).
      expect(text).toContain("JNV Test School");
      expect(text).toMatch(/Generated \d{1,2} [A-Z][a-z]+ \d{4}/);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("is busy while the PDF is made and ignores more clicks until it is done (#610 review #1b)", async () => {
      let finish!: () => void;
      vi.mocked(downloadStudentReportPdf).mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
      renderReport();

      await userEvent.dblClick(screen.getByRole("button", { name: "Download PDF" }));
      const busy = screen.getByRole("button", { name: "Downloading…" });
      expect(busy).toBeDisabled();
      expect(busy).toHaveAttribute("aria-busy", "true");
      await userEvent.click(busy);
      expect(downloadStudentReportPdf).toHaveBeenCalledTimes(1);

      finish();
      const ready = await screen.findByRole("button", { name: "Download PDF" });
      expect(ready).toBeEnabled();
      expect(ready).not.toHaveAttribute("aria-busy");
    });

    it("is ready again after a failed download, saying so", async () => {
      vi.mocked(downloadStudentReportPdf).mockRejectedValueOnce(new Error("pdf failed"));
      renderReport();

      await userEvent.click(screen.getByRole("button", { name: "Download PDF" }));

      expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't download this report. Please try again.");
      expect(screen.getByRole("button", { name: "Download PDF" })).toBeEnabled();
    });
  });
});
