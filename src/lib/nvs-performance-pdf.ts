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
type Rgb = [number, number, number];
type ChipStyle = { text: Rgb; fill: Rgb; border: Rgb };

/** What the PDF says about where and when it was made, beside the student. */
export interface StudentReportPdfContext {
  schoolName: string;
  now?: Date;
}

/** The PDF's standard fonts can't draw "−" (U+2212); it prints as "-". */
const pdfText = (text: string) => text.replace(/−/g, "-");

/** Characters a file name can't hold, on any system, become "-". */
const fileNameSafe = (text: string) => text.replace(/[/\\:*?"<>|]+/g, "-").trim();

/** The PDF's file name: `<student name>-<paper series>.pdf` ("Asha Bose-Grade 12 · JEE.pdf"). */
const studentReportPdfName = (report: NvsStudentReport) =>
  `${fileNameSafe(report.row.name)}-${fileNameSafe(report.row.seriesLabel)}.pdf`;

const MARGIN = 14;
/** The screen's palette (`globals.css` & `Badge.tsx`): danger/accent red, warning amber/brown, and muted text. */
const RED: Rgb = [173, 47, 47];
const AMBER: Rgb = [140, 90, 29];
const MUTED: Rgb = [104, 88, 81];

/** Chip styles matching `Badge.tsx` (`bg-danger-bg`, `bg-warning-bg`, `bg-gray-100`) over white paper. */
const DANGER_CHIP: ChipStyle = { text: RED, fill: [248, 238, 238], border: [235, 203, 203] };
const WARNING_CHIP: ChipStyle = { text: AMBER, fill: [246, 242, 237], border: [226, 214, 199] };
const DEFAULT_CHIP: ChipStyle = { text: [55, 65, 81], fill: [243, 244, 246], border: [209, 213, 219] };

const TABLE_CELL_PADDING = 1.5;
const TABLE_STYLES = { fontSize: 8, cellPadding: TABLE_CELL_PADDING };
const HEAD_STYLES = { fillColor: [240, 240, 240] as Rgb, textColor: 20, fontStyle: "bold" as const };
/** Every table keeps a row on one page and repeats its header row on continuation pages. */
const KEEP_ROWS_TOGETHER = { rowPageBreak: "avoid" as const, showHead: "everyPage" as const };

const CHIP_FONT_SIZE = 5.5;
const CHIP_HEIGHT = 3.2;
const CHIP_GAP = 1.0;
const CHIP_PAD_X = 1.0;

/** The day the PDF is made, in IST ("1 December 2026"). */
const generatedOn = (now: Date) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(now);

/** Where the last table ended. */
const tableEnd = (doc: JsPdf) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

function noteChipStyle(note: string): ChipStyle {
  if (note === "Struggled" || note === "Struggling") return DANGER_CHIP;
  if (note === "Under 90 min") return WARNING_CHIP;
  return DEFAULT_CHIP;
}

function drawChip(doc: JsPdf, label: string, x: number, y: number, height: number, fontSize: number, maxWidth?: number): void {
  const style = noteChipStyle(label);
  doc.setFont("helvetica", "bold").setFontSize(fontSize);
  const naturalWidth = doc.getTextWidth(label) + CHIP_PAD_X * 2;
  const width = maxWidth == null ? naturalWidth : Math.min(maxWidth, naturalWidth);
  const radius = Math.min(height / 2, width / 2);
  doc.setFillColor(...style.fill).setDrawColor(...style.border).setLineWidth(0.2);
  doc.roundedRect(x, y, width, height, radius, radius, "FD");
  doc.setTextColor(...style.text);
  const textOptions = { align: "center" as const, baseline: "middle" as const };
  if (naturalWidth > width) {
    doc.text(label, x + width / 2, y + height / 2, { ...textOptions, maxWidth: Math.max(2, width - 1) });
  } else {
    doc.text(label, x + width / 2, y + height / 2, textOptions);
  }
}

/** Deterministic x-axis sizing for an 87 mm mini-chart so labels stay clear from 1 to 16+ sittings. */
function chartAxisLayout(count: number): { compact: boolean; fontSize: number; stride: number } {
  if (count <= 5) return { compact: false, fontSize: 7, stride: 1 };
  if (count === 6) return { compact: false, fontSize: 6, stride: 1 };
  if (count <= 10) return { compact: true, fontSize: 6, stride: 1 };
  if (count <= 12) return { compact: true, fontSize: 5, stride: 1 };
  return { compact: true, fontSize: 5, stride: Math.ceil(count / 10) };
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
    drawChip(doc, "Struggling", MARGIN + doc.getTextWidth(name) + 4, MARGIN - 0.2, 4.6, 8);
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

function drawSeries(doc: JsPdf, points: (number | null)[], px: (index: number) => number, py: (value: number) => number): void {
  points.forEach((value, index) => {
    const next = points[index + 1];
    if (value != null && next != null) doc.line(px(index), py(value), px(index + 1), py(next));
  });
}

/** One chart: the student's line (a dot per sitting attempted, broken at one not attempted) and the class average, dashed. */
function chart(doc: JsPdf, figure: NvsReportFigureSpec, sittings: NvsStudentReportSitting[], x: number, y: number, width: number, height: number): void {
  const axis = chartAxisLayout(sittings.length);
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(20);
  doc.text(figure.name, x, y + 3);
  if (axis.compact) {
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
  doc.setDrawColor(...MUTED).setLineWidth(0.4).setLineDashPattern([1.5, 1.2], 0);
  drawSeries(doc, classLine, px, py);
  doc.setLineDashPattern([], 0).setDrawColor(...RED).setFillColor(...RED).setLineWidth(0.5);
  drawSeries(doc, student, px, py);
  student.forEach((value, index) => {
    if (value != null && sittings[index].attempted) doc.circle(px(index), py(value), 0.8, "F");
  });

  doc.setFontSize(axis.fontSize);
  for (let index = 0; index < sittings.length; index += axis.stride) {
    const sitting = sittings[index];
    const studentLabel = pdfText(sitting.attempted ? figure.text(figure.value(sitting.student)) : "—");
    const classValue = pdfText(figure.text(figure.value(sitting.class)));
    const classLabel = axis.compact ? classValue : `Class ${classValue}`;
    const cx = px(index);
    doc.setFont("helvetica", "bold").setTextColor(20);
    doc.text(shortMonthName(sitting.month), cx, top + plotHeight + 3.5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.text(studentLabel, cx, top + plotHeight + 6.5, { align: "center" });
    doc.setTextColor(...MUTED);
    doc.text(classLabel, cx, top + plotHeight + 9.5, { align: "center" });
  }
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

const stackedChipHeight = (count: number) => count * CHIP_HEIGHT + (count - 1) * CHIP_GAP;

function styleSittingCell(styles: Cell["styles"], line: string, sitting: NvsStudentReportSitting, noteCount: number): void {
  if (line === "Score" && sitting.belowClassAverage) {
    styles.textColor = RED;
    styles.fontStyle = "bold";
    return;
  }
  if (line === "Time spent" && sitting.under90) {
    styles.textColor = AMBER;
    styles.fontStyle = "bold";
    return;
  }
  if (line === "Notes" && noteCount > 0) {
    styles.minCellHeight = Math.max(styles.minCellHeight || 0, stackedChipHeight(noteCount) + TABLE_CELL_PADDING * 2);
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
    ["Notes", () => ""],
  ];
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
    columnStyles: { 0: { fontStyle: "bold" } },
    didParseCell: (data) => {
      if (data.section !== "body" || data.column.index === 0) return;
      const sittingIndex = data.column.index - 1;
      styleSittingCell(data.cell.styles, lines[data.row.index][0], sittings[sittingIndex], notesBySitting[sittingIndex].length);
    },
    didDrawCell: (data) => {
      if (data.section !== "body" || data.column.index === 0 || lines[data.row.index][0] !== "Notes") return;
      const notes = notesBySitting[data.column.index - 1];
      if (notes.length === 0) return;
      const originY = data.cell.y + Math.max(TABLE_CELL_PADDING, (data.cell.height - stackedChipHeight(notes.length)) / 2);
      const maxWidth = Math.max(6, data.cell.width - TABLE_CELL_PADDING * 2);
      notes.forEach((note, index) => {
        drawChip(doc, pdfText(note), data.cell.x + TABLE_CELL_PADDING, originY + index * (CHIP_HEIGHT + CHIP_GAP), CHIP_HEIGHT, CHIP_FONT_SIZE, maxWidth);
      });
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

/** Builds the Student report's PDF and saves it; rejects when it cannot be made (the caller says so beside its button). */
export async function downloadStudentReportPdf(report: NvsStudentReport, context: StudentReportPdfContext): Promise<void> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `${report.row.name} · ${report.row.seriesLabel}` });
  let y = header(doc, autoTable, report, context);
  y = tiles(doc, autoTable, report, y);
  y = charts(doc, report, y);
  y = sittingsTable(doc, autoTable, report, y);
  subjectsTable(doc, autoTable, report, y);
  saveBlob(new Blob([doc.output("arraybuffer")], { type: "application/pdf" }), studentReportPdfName(report));
}
