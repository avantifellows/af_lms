// The Student report's "Download PDF" (#553, PF-I7): a real PDF file built in
// the browser from the report the tab already holds, in one click (not the
// print dialog). jsPDF and its table plugin (both MIT) load here, by dynamic
// import, on the first click: their own lazy chunk, never in the tab's first
// load. There is no PDF route, so the read gate is the only gate. Every
// figure and tag is the rules module's (`studentReport`) formatted with its
// text helpers, as on screen. Client-safe.

import type { jsPDF as JsPdf } from "jspdf";
import type { Cell } from "jspdf-autotable";

import { saveBlob } from "@/lib/file-download";
import {
  changeText,
  directionText,
  durationText,
  marksText,
  percentText,
  reportNotes,
  shortMonthName,
  studentExamText,
  yearCellText,
  NVS_REPORT_FIGURES,
  type NvsReportFigureSpec,
  type NvsStudentReport,
  type NvsStudentReportSitting,
  subjectLabel,
} from "@/lib/nvs-performance-rules";

type AutoTable = (typeof import("jspdf-autotable"))["autoTable"];

/** The PDF's standard fonts can't draw "−" (U+2212); it prints as "-". */
const pdfText = (text: string) => text.replace(/−/g, "-");

/** Characters a file name can't hold, on any system, become "-". */
const fileNameSafe = (text: string) => text.replace(/[/\\:*?"<>|]+/g, "-").trim();

/** The PDF's file name: `<student name>-<paper series>.pdf` ("Asha Bose-Grade 12 · JEE.pdf"). */
export function studentReportPdfName(report: NvsStudentReport): string {
  return `${fileNameSafe(report.row.name)}-${fileNameSafe(report.row.seriesLabel)}.pdf`;
}

export type Rgb = [number, number, number];

export interface NoteChipStyle {
  text: Rgb;
  fill: Rgb;
  border: Rgb;
}

export interface PlacedChip {
  text: string;
  style: NoteChipStyle;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
}

export interface NoteChipLayout {
  chips: PlacedChip[];
  fontSize: number;
  totalHeight: number;
}

export type TextWidthFn = (text: string, fontSize: number, bold?: boolean) => number;

export interface ChartXAxisEntry {
  monthLabel: string;
  studentLabel: string;
  classValueLabel: string;
}

export interface ChartXAxisItem {
  index: number;
  center: number;
  monthLabel: string;
  studentLabel: string;
  classLabel: string;
  maxWidth: number;
}

export interface ChartXAxisPlan {
  mode: "full" | "compact";
  fontSize: number;
  stride: number;
  items: ChartXAxisItem[];
}

const MARGIN = 14;
/** The screen's palette (`globals.css` & `Badge.tsx`): danger/accent red, warning amber/brown, and muted text. */
const RED: Rgb = [173, 47, 47];
const AMBER: Rgb = [140, 90, 29];
const MUTED: Rgb = [104, 88, 81];
const STUDENT_LINE: Rgb = RED;
const CLASS_LINE: Rgb = MUTED;

/** Chip styles matching `Badge.tsx` (`bg-danger-bg`, `bg-warning-bg`, `bg-gray-100`) composited over white PDF paper. */
const DANGER_CHIP: NoteChipStyle = {
  text: RED,
  fill: [248, 238, 238],
  border: [235, 203, 203],
};
const WARNING_CHIP: NoteChipStyle = {
  text: AMBER,
  fill: [246, 242, 237],
  border: [226, 214, 199],
};
const DEFAULT_CHIP: NoteChipStyle = {
  text: [55, 65, 81],
  fill: [243, 244, 246],
  border: [209, 213, 219],
};

export const PDF_COLORS = {
  red: RED,
  amber: AMBER,
  muted: MUTED,
  chips: {
    danger: DANGER_CHIP,
    warning: WARNING_CHIP,
    default: DEFAULT_CHIP,
  },
} as const;

const TABLE_CELL_PADDING = 1.5;
const TABLE_STYLES = { fontSize: 8, cellPadding: TABLE_CELL_PADDING };
/** Every table keeps a row on one page and repeats its header row on continuation pages. */
const KEEP_ROWS_TOGETHER = { rowPageBreak: "avoid" as const, showHead: "everyPage" as const };
const SITTINGS_LABEL_COL_WIDTH = 22;

const CHIP_FONT_SIZES = [6.5, 6, 5.5, 5, 4.5, 4];
const CHIP_GAP_X = 1.0;
const CHIP_GAP_Y = 1.0;

const CHART_FULL_FONT_SIZES = [7, 6.5, 6];
const CHART_COMPACT_FONT_SIZES = [7, 6.5, 6, 5.5, 5];
const CHART_THINNED_FONT_SIZES = [6, 5.5, 5];
const CHART_LABEL_MIN_GAP = 1.0;

/** The day the PDF is made, in IST ("1 December 2026"). */
const generatedOn = (now: Date) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(now);

/** What the PDF says about where and when it was made, beside the student. */
export interface StudentReportPdfContext {
  schoolName: string;
  now?: Date;
}
const HEAD_STYLES = { fillColor: [240, 240, 240] as Rgb, textColor: 20, fontStyle: "bold" as const };

/** Where the last table ended. */
const tableEnd = (doc: JsPdf) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

/** Measures rendered width (mm) of a string in Helvetica on the given jsPDF doc. */
function measureDocText(doc: JsPdf): TextWidthFn {
  return (text, fontSize, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal").setFontSize(fontSize);
    return doc.getTextWidth(text);
  };
}

/** Screen-matching chip palette for a Notes or header tag. */
export function noteChipStyle(note: string): NoteChipStyle {
  if (note === "Struggled" || note === "Struggling") return DANGER_CHIP;
  if (note === "Under 90 min") return WARNING_CHIP;
  return DEFAULT_CHIP;
}

const chipHeightFor = (fontSize: number) => Math.max(2.6, fontSize * 0.55);
const chipPadXFor = (fontSize: number) => Math.max(0.7, fontSize * 0.2);

/** Lays out one sitting's Notes tags as wrapping rounded pills that never overflow `availableWidth`. */
export function layoutNoteChips(notes: string[], availableWidth: number, measureWidth: TextWidthFn): NoteChipLayout {
  if (notes.length === 0) return { chips: [], fontSize: CHIP_FONT_SIZES[0], totalHeight: 0 };
  const safeWidth = Math.max(availableWidth, 1);
  const fitsAt = (size: number) => notes.every((note) => measureWidth(pdfText(note), size, true) + chipPadXFor(size) * 2 <= safeWidth);
  const fontSize = CHIP_FONT_SIZES.find(fitsAt) ?? CHIP_FONT_SIZES[CHIP_FONT_SIZES.length - 1];
  const height = chipHeightFor(fontSize);
  const padX = chipPadXFor(fontSize);
  const chips: PlacedChip[] = [];
  let cursorX = 0;
  let cursorY = 0;
  for (const note of notes) {
    const label = pdfText(note);
    const width = Math.min(safeWidth, measureWidth(label, fontSize, true) + padX * 2);
    if (cursorX > 0 && cursorX + width > safeWidth) {
      cursorX = 0;
      cursorY += height + CHIP_GAP_Y;
    }
    chips.push({ text: label, style: noteChipStyle(note), x: cursorX, y: cursorY, width, height, fontSize });
    cursorX += width + CHIP_GAP_X;
  }
  return { chips, fontSize, totalHeight: cursorY + height };
}

function drawChip(doc: JsPdf, chip: PlacedChip, originX: number, originY: number): void {
  const x = originX + chip.x;
  const y = originY + chip.y;
  const radius = Math.min(chip.height / 2, chip.width / 2);
  doc.setFillColor(...chip.style.fill).setDrawColor(...chip.style.border).setLineWidth(0.2);
  doc.roundedRect(x, y, chip.width, chip.height, radius, radius, "FD");
  doc.setFont("helvetica", "bold").setFontSize(chip.fontSize).setTextColor(...chip.style.text);
  doc.text(chip.text, x + chip.width / 2, y + chip.height / 2, { align: "center", baseline: "middle" });
}

function shownIndices(count: number, stride: number, centers: number[], widths: number[], minGap: number): number[] {
  if (stride <= 1) return Array.from({ length: count }, (_, index) => index);
  const indices: number[] = [];
  for (let index = 0; index < count; index += stride) indices.push(index);
  const last = count - 1;
  const prev = indices[indices.length - 1];
  if (prev < last && centers[prev] + widths[prev] / 2 + minGap <= centers[last] - widths[last] / 2) {
    indices.push(last);
  }
  return indices;
}

function labelsFit(indices: number[], centers: number[], widths: number[], x: number, width: number, minGap: number): boolean {
  if (indices.length === 0) return true;
  const first = indices[0];
  const last = indices[indices.length - 1];
  if (centers[first] - widths[first] / 2 < x || centers[last] + widths[last] / 2 > x + width) return false;
  for (let i = 1; i < indices.length; i += 1) {
    const a = indices[i - 1];
    const b = indices[i];
    if (centers[a] + widths[a] / 2 + minGap > centers[b] - widths[b] / 2) return false;
  }
  return true;
}

function buildChartXAxisCandidate(
  entries: ChartXAxisEntry[],
  x: number,
  width: number,
  measureWidth: TextWidthFn,
  mode: "full" | "compact",
  fontSize: number,
  stride: number,
): ChartXAxisPlan | null {
  const step = width / entries.length;
  const classLabels = entries.map((entry) => (mode === "full" ? `Class ${entry.classValueLabel}` : entry.classValueLabel));
  const widths = entries.map((entry, index) =>
    Math.max(
      measureWidth(entry.monthLabel, fontSize, true),
      measureWidth(entry.studentLabel, fontSize, false),
      measureWidth(classLabels[index], fontSize, false),
    ),
  );
  // Clamp only when an extreme sitting count puts an edge label's half-width past the chart border.
  const centers = entries.map((_, index) => {
    const raw = x + step * (index + 0.5);
    const half = Math.min(widths[index] / 2, width / 2);
    return Math.min(x + width - half, Math.max(x + half, raw));
  });
  const indices = shownIndices(entries.length, stride, centers, widths, CHART_LABEL_MIN_GAP);
  if (!labelsFit(indices, centers, widths, x, width, CHART_LABEL_MIN_GAP)) return null;
  return {
    mode,
    fontSize,
    stride,
    items: indices.map((index) => ({
      index,
      center: centers[index],
      monthLabel: entries[index].monthLabel,
      studentLabel: entries[index].studentLabel,
      classLabel: classLabels[index],
      maxWidth: widths[index],
    })),
  };
}

/**
 * Plans non-overlapping x-axis labels under one mini chart:
 * 1) Full `"Class <val>"` labels when they fit with >= 1 mm gap (1–6 sittings);
 * 2) Compact bare class values (with a title-row legend) when wider labels would collide (7–12 sittings);
 * 3) Strided labels when even compact labels at 5 pt would collide (13+ sittings).
 */
export function planChartXAxis(entries: ChartXAxisEntry[], x: number, width: number, measureWidth: TextWidthFn): ChartXAxisPlan {
  if (entries.length === 0) return { mode: "full", fontSize: 7, stride: 1, items: [] };
  for (const fontSize of CHART_FULL_FONT_SIZES) {
    const plan = buildChartXAxisCandidate(entries, x, width, measureWidth, "full", fontSize, 1);
    if (plan) return plan;
  }
  for (const fontSize of CHART_COMPACT_FONT_SIZES) {
    const plan = buildChartXAxisCandidate(entries, x, width, measureWidth, "compact", fontSize, 1);
    if (plan) return plan;
  }
  for (let stride = 2; stride <= entries.length; stride += 1) {
    for (const fontSize of CHART_THINNED_FONT_SIZES) {
      const plan = buildChartXAxisCandidate(entries, x, width, measureWidth, "compact", fontSize, stride);
      if (plan) return plan;
    }
  }
  const first = entries[0];
  const fontSize = CHART_THINNED_FONT_SIZES[CHART_THINNED_FONT_SIZES.length - 1];
  return {
    mode: "compact",
    fontSize,
    stride: entries.length,
    items: [
      {
        index: 0,
        center: x + width / (2 * entries.length),
        monthLabel: first.monthLabel,
        studentLabel: first.studentLabel,
        classLabel: first.classValueLabel,
        maxWidth: Math.max(
          measureWidth(first.monthLabel, fontSize, true),
          measureWidth(first.studentLabel, fontSize, false),
          measureWidth(first.classValueLabel, fontSize, false),
        ),
      },
    ],
  };
}

function heading(doc: JsPdf, text: string, y: number): number {
  if (y > doc.internal.pageSize.getHeight() - 30) {
    doc.addPage();
    y = MARGIN;
  }
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(20);
  doc.text(text, MARGIN, y);
  return y + 2;
}

function header(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, context: StudentReportPdfContext): number {
  const { row } = report;
  doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(20);
  const name = pdfText(row.name);
  doc.text(name, MARGIN, MARGIN + 4);
  if (row.struggling) {
    const x = MARGIN + doc.getTextWidth(name) + 4;
    const chipFont = 8;
    const chipWidth = measureDocText(doc)("Struggling", chipFont, true) + 4;
    drawChip(doc, { text: "Struggling", style: noteChipStyle("Struggling"), x: 0, y: 0, width: chipWidth, height: 4.6, fontSize: chipFont }, x, MARGIN - 0.2);
  }
  doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(20);
  doc.text(pdfText(context.schoolName), MARGIN, MARGIN + 9.5);
  doc.setFontSize(8).setTextColor(...MUTED);
  doc.text(`NVS Performance · Student report · Generated ${generatedOn(context.now ?? new Date())}`, MARGIN, MARGIN + 13.5);
  autoTable(doc, {
    ...KEEP_ROWS_TOGETHER,
    startY: MARGIN + 16,
    margin: { left: MARGIN, right: MARGIN },
    theme: "grid",
    styles: TABLE_STYLES,
    headStyles: HEAD_STYLES,
    head: [["Grade", "Exam preparing for", "Student ID", "Paper", "Direction"]],
    body: [[row.grade == null ? "—" : String(row.grade), studentExamText(row), row.studentId ?? "—", row.seriesLabel, directionText(row.direction)].map(pdfText)],
  });
  return tableEnd(doc);
}

function tiles(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, y: number): number {
  const { tiles: figures } = report;
  autoTable(doc, {
    ...KEEP_ROWS_TOGETHER,
    startY: y + 4,
    margin: { left: MARGIN, right: MARGIN },
    theme: "grid",
    styles: { ...TABLE_STYLES, fontSize: 9 },
    headStyles: HEAD_STYLES,
    head: [["Sittings attempted", ...NVS_REPORT_FIGURES.map((figure) => figure.name)]],
    body: [
      [`${figures.attempted} of ${figures.held}`, ...NVS_REPORT_FIGURES.map((figure) => figure.text(figure.value(figures.student)))].map(pdfText),
      [
        `Class: ${percentText(figures.classAttemptedShare)} of sittings`,
        ...NVS_REPORT_FIGURES.map((figure) => `Class: ${figure.text(figure.value(figures.class))}`),
      ].map(pdfText),
    ],
    didParseCell: (data) => {
      if (data.section === "body" && data.row.index === 0) data.cell.styles.fontStyle = "bold";
      if (data.section === "body" && data.row.index === 1) data.cell.styles.textColor = MUTED;
    },
  });
  return tableEnd(doc);
}

/** One chart: the student's line (a dot per sitting attempted, broken at one not attempted) and the class average, dashed. */
function chart(doc: JsPdf, figure: NvsReportFigureSpec, sittings: NvsStudentReportSitting[], x: number, y: number, width: number, height: number) {
  const entries: ChartXAxisEntry[] = sittings.map((sitting) => ({
    monthLabel: shortMonthName(sitting.month),
    studentLabel: pdfText(sitting.attempted ? figure.text(figure.value(sitting.student)) : "—"),
    classValueLabel: pdfText(figure.text(figure.value(sitting.class))),
  }));
  const axisPlan = planChartXAxis(entries, x, width, measureDocText(doc));

  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(20);
  doc.text(figure.name, x, y + 3);
  if (axisPlan.mode === "compact") {
    doc.setFont("helvetica", "normal").setFontSize(6.5).setTextColor(...MUTED);
    doc.text("Top: student · Bottom: class", x + width, y + 3, { align: "right" });
  }

  const plotted = (value: number | null) => (value == null || !Number.isFinite(value) ? null : figure.plotted(value));
  const student = sittings.map((sitting) => plotted(figure.value(sitting.student)));
  const classLine = sittings.map((sitting) => plotted(figure.value(sitting.class)));
  const values = [...student, ...classLine].filter((value): value is number => value != null);
  const low = Math.min(0, ...values);
  const high = Math.max(1, ...values);
  const top = y + 6;
  const plotHeight = height - 16;
  const step = width / Math.max(sittings.length, 1);
  const px = (index: number) => x + step * (index + 0.5);
  const py = (value: number) => top + plotHeight - ((value - low) / (high - low)) * plotHeight;

  doc.setDrawColor(220).setLineWidth(0.2).line(x, top + plotHeight, x + width, top + plotHeight);
  const drawLine = (points: (number | null)[]) => {
    points.forEach((value, index) => {
      const next = points[index + 1];
      if (value != null && next != null) doc.line(px(index), py(value), px(index + 1), py(next));
    });
  };
  doc.setDrawColor(...CLASS_LINE).setLineWidth(0.4).setLineDashPattern([1.5, 1.2], 0);
  drawLine(classLine);
  doc.setLineDashPattern([], 0).setDrawColor(...STUDENT_LINE).setFillColor(...STUDENT_LINE).setLineWidth(0.5);
  drawLine(student);
  student.forEach((value, index) => {
    if (value != null && sittings[index].attempted) doc.circle(px(index), py(value), 0.8, "F");
  });

  doc.setFontSize(axisPlan.fontSize);
  axisPlan.items.forEach((item) => {
    doc.setFont("helvetica", "bold").setTextColor(20);
    doc.text(item.monthLabel, item.center, top + plotHeight + 3.5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.text(item.studentLabel, item.center, top + plotHeight + 6.5, { align: "center" });
    doc.setTextColor(...MUTED);
    doc.text(item.classLabel, item.center, top + plotHeight + 9.5, { align: "center" });
  });
}

function charts(doc: JsPdf, report: NvsStudentReport, y: number): number {
  const height = 42;
  /** A chart and the space below it, before the next row of charts. */
  const row = height + 6;
  if (y + 10 + row * 2 > doc.internal.pageSize.getHeight() - MARGIN) {
    doc.addPage();
    y = MARGIN - 4;
  }
  const oldestFirst = [...report.sittings].reverse();
  const gap = 8;
  const width = (doc.internal.pageSize.getWidth() - MARGIN * 2 - gap) / 2;
  NVS_REPORT_FIGURES.forEach((figure, index) => {
    const x = MARGIN + (index % 2) * (width + gap);
    const top = y + 6 + Math.floor(index / 2) * row;
    chart(doc, figure, oldestFirst, x, top, width, height);
  });
  const end = y + 6 + row * 2;
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
  doc.text("Solid line: the student, a dot per sitting attempted. Dashed line: the class average on the same sitting.", MARGIN, end);
  return end;
}

function sittingsColumnStyles(pageWidth: number, sittingCount: number) {
  const available = pageWidth - MARGIN * 2 - SITTINGS_LABEL_COL_WIDTH;
  const sittingColWidth = sittingCount > 0 ? available / sittingCount : available;
  const columnStyles: Record<number, { fontStyle?: "bold"; cellWidth?: number }> = {
    0: { fontStyle: "bold", cellWidth: SITTINGS_LABEL_COL_WIDTH },
  };
  for (let index = 0; index < sittingCount; index += 1) {
    columnStyles[index + 1] = { cellWidth: sittingColWidth };
  }
  return { columnStyles, sittingColWidth };
}

function applySittingCellStyle(
  cell: Cell,
  line: string,
  sitting: NvsStudentReportSitting,
  notes: string[],
  noteInnerWidth: number,
  measureWidth: TextWidthFn,
): void {
  if (line === "Score" && sitting.belowClassAverage) {
    cell.styles.textColor = RED;
    cell.styles.fontStyle = "bold";
    return;
  }
  if (line === "Time spent" && sitting.under90) {
    cell.styles.textColor = AMBER;
    cell.styles.fontStyle = "bold";
    return;
  }
  if (line === "Notes") {
    cell.text = [];
    if (notes.length > 0) {
      const layout = layoutNoteChips(notes, noteInnerWidth, measureWidth);
      cell.styles.minCellHeight = Math.max(cell.styles.minCellHeight || 0, layout.totalHeight + TABLE_CELL_PADDING * 2);
    }
  }
}

function sittingsTable(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, y: number): number {
  const { sittings } = report;
  const notesBySitting = sittings.map((sitting) => reportNotes(sitting));
  const lines: [string, (sitting: NvsStudentReportSitting) => string][] = [
    ["Marks", (sitting) => marksText(sitting.marks, sitting.maxMarks)],
    ["Score", (sitting) => percentText(sitting.student.score)],
    ["Class avg", (sitting) => percentText(sitting.class.score)],
    ["Change", (sitting) => changeText(sitting.change)],
    ["Accuracy", (sitting) => percentText(sitting.student.accuracy)],
    ["Attempt rate", (sitting) => percentText(sitting.student.attemptRate)],
    ["Time spent", (sitting) => durationText(sitting.student.timeSpent)],
    ["Notes", (sitting) => reportNotes(sitting).join(", ")],
  ];
  const { columnStyles, sittingColWidth } = sittingsColumnStyles(doc.internal.pageSize.getWidth(), sittings.length);
  const measureWidth = measureDocText(doc);
  const notePadX = sittingColWidth < 16 ? 0.8 : TABLE_CELL_PADDING;
  const noteInnerWidth = Math.max(6, sittingColWidth - notePadX * 2);
  const start = heading(doc, "Sitting by sitting", y + 8);
  autoTable(doc, {
    ...KEEP_ROWS_TOGETHER,
    startY: start,
    margin: { left: MARGIN, right: MARGIN },
    theme: "grid",
    styles: TABLE_STYLES,
    headStyles: HEAD_STYLES,
    head: [["Sitting", ...sittings.map((sitting) => shortMonthName(sitting.month))]],
    body: lines.map(([name, cell]) => [name, ...sittings.map(cell)].map(pdfText)),
    columnStyles,
    didParseCell: (data) => {
      if (data.section !== "body" || data.column.index === 0) return;
      const sittingIndex = data.column.index - 1;
      applySittingCellStyle(data.cell, lines[data.row.index][0], sittings[sittingIndex], notesBySitting[sittingIndex], noteInnerWidth, measureWidth);
    },
    didDrawCell: (data) => {
      if (data.section !== "body" || data.column.index === 0 || lines[data.row.index][0] !== "Notes") return;
      const notes = notesBySitting[data.column.index - 1];
      if (notes.length === 0) return;
      const layout = layoutNoteChips(notes, Math.max(6, data.cell.width - notePadX * 2), measureWidth);
      const originX = data.cell.x + notePadX;
      const originY = data.cell.y + Math.max(TABLE_CELL_PADDING, (data.cell.height - layout.totalHeight) / 2);
      layout.chips.forEach((chip) => drawChip(doc, chip, originX, originY));
    },
  });
  return tableEnd(doc);
}

function subjectsTable(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, y: number): number {
  const start = heading(doc, "Subjects, sitting by sitting", y + 8);
  if (report.subjects.length === 0) {
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUTED);
    doc.text("No subject results for this student on this paper.", MARGIN, start + 4);
    return start + 4;
  }
  autoTable(doc, {
    ...KEEP_ROWS_TOGETHER,
    startY: start,
    margin: { left: MARGIN, right: MARGIN },
    theme: "grid",
    styles: TABLE_STYLES,
    headStyles: HEAD_STYLES,
    head: [["Subject", ...report.sittings.map((sitting) => shortMonthName(sitting.month))]],
    body: report.subjects.map((subject) => [
      subjectLabel(subject.subject),
      ...subject.cells.map((cell) => pdfText(cell.state === "score" ? `${yearCellText(cell)}\n${changeText(cell.change)}` : yearCellText(cell))),
    ]),
    columnStyles: { 0: { fontStyle: "bold" } },
    didParseCell: (data) => {
      if (data.section !== "body" || data.column.index === 0) return;
      if (report.subjects[data.row.index].cells[data.column.index - 1]?.belowClassAverage) {
        data.cell.styles.textColor = RED;
        data.cell.styles.fontStyle = "bold";
      }
    },
  });
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
  const end = tableEnd(doc) + 4;
  doc.text("Red: below the class average. \"—\": not attempted. Blank: the subject wasn't on that sitting's paper.", MARGIN, end);
  return end;
}

/** Populates a jsPDF document with the Student report: header (with School and date), tiles, charts, sitting by sitting and subjects. */
export function buildStudentReportPdf(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, context: StudentReportPdfContext): void {
  doc.setProperties({ title: `${report.row.name} · ${report.row.seriesLabel}` });
  let y = header(doc, autoTable, report, context);
  y = tiles(doc, autoTable, report, y);
  y = charts(doc, report, y);
  y = sittingsTable(doc, autoTable, report, y);
  subjectsTable(doc, autoTable, report, y);
}

/** The Student report as PDF bytes: header (with the School and the day made), tiles with class figures, charts, sitting by sitting and subjects. */
async function studentReportPdf(report: NvsStudentReport, context: StudentReportPdfContext): Promise<ArrayBuffer> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  buildStudentReportPdf(doc, autoTable, report, context);
  return doc.output("arraybuffer");
}

/** Builds the Student report's PDF and saves it; rejects when it cannot be made (the caller says so beside its button). */
export async function downloadStudentReportPdf(report: NvsStudentReport, context: StudentReportPdfContext): Promise<void> {
  const file = await studentReportPdf(report, context);
  saveBlob(new Blob([file], { type: "application/pdf" }), studentReportPdfName(report));
}
