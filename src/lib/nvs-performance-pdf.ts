// The Student report's "Download PDF" (#553, PF-I7): a real PDF file built in
// the browser from the report the tab already holds, in one click (not the
// print dialog). jsPDF and its table plugin (both MIT) load here, by dynamic
// import, on the first click: their own lazy chunk, never in the tab's first
// load. There is no PDF route, so the read gate is the only gate. Every
// figure and tag is the rules module's (`studentReport`) formatted with its
// text helpers, as on screen. Client-safe.

import type { jsPDF as JsPdf } from "jspdf";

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
function studentReportPdfName(report: NvsStudentReport): string {
  return `${fileNameSafe(report.row.name)}-${fileNameSafe(report.row.seriesLabel)}.pdf`;
}

const MARGIN = 14;
const RED: [number, number, number] = [185, 28, 28];
const AMBER: [number, number, number] = [180, 83, 9];
const MUTED: [number, number, number] = [120, 120, 120];
/** The screen's chart colours (`globals.css`): the student's line in `--color-accent`, the class average in `--color-text-muted`, dashed. */
const STUDENT_LINE: [number, number, number] = [173, 47, 47];
const CLASS_LINE: [number, number, number] = [104, 88, 81];
const TABLE_STYLES = { fontSize: 8, cellPadding: 1.5 };
/** Every table keeps a row on one page: a row never splits across a page break. */
const KEEP_ROWS_TOGETHER = { rowPageBreak: "avoid" as const };

/** The day the PDF is made, in IST ("1 December 2026"). */
const generatedOn = (now: Date) =>
  new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(now);

/** What the PDF says about where and when it was made, beside the student. */
export interface StudentReportPdfContext {
  schoolName: string;
  now?: Date;
}
const HEAD_STYLES = { fillColor: [240, 240, 240] as [number, number, number], textColor: 20, fontStyle: "bold" as const };

/** Where the last table ended. */
const tableEnd = (doc: JsPdf) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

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
  doc.text(pdfText(row.name), MARGIN, MARGIN + 4);
  if (row.struggling) {
    const x = MARGIN + doc.getTextWidth(pdfText(row.name)) + 4;
    doc.setFontSize(9).setTextColor(...RED);
    doc.text("Struggling", x, MARGIN + 4);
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
  doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(20);
  doc.text(figure.name, x, y + 3);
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

  doc.setFontSize(7);
  sittings.forEach((sitting, index) => {
    const centre = px(index);
    doc.setFont("helvetica", "bold").setTextColor(20);
    doc.text(shortMonthName(sitting.month), centre, top + plotHeight + 3.5, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.text(pdfText(sitting.attempted ? figure.text(figure.value(sitting.student)) : "—"), centre, top + plotHeight + 6.5, { align: "center" });
    doc.setTextColor(...MUTED);
    doc.text(pdfText(`Class ${figure.text(figure.value(sitting.class))}`), centre, top + plotHeight + 9.5, { align: "center" });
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

function sittingsTable(doc: JsPdf, autoTable: AutoTable, report: NvsStudentReport, y: number): number {
  const { sittings } = report;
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
      const sitting = sittings[data.column.index - 1];
      const line = lines[data.row.index][0];
      if (line === "Score" && sitting.belowClassAverage) data.cell.styles.textColor = RED;
      if (line === "Time spent" && sitting.under90) data.cell.styles.textColor = AMBER;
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
      if (report.subjects[data.row.index].cells[data.column.index - 1]?.belowClassAverage) data.cell.styles.textColor = RED;
    },
  });
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...MUTED);
  const end = tableEnd(doc) + 4;
  doc.text("Red: below the class average. \"—\": not attempted. Blank: the subject wasn't on that sitting's paper.", MARGIN, end);
  return end;
}

/** The Student report as PDF bytes: header (with the School and the day made), tiles with class figures, charts, sitting by sitting and subjects. */
async function studentReportPdf(report: NvsStudentReport, context: StudentReportPdfContext): Promise<ArrayBuffer> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  doc.setProperties({ title: `${report.row.name} · ${report.row.seriesLabel}` });
  let y = header(doc, autoTable, report, context);
  y = tiles(doc, autoTable, report, y);
  y = charts(doc, report, y);
  y = sittingsTable(doc, autoTable, report, y);
  subjectsTable(doc, autoTable, report, y);
  return doc.output("arraybuffer");
}

/** Builds the Student report's PDF and saves it; rejects when it cannot be made (the caller says so beside its button). */
export async function downloadStudentReportPdf(report: NvsStudentReport, context: StudentReportPdfContext): Promise<void> {
  const file = await studentReportPdf(report, context);
  saveBlob(new Blob([file], { type: "application/pdf" }), studentReportPdfName(report));
}
