import { jsPDF } from "jspdf";
import { autoTable, type UserOptions } from "jspdf-autotable";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildStudentReportPdf,
  downloadStudentReportPdf,
  layoutNoteChips,
  noteChipStyle,
  PDF_COLORS,
  planChartXAxis,
  studentReportPdfName,
  type ChartXAxisEntry,
  type Rgb,
  type TextWidthFn,
} from "./nvs-performance-pdf";
import {
  NVS_REPORT_FIGURES,
  shortMonthName,
  type NvsStudentReport,
  type NvsStudentReportSitting,
  type NvsStudentReportSubjectRow,
} from "./nvs-performance-rules";

const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("@/lib/file-download", () => ({ saveBlob }));

const MONTHS = [
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
  "2026-12",
  "2027-01",
  "2027-02",
  "2027-03",
  "2027-04",
];

function makeSitting(month: string, overrides: Partial<NvsStudentReportSitting> = {}): NvsStudentReportSitting {
  return {
    month,
    paperKey: `paper-${month}`,
    attempted: true,
    submitted: true,
    marks: 120,
    maxMarks: 300,
    student: { score: 0.4, accuracy: 0.6, attemptRate: 0.75, timeSpent: 6000 },
    class: { score: 0.35, accuracy: 0.55, attemptRate: 0.7, timeSpent: 6600 },
    change: 5,
    belowClassAverage: false,
    struggled: false,
    under90: false,
    ...overrides,
  };
}

function makeReport(overrides: {
  name?: string;
  seriesLabel?: string;
  struggling?: boolean;
  sittings?: NvsStudentReportSitting[];
  subjects?: NvsStudentReportSubjectRow[];
} = {}): NvsStudentReport {
  const sittings = overrides.sittings ?? [
    makeSitting("2026-11", {
      marks: -3,
      student: { score: -0.01, accuracy: 0.1, attemptRate: 0.2, timeSpent: 2700 },
      class: { score: 0.25, accuracy: 0.45, attemptRate: 0.65, timeSpent: 7200 },
      change: -41,
      belowClassAverage: true,
      struggled: true,
      under90: true,
      submitted: false,
    }),
    makeSitting("2026-10", {
      marks: 120,
      student: { score: 0.4, accuracy: 0.65, attemptRate: 0.8, timeSpent: 7500 },
      class: { score: 0.3, accuracy: 0.5, attemptRate: 0.7, timeSpent: 7200 },
      change: null,
      belowClassAverage: false,
      struggled: false,
      under90: false,
      submitted: true,
    }),
    makeSitting("2026-09", {
      attempted: false,
      submitted: false,
      marks: null,
      maxMarks: null,
      student: { score: null, accuracy: null, attemptRate: null, timeSpent: null },
      class: { score: 0.28, accuracy: 0.48, attemptRate: 0.68, timeSpent: 6900 },
      change: null,
      belowClassAverage: false,
      struggled: false,
      under90: false,
    }),
  ];

  const subjects = overrides.subjects ?? [
    {
      subject: "MentalAbility",
      cells: sittings.map((sitting, index) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("not_attempted" as const),
        score: sitting.attempted ? (index === 0 ? 0.15 : 0.5) : null,
        classAverage: 0.35,
        belowClassAverage: sitting.attempted && index === 0,
        change: sitting.attempted && index === 0 ? -35 : null,
      })),
    },
    {
      subject: "SocialScience",
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("blank" as const),
        score: sitting.attempted ? 0.45 : null,
        classAverage: 0.4,
        belowClassAverage: false,
        change: null,
      })),
    },
  ];

  return {
    row: {
      key: "u1|g12-jee",
      userId: "u1",
      name: overrides.name ?? "Asha Bose",
      studentId: "NVS1001",
      grade: 12,
      examPreparingFor: "Engineering",
      seriesKey: "g12-jee",
      seriesLabel: overrides.seriesLabel ?? "Grade 12 · JEE",
      seriesGrade: 12,
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("not_attempted" as const),
        score: sitting.student.score,
        belowClassAverage: sitting.belowClassAverage,
        struggled: sitting.struggled,
      })),
      direction: "declining",
      struggling: overrides.struggling ?? true,
      struggledMonths: ["2026-11"],
    },
    otherSeries: [],
    tiles: {
      attempted: sittings.filter((sitting) => sitting.attempted).length,
      held: sittings.length,
      classAttemptedShare: 0.85,
      student: { score: 0.2, accuracy: 0.4, attemptRate: 0.5, timeSpent: 5100 },
      class: { score: 0.28, accuracy: 0.48, attemptRate: 0.68, timeSpent: 7100 },
    },
    sittings,
    subjects,
  };
}

function realDocMeasure(): TextWidthFn {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  return (text, fontSize, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(fontSize);
    return doc.getTextWidth(text);
  };
}

describe("PDF screen palette & chip styles", () => {
  it("uses exact screen RGB values from globals.css and Badge.tsx", () => {
    // --color-danger / --color-accent: #ad2f2f
    expect(PDF_COLORS.red).toEqual([173, 47, 47]);
    // --color-warning-text / --color-warning-border: #8c5a1d
    expect(PDF_COLORS.amber).toEqual([140, 90, 29]);
    // --color-text-muted: #685851
    expect(PDF_COLORS.muted).toEqual([104, 88, 81]);
  });

  it("maps each Notes tag to its matching screen chip palette", () => {
    expect(noteChipStyle("Struggled")).toEqual({
      text: [173, 47, 47],
      fill: [248, 238, 238],
      border: [235, 203, 203],
    });
    expect(noteChipStyle("Struggling")).toEqual(noteChipStyle("Struggled"));
    expect(noteChipStyle("Under 90 min")).toEqual({
      text: [140, 90, 29],
      fill: [246, 242, 237],
      border: [226, 214, 199],
    });
    expect(noteChipStyle("Not submitted")).toEqual({
      text: [55, 65, 81],
      fill: [243, 244, 246],
      border: [209, 213, 219],
    });
    expect(noteChipStyle("Not attempted")).toEqual(noteChipStyle("Not submitted"));
  });
});

describe("studentReportPdfName", () => {
  it("formats `<student name>-<paper series>.pdf` and sanitizes unsafe characters", () => {
    expect(studentReportPdfName(makeReport())).toBe("Asha Bose-Grade 12 · JEE.pdf");
    expect(studentReportPdfName(makeReport({ name: "Asha / Bose: 1", seriesLabel: "Grade 12? *JEE*" }))).toBe(
      "Asha - Bose- 1-Grade 12- -JEE-.pdf",
    );
  });
});

describe("layoutNoteChips", () => {
  const measure = realDocMeasure();

  it("places multiple chips without overflowing or overlapping across narrow and wide columns", () => {
    const tags = ["Struggled", "Under 90 min", "Not submitted"];
    for (const width of [50, 24, 17, 11]) {
      const layout = layoutNoteChips(tags, width, measure);
      expect(layout.chips).toHaveLength(3);
      expect(layout.totalHeight).toBeGreaterThan(0);

      for (const chip of layout.chips) {
        expect(chip.x).toBeGreaterThanOrEqual(0);
        expect(chip.x + chip.width).toBeLessThanOrEqual(width + 0.001);
        expect(chip.y + chip.height).toBeLessThanOrEqual(layout.totalHeight + 0.001);
      }

      // Pairwise non-overlap check
      for (let i = 0; i < layout.chips.length; i += 1) {
        for (let j = i + 1; j < layout.chips.length; j += 1) {
          const a = layout.chips[i];
          const b = layout.chips[j];
          const separatedX = a.x + a.width <= b.x || b.x + b.width <= a.x;
          const separatedY = a.y + a.height <= b.y || b.y + b.height <= a.y;
          expect(separatedX || separatedY).toBe(true);
        }
      }
    }
  });

  it("returns empty layout for a sitting with no notes", () => {
    expect(layoutNoteChips([], 20, measure)).toEqual({ chips: [], fontSize: 6.5, totalHeight: 0 });
  });
});

describe("planChartXAxis", () => {
  const measure = realDocMeasure();
  const chartX = 14;
  // Exact A4 mini-chart width: (210 - 14 * 2 - 8) / 2 = 87 mm
  const chartWidth = 87;

  const entriesFor = (count: number, figureIndex: number): ChartXAxisEntry[] => {
    const figure = NVS_REPORT_FIGURES[figureIndex];
    return MONTHS.slice(0, count).map((month, index) => {
      const studentVal = figure.name === "Time spent" ? 9900 : index % 2 === 0 ? 1 : -0.15;
      const classVal = figure.name === "Time spent" ? 9900 : 1;
      return {
        monthLabel: shortMonthName(month),
        studentLabel: figure.text(studentVal).replace(/−/g, "-"),
        classValueLabel: figure.text(classVal).replace(/−/g, "-"),
      };
    });
  };

  it.each([1, 3, 6, 8, 12, 16])("never overlaps adjacent labels or overflows chart bounds for %i sittings", (count) => {
    for (let figIndex = 0; figIndex < NVS_REPORT_FIGURES.length; figIndex += 1) {
      const plan = planChartXAxis(entriesFor(count, figIndex), chartX, chartWidth, measure);
      expect(plan.items.length).toBeGreaterThan(0);

      // First and last labels stay within [chartX, chartX + chartWidth]
      const first = plan.items[0];
      const last = plan.items[plan.items.length - 1];
      expect(first.center - first.maxWidth / 2).toBeGreaterThanOrEqual(chartX - 0.001);
      expect(last.center + last.maxWidth / 2).toBeLessThanOrEqual(chartX + chartWidth + 0.001);

      // Every adjacent pair has at least 1.0 mm gap
      for (let i = 1; i < plan.items.length; i += 1) {
        const prev = plan.items[i - 1];
        const curr = plan.items[i];
        const gap = curr.center - curr.maxWidth / 2 - (prev.center + prev.maxWidth / 2);
        expect(gap).toBeGreaterThanOrEqual(0.999);
      }
    }
  });

  it("keeps full `Class <val>` labels for 1 and 3 sittings", () => {
    for (const count of [1, 3]) {
      const plan = planChartXAxis(entriesFor(count, 0), chartX, chartWidth, measure);
      expect(plan.mode).toBe("full");
      expect(plan.items).toHaveLength(count);
      expect(plan.items[0].classLabel).toMatch(/^Class /);
    }
  });

  it("uses compact non-overlapping labels showing all 8 and 12 sittings without `Class ` collision", () => {
    for (const count of [8, 12]) {
      for (let figIndex = 0; figIndex < NVS_REPORT_FIGURES.length; figIndex += 1) {
        const plan = planChartXAxis(entriesFor(count, figIndex), chartX, chartWidth, measure);
        expect(plan.mode).toBe("compact");
        expect(plan.stride).toBe(1);
        expect(plan.items).toHaveLength(count);
        expect(plan.items.every((item) => !item.classLabel.startsWith("Class "))).toBe(true);
      }
    }
  });

  it("thins labels cleanly when 16 sittings with long duration labels exceed compact width", () => {
    const plan = planChartXAxis(entriesFor(16, 3), chartX, chartWidth, measure);
    expect(plan.mode).toBe("compact");
    expect(plan.stride).toBeGreaterThanOrEqual(2);
    expect(plan.items.length).toBeLessThan(16);
  });
});

function spyPdfDoc(doc: jsPDF) {
  let currentFill: Rgb | null = null;
  let currentDraw: Rgb | null = null;
  let currentText: Rgb | null = null;
  const pills: { x: number; y: number; w: number; h: number; fill: Rgb | null; draw: Rgb | null }[] = [];
  const texts: { text: string; x: number; y: number; color: Rgb | null }[] = [];

  const toRgb = (args: unknown[]): Rgb | null =>
    typeof args[0] === "number" && typeof args[1] === "number" && typeof args[2] === "number" ? [args[0], args[1], args[2]] : null;

  const origSetFill = doc.setFillColor.bind(doc);
  vi.spyOn(doc, "setFillColor").mockImplementation((...args: unknown[]) => {
    currentFill = toRgb(args) ?? currentFill;
    return origSetFill(...(args as Parameters<typeof doc.setFillColor>));
  });

  const origSetDraw = doc.setDrawColor.bind(doc);
  vi.spyOn(doc, "setDrawColor").mockImplementation((...args: unknown[]) => {
    currentDraw = toRgb(args) ?? currentDraw;
    return origSetDraw(...(args as Parameters<typeof doc.setDrawColor>));
  });

  const origSetText = doc.setTextColor.bind(doc);
  vi.spyOn(doc, "setTextColor").mockImplementation((...args: unknown[]) => {
    currentText = toRgb(args) ?? currentText;
    return origSetText(...(args as Parameters<typeof doc.setTextColor>));
  });

  const origRoundedRect = doc.roundedRect.bind(doc);
  vi.spyOn(doc, "roundedRect").mockImplementation((x, y, w, h, rx, ry, style) => {
    pills.push({ x, y, w, h, fill: currentFill, draw: currentDraw });
    return origRoundedRect(x, y, w, h, rx, ry, style);
  });

  const origText = doc.text.bind(doc);
  vi.spyOn(doc, "text").mockImplementation((text, x, y, options, transform) => {
    texts.push({ text: Array.isArray(text) ? text.join("\n") : String(text), x, y, color: currentText });
    return origText(text, x, y, options, transform);
  });

  return { pills, texts };
}

function spyAutoTable() {
  const tableCalls: UserOptions[] = [];
  const parsedCells: { tableIndex: number; rowIndex: number; colIndex: number; textColor: unknown; fontStyle: unknown; clearedText: string[] }[] = [];
  const noteCellBounds: { colIndex: number; x: number; y: number; width: number; height: number }[] = [];

  const wrappedAutoTable = ((targetDoc: jsPDF, options: UserOptions) => {
    const tableIndex = tableCalls.length;
    tableCalls.push(options);
    const origDidParse = options.didParseCell;
    const origDidDraw = options.didDrawCell;
    return autoTable(targetDoc, {
      ...options,
      didParseCell: (data) => {
        origDidParse?.(data);
        if (data.section === "body") {
          parsedCells.push({
            tableIndex,
            rowIndex: data.row.index,
            colIndex: data.column.index,
            textColor: data.cell.styles.textColor,
            fontStyle: data.cell.styles.fontStyle,
            clearedText: [...data.cell.text],
          });
        }
      },
      didDrawCell: (data) => {
        if (tableIndex === 2 && data.section === "body" && data.row.index === 7 && data.column.index > 0) {
          noteCellBounds.push({ colIndex: data.column.index, x: data.cell.x, y: data.cell.y, width: data.cell.width, height: data.cell.height });
        }
        origDidDraw?.(data);
      },
    });
  }) as typeof autoTable;

  return { wrappedAutoTable, tableCalls, parsedCells, noteCellBounds };
}

describe("buildStudentReportPdf", () => {
  it("applies exact screen red/amber colors to table cells and renders colored Notes chips", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const { pills, texts } = spyPdfDoc(doc);
    const { wrappedAutoTable, tableCalls, parsedCells, noteCellBounds } = spyAutoTable();

    // 2026-11-30T19:00:00Z is 1 December 2026 00:30 IST
    buildStudentReportPdf(doc, wrappedAutoTable, makeReport(), {
      schoolName: "JNV Bhopal",
      now: new Date("2026-11-30T19:00:00.000Z"),
    });

    // Header includes school name & IST-formatted date
    expect(texts.some((entry) => entry.text === "JNV Bhopal")).toBe(true);
    expect(texts.some((entry) => entry.text === "NVS Performance · Student report · Generated 1 December 2026")).toBe(true);

    // Every table uses rowPageBreak: "avoid" and repeating headers
    expect(tableCalls).toHaveLength(4);
    for (const call of tableCalls) {
      expect(call.rowPageBreak).toBe("avoid");
      expect(call.showHead).toBe("everyPage");
    }

    // Sitting by sitting (table index 2): Score below avg -> exact screen RED; Time spent under 90 -> exact screen AMBER
    const findCell = (tableIndex: number, rowIndex: number, colIndex: number) =>
      parsedCells.find((cell) => cell.tableIndex === tableIndex && cell.rowIndex === rowIndex && cell.colIndex === colIndex);
    expect(findCell(2, 1, 1)?.textColor).toEqual([173, 47, 47]);
    expect(findCell(2, 1, 1)?.fontStyle).toBe("bold");
    expect(findCell(2, 1, 2)?.textColor).not.toEqual([173, 47, 47]);
    expect(findCell(2, 6, 1)?.textColor).toEqual([140, 90, 29]);
    expect(findCell(2, 6, 1)?.fontStyle).toBe("bold");
    expect(findCell(2, 6, 2)?.textColor).not.toEqual([140, 90, 29]);

    // Notes row clears default plain text so chips replace it cleanly
    const notesRowCells = parsedCells.filter((cell) => cell.tableIndex === 2 && cell.rowIndex === 7 && cell.colIndex > 0);
    expect(notesRowCells).toHaveLength(3);
    expect(notesRowCells.every((cell) => cell.clearedText.length === 0)).toBe(true);

    // Header "Struggling" + sitting 1 ("Struggled", "Under 90 min", "Not submitted") + sitting 3 ("Not attempted") = 5 pills
    expect(pills).toHaveLength(5);
    expect(pills.filter((pill) => JSON.stringify(pill.fill) === JSON.stringify([248, 238, 238]))).toHaveLength(2);
    expect(pills.filter((pill) => JSON.stringify(pill.fill) === JSON.stringify([246, 242, 237]))).toHaveLength(1);
    expect(pills.filter((pill) => JSON.stringify(pill.fill) === JSON.stringify([243, 244, 246]))).toHaveLength(2);

    // Chip text uses exact screen colors
    expect(texts.find((entry) => entry.text === "Struggled")?.color).toEqual([173, 47, 47]);
    expect(texts.find((entry) => entry.text === "Under 90 min")?.color).toEqual([140, 90, 29]);
    expect(texts.find((entry) => entry.text === "Not submitted")?.color).toEqual([55, 65, 81]);

    // All 3 chips in sitting 1 fit inside their Notes cell bounds without clipping
    const sitting1Cell = noteCellBounds.find((bound) => bound.colIndex === 1)!;
    for (const pill of pills.slice(1, 4)) {
      expect(pill.x).toBeGreaterThanOrEqual(sitting1Cell.x - 0.001);
      expect(pill.x + pill.w).toBeLessThanOrEqual(sitting1Cell.x + sitting1Cell.width + 0.001);
      expect(pill.y).toBeGreaterThanOrEqual(sitting1Cell.y - 0.001);
      expect(pill.y + pill.h).toBeLessThanOrEqual(sitting1Cell.y + sitting1Cell.height + 0.001);
    }

    // Subjects table (table index 3): camelCase names are spaced and below-average subject cell is screen RED
    const subjectsBody = tableCalls[3].body as string[][];
    expect(subjectsBody.map((row) => row[0])).toEqual(["Mental Ability", "Social Science"]);
    expect(findCell(3, 0, 1)?.textColor).toEqual([173, 47, 47]);
  });

  it("draws non-overlapping chart x-axis labels on page 1 with 8 sittings", () => {
    const sittings = MONTHS.slice(0, 8)
      .reverse()
      .map((month, index) =>
        makeSitting(month, {
          student: { score: 0.1 + index * 0.1, accuracy: 0.5, attemptRate: 0.7, timeSpent: 9300 },
          class: { score: 0.1 + index * 0.08, accuracy: 0.52, attemptRate: 0.68, timeSpent: 9000 },
          struggled: index === 0,
          under90: index === 0,
        }),
      );
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const centeredChartTexts: { text: string; x: number; y: number; width: number }[] = [];
    const compactLegends: string[] = [];

    const origText = doc.text.bind(doc);
    vi.spyOn(doc, "text").mockImplementation((text, x, y, options, transform) => {
      const value = Array.isArray(text) ? text.join("\n") : String(text);
      if (value === "Top: student · Bottom: class") compactLegends.push(value);
      if (options && typeof options === "object" && options.align === "center" && options.baseline !== "middle") {
        centeredChartTexts.push({ text: value, x, y, width: doc.getTextWidth(value) });
      }
      return origText(text, x, y, options, transform);
    });

    buildStudentReportPdf(doc, autoTable, makeReport({ sittings, struggling: false }), {
      schoolName: "JNV Pune",
      now: new Date("2026-12-01T06:00:00.000Z"),
    });

    // All 4 charts use compact mode for 8 sittings
    expect(compactLegends).toHaveLength(4);
    expect(centeredChartTexts.some((entry) => entry.text.startsWith("Class "))).toBe(false);

    // Group drawn chart labels by exact y row and verify zero horizontal overlap on every row
    const byRow = new Map<string, { text: string; x: number; width: number }[]>();
    for (const item of centeredChartTexts) {
      const key = item.y.toFixed(1);
      byRow.set(key, [...(byRow.get(key) ?? []), item]);
    }
    expect(byRow.size).toBeGreaterThanOrEqual(6);
    for (const rowItems of byRow.values()) {
      const sorted = [...rowItems].sort((a, b) => a.x - b.x);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const curr = sorted[i];
        const gap = curr.x - curr.width / 2 - (prev.x + prev.width / 2);
        expect(gap).toBeGreaterThanOrEqual(0.99);
      }
    }
  });

  it("handles an empty subjects list gracefully", () => {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const drawn: string[] = [];
    const origText = doc.text.bind(doc);
    vi.spyOn(doc, "text").mockImplementation((text, x, y, options, transform) => {
      drawn.push(Array.isArray(text) ? text.join("\n") : String(text));
      return origText(text, x, y, options, transform);
    });

    buildStudentReportPdf(doc, autoTable, makeReport({ subjects: [] }), {
      schoolName: "JNV Jaipur",
      now: new Date("2026-12-01T06:00:00.000Z"),
    });

    expect(drawn).toContain("No subject results for this student on this paper.");
  });

  it("repeats table headers across page breaks when subjects span multiple pages", () => {
    const sittings = [makeSitting("2026-11"), makeSitting("2026-10")];
    const subjects: NvsStudentReportSubjectRow[] = Array.from({ length: 28 }, (_, index) => ({
      subject: `SubjectArea${index + 1}`,
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: "score" as const,
        score: 0.45,
        classAverage: 0.5,
        belowClassAverage: true,
        change: -5,
      })),
    }));

    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const subjectHeadPages = new Set<number>();
    let callIndex = 0;

    const wrappedAutoTable = ((targetDoc: jsPDF, options: UserOptions) => {
      const idx = callIndex;
      callIndex += 1;
      expect(options.rowPageBreak).toBe("avoid");
      expect(options.showHead).toBe("everyPage");
      const origDidDraw = options.didDrawCell;
      return autoTable(targetDoc, {
        ...options,
        didDrawCell: (data) => {
          if (idx === 3 && data.section === "head" && data.column.index === 0) {
            subjectHeadPages.add(data.pageNumber);
          }
          origDidDraw?.(data);
        },
      });
    }) as typeof autoTable;

    buildStudentReportPdf(doc, wrappedAutoTable, makeReport({ sittings, subjects }), {
      schoolName: "JNV Lucknow",
      now: new Date("2026-12-01T06:00:00.000Z"),
    });

    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
    expect(subjectHeadPages.size).toBeGreaterThanOrEqual(2);
  });
});

describe("downloadStudentReportPdf", () => {
  beforeEach(() => {
    saveBlob.mockReset();
  });

  it("builds valid PDF bytes and passes a PDF Blob and sanitized filename to saveBlob", async () => {
    const report = makeReport({ name: "Asha Bose", seriesLabel: "Grade 12 · JEE" });

    await downloadStudentReportPdf(report, {
      schoolName: "JNV Bhopal",
      now: new Date("2026-12-01T06:00:00.000Z"),
    });

    expect(saveBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = saveBlob.mock.calls[0] as [Blob, string];
    expect(filename).toBe("Asha Bose-Grade 12 · JEE.pdf");
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("application/pdf");
    const header = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(header).toBe("%PDF-");
  });
});
