"use client";

// The Student report on the NVS Performance tab (#553, PF-I1–PF-I6): one
// student on one Paper Series, opened from the Student report column of
// Students over the year and built from the year response (no route of its
// own). "← Back to All year" returns to the list as it was left; "Switch to
// <paper> paper" opens the student's other Paper Series. No period strip and
// no Grade filter. Header (name, grade, Exam preparing for, student ID,
// paper, direction, Struggling), five tiles with the class figure, four
// charts against the class average (dashed; a dot per sitting), the sitting
// by sitting table (sittings as columns, newest first) and subjects sitting
// by sitting. Only sittings since the student joined count. Every figure and
// tag comes from the rules module (`studentReport`); this component only
// formats. "Download PDF" (PF-I7) saves the report as a PDF built in the
// browser (`nvs-performance-pdf`; the PDF library loads on the click); while
// it is being made the button is busy ("Downloading…") and a second click is
// ignored.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Line } from "recharts";

import ChartDrawing from "@/components/nvs-performance/ChartDrawing";
import { HowToRead } from "@/components/nvs-performance/SortableTable";
import { Badge, Button, Card } from "@/components/ui";
import { downloadStudentReportPdf } from "@/lib/nvs-performance-pdf";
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
  type NvsStudentReportSubjectRow,
  subjectLabel,
} from "@/lib/nvs-performance-rules";

const RED = "font-semibold text-danger";

// --- Header ----------------------------------------------------------------

function Header({ report }: { report: NvsStudentReport }) {
  const { row } = report;
  const details: [string, string][] = [
    ["Grade", row.grade == null ? "—" : String(row.grade)],
    ["Exam preparing for", studentExamText(row)],
    ["Student ID", row.studentId ?? "—"],
    ["Paper", row.seriesLabel],
    ["Direction", directionText(row.direction)],
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold text-text-primary">{row.name}</h3>
        {row.struggling && <Badge variant="danger">Struggling</Badge>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-5">
        {details.map(([term, value]) => (
          <div key={term}>
            <dt className="text-xs text-text-muted">{term}</dt>
            <dd className="font-medium text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// --- Tiles -----------------------------------------------------------------

function Tile({ name, value, classLine }: { name: string; value: string; classLine: string }) {
  return (
    <section aria-label={name}>
      <Card elevation="sm" className="h-full p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{name}</p>
        <p className="mt-1 font-mono text-2xl font-bold text-text-primary">{value}</p>
        <p className="mt-1 text-xs text-text-muted">{classLine}</p>
      </Card>
    </section>
  );
}

function Tiles({ report }: { report: NvsStudentReport }) {
  const { tiles } = report;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile
        name="Sittings attempted"
        value={`${tiles.attempted} of ${tiles.held}`}
        classLine={`Class: ${percentText(tiles.classAttemptedShare)} of sittings`}
      />
      {NVS_REPORT_FIGURES.map((spec) => (
        <Tile key={spec.name} name={spec.name} value={spec.text(spec.value(tiles.student))} classLine={`Class: ${spec.text(spec.value(tiles.class))}`} />
      ))}
    </div>
  );
}

// --- Charts ----------------------------------------------------------------

const STUDENT_LINE = "var(--color-accent)";
const CLASS_LINE = "var(--color-text-muted)";

const finite = (value: number | null) => (value != null && Number.isFinite(value) ? value : null);

/**
 * Each month's column of text is at least 4.5rem wide, so 8–12 months on a
 * phone never run together: the drawing and its text scroll sideways as one,
 * each dot still over its month. The width counts the gap-1 (0.25rem) between columns.
 */
const MONTH_COLUMN_REM = 4.5;
const MONTH_GAP_REM = 0.25;
function monthStrip(count: number) {
  return {
    width: { minWidth: `${count * MONTH_COLUMN_REM + Math.max(count - 1, 0) * MONTH_GAP_REM}rem` },
    columns: { gridTemplateColumns: `repeat(${count}, minmax(${MONTH_COLUMN_REM}rem, 1fr))` },
  };
}

/** One chart: the student's line (a dot per sitting attempted; breaks at a sitting not attempted) and the class average, dashed. */
function ReportChart({ spec, sittings }: { spec: NvsReportFigureSpec; sittings: NvsStudentReportSitting[] }) {
  const data = sittings.map((sitting) => {
    const student = finite(spec.value(sitting.student));
    const classValue = finite(spec.value(sitting.class));
    return {
      month: sitting.month,
      student: student == null ? null : spec.plotted(student),
      class: classValue == null ? null : spec.plotted(classValue),
    };
  });
  const strip = monthStrip(sittings.length);
  return (
    <section aria-label={`${spec.name} by sitting`}>
      <Card elevation="sm" className="space-y-3 p-4">
        <h4 className="text-sm font-bold text-text-primary">{spec.name}</h4>
        <div className="overflow-x-auto">
          <div className="space-y-3" style={strip.width}>
            <ChartDrawing data={data}>
              <Line dataKey="class" stroke={CLASS_LINE} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
              {/* No connectNulls: a sitting not attempted breaks the student's line. */}
              <Line dataKey="student" stroke={STUDENT_LINE} strokeWidth={2} dot={{ r: 4, fill: STUDENT_LINE, stroke: STUDENT_LINE }} isAnimationActive={false} />
            </ChartDrawing>
            <ol className="grid gap-1 text-center" style={strip.columns}>
              {sittings.map((sitting) => (
                <li key={sitting.month} className="space-y-0.5">
                  <p className="text-xs font-bold text-text-primary">{shortMonthName(sitting.month)}</p>
                  <p className="font-mono text-sm text-text-primary">{sitting.attempted ? spec.text(spec.value(sitting.student)) : "—"}</p>
                  <p className="font-mono text-xs text-text-muted">Class {spec.text(spec.value(sitting.class))}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </Card>
    </section>
  );
}

function Charts({ sittings }: { sittings: NvsStudentReportSitting[] }) {
  const oldestFirst = [...sittings].reverse();
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        {NVS_REPORT_FIGURES.map((spec) => (
          <ReportChart key={spec.name} spec={spec} sittings={oldestFirst} />
        ))}
      </div>
      <p className="text-xs text-text-muted">Solid line: the student, a dot per sitting attempted. Dashed line: the class average on the same sitting.</p>
    </div>
  );
}

// --- Sitting by sitting ----------------------------------------------------

function Notes({ sitting }: { sitting: NvsStudentReportSitting }) {
  const notes = reportNotes(sitting);
  if (notes.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1 font-sans">
      {notes.map((note) => (
        <Badge key={note} variant={note === "Struggled" ? "danger" : note === "Under 90 min" ? "warning" : "default"}>
          {note}
        </Badge>
      ))}
    </span>
  );
}

interface SittingLine {
  name: string;
  cell: (sitting: NvsStudentReportSitting) => ReactNode;
}

const SITTING_LINES: SittingLine[] = [
  { name: "Marks", cell: (sitting) => marksText(sitting.marks, sitting.maxMarks) },
  {
    name: "Score",
    cell: (sitting) => <span className={sitting.belowClassAverage ? RED : undefined}>{percentText(sitting.student.score)}</span>,
  },
  { name: "Class avg", cell: (sitting) => percentText(sitting.class.score) },
  { name: "Change", cell: (sitting) => changeText(sitting.change) },
  { name: "Accuracy", cell: (sitting) => percentText(sitting.student.accuracy) },
  { name: "Attempt rate", cell: (sitting) => percentText(sitting.student.attemptRate) },
  {
    name: "Time spent",
    cell: (sitting) => <span className={sitting.under90 ? "font-semibold text-warning-text" : undefined}>{durationText(sitting.student.timeSpent)}</span>,
  },
  { name: "Notes", cell: (sitting) => <Notes sitting={sitting} /> },
];

function SittingsTable({ sittings }: { sittings: NvsStudentReportSitting[] }) {
  return (
    <Card role="region" aria-label="Sittings" elevation="sm" className="space-y-3 p-4">
      <h4 className="text-sm font-bold text-text-primary">Sitting by sitting</h4>
      <HowToRead>
        <p>One column per sitting of the paper since the student joined, newest first.</p>
        <p>
          <strong>Score</strong>: marks ÷ the paper&apos;s maximum marks (negative marks count), red when below the class average.{" "}
          <strong>Class avg</strong>: the average score of this school&apos;s students who attempted that sitting.
        </p>
        <p>
          <strong>Change</strong>: points up or down since the student&apos;s previous sitting they attempted (&quot;—&quot; on the first).
        </p>
        <p>
          <strong>Notes</strong>: Struggled (scored 0 or less), Under 90 min (spent under 90 minutes on the paper), Not submitted (opened it
          and didn&apos;t submit; still counted), Not attempted (held, the student didn&apos;t open it).
        </p>
      </HowToRead>

      <ul aria-label="Sitting by sitting" className="space-y-2 sm:hidden">
        {sittings.map((sitting) => (
          <li key={sitting.month}>
            <Card elevation="sm" className="space-y-1 p-3">
              <p className="text-sm font-bold text-text-primary">{shortMonthName(sitting.month)}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-text-secondary">
                {SITTING_LINES.map((line) => (
                  <div key={line.name} className="flex justify-between gap-2">
                    <dt>{line.name}</dt>
                    <dd className="text-right font-mono text-text-primary">{line.cell(sitting)}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block overflow-x-auto">
        <table aria-label="Sitting by sitting" className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
              <th scope="col" className="py-2 pr-3 font-medium">
                Sitting
              </th>
              {sittings.map((sitting) => (
                <th key={sitting.month} scope="col" className="py-2 pr-3 font-medium">
                  {shortMonthName(sitting.month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SITTING_LINES.map((line) => (
              <tr key={line.name} className="border-b border-border last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-medium text-text-primary">
                  {line.name}
                </th>
                {sittings.map((sitting) => (
                  <td key={sitting.month} className="py-2 pr-3 font-mono text-text-primary">
                    {line.cell(sitting)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// --- Subjects sitting by sitting -------------------------------------------

function SubjectCell({ cell }: { cell: NvsStudentReportSubjectRow["cells"][number] }) {
  if (cell.state === "blank") return null;
  return (
    <span className="inline-flex flex-col">
      <span className={cell.belowClassAverage ? RED : undefined}>{yearCellText(cell)}</span>
      {cell.state === "score" && <span className="text-xs text-text-muted">{changeText(cell.change)}</span>}
    </span>
  );
}

function SubjectsTable({ months, subjects }: { months: string[]; subjects: NvsStudentReportSubjectRow[] }) {
  return (
    <Card role="region" aria-label="Subjects" elevation="sm" className="space-y-3 p-4">
      <h4 className="text-sm font-bold text-text-primary">Subjects, sitting by sitting</h4>
      <HowToRead>
        <p>One row per subject of the paper, one column per sitting since the student joined, newest first.</p>
        <p>
          Each cell is the student&apos;s score on the subject, red when below that sitting&apos;s class average on the subject, with the change
          in points since the student&apos;s previous sitting with a score on it. &quot;—&quot;: not attempted. Blank: the subject wasn&apos;t on
          that sitting&apos;s paper.
        </p>
      </HowToRead>
      {subjects.length === 0 ? (
        <p className="py-2 text-sm text-text-muted">No subject results for this student on this paper.</p>
      ) : (
        <>
          <ul aria-label="Subjects sitting by sitting" className="space-y-2 sm:hidden">
            {subjects.map((subject) => (
              <li key={subject.subject}>
                <Card elevation="sm" className="space-y-1 p-3">
                  <p className="text-sm font-bold text-text-primary">{subjectLabel(subject.subject)}</p>
                  <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs text-text-secondary">
                    {subject.cells.map((cell) => (
                      <div key={cell.month} className="flex justify-between gap-2">
                        <dt>{shortMonthName(cell.month)}</dt>
                        <dd className="text-right font-mono text-text-primary">
                          <SubjectCell cell={cell} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              </li>
            ))}
          </ul>
          <div className="hidden sm:block overflow-x-auto">
            <table aria-label="Subjects sitting by sitting" className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Subject
                  </th>
                  {months.map((month) => (
                    <th key={month} scope="col" className="py-2 pr-3 font-medium">
                      {shortMonthName(month)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {subjects.map((subject) => (
                  <tr key={subject.subject} className="border-b border-border last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-medium text-text-primary">
                      {subjectLabel(subject.subject)}
                    </th>
                    {subject.cells.map((cell) => (
                      <td key={cell.month} className="py-2 pr-3 font-mono text-text-primary">
                        <SubjectCell cell={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

// --- Download PDF ----------------------------------------------------------

/** "Download PDF" (busy while the PDF is made), and a line beside it when the PDF could not be made. */
function PdfDownload({ report, schoolName }: { report: NvsStudentReport; schoolName: string }) {
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // State lands on the next render; the ref stops a second click in the same tick.
  const inFlight = useRef(false);
  const download = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setDownloading(true);
    setFailed(false);
    try {
      await downloadStudentReportPdf(report, { schoolName });
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setDownloading(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Couldn&apos;t download this report. Please try again.
        </p>
      )}
      <Button variant="secondary" disabled={downloading} aria-busy={downloading || undefined} onClick={() => void download()}>
        {downloading ? "Downloading…" : "Download PDF"}
      </Button>
    </div>
  );
}

// --- The page --------------------------------------------------------------

export default function StudentReport({
  report,
  schoolName,
  onSwitch,
  onBack,
}: {
  report: NvsStudentReport;
  /** The School, for the PDF's header. */
  schoolName: string;
  /** Opens the student's report on another Paper Series. */
  onSwitch: (seriesKey: string) => void;
  onBack: () => void;
}) {
  const top = useRef<HTMLDivElement>(null);
  // A report opens at its top, whichever row of the list it came from.
  useEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, [report.row.key]);

  return (
    <div ref={top} role="region" aria-label="Student report" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={onBack}>
          ← Back to All year
        </Button>
        {report.otherSeries.map((other) => (
          <Button key={other.seriesKey} variant="secondary" onClick={() => onSwitch(other.seriesKey)}>
            {`Switch to ${other.label} paper`}
          </Button>
        ))}
        <PdfDownload key={report.row.key} report={report} schoolName={schoolName} />
      </div>
      <Header report={report} />
      <Tiles report={report} />
      <Charts sittings={report.sittings} />
      <SittingsTable sittings={report.sittings} />
      <SubjectsTable months={report.sittings.map((sitting) => sitting.month)} subjects={report.subjects} />
    </div>
  );
}
