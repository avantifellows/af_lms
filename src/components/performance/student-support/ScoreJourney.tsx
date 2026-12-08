"use client";

import { useState } from "react";
import StatCard from "@/components/StatCard";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useJsonFetch } from "../chapter-report/useJsonFetch";
import { PerformanceNotice } from "../PerformanceStates";
import {
  AL_GROUP_CELL,
  type AlGroup,
  ChangeArrow,
  LevelChip,
  STATUS_CLASS,
  ScoreGraph,
  StatusChip,
  ToNextCell,
  formatMarks,
} from "./chips";
import MentorNotes, { NotesCell } from "./MentorNotes";
import {
  type GenderFilter,
  type SortKey,
  type StreamSection,
  groupRows,
  journeyQuery,
  matchesGender,
  modeDistribution,
  nextSort,
  statusCounts,
  streamSections,
} from "./score-journey-view";
import type {
  AlStatus,
  JourneyTest,
  MentorNoteCounts,
  ScoreJourneyData,
  ScoreJourneyRow,
  ScoreTrend,
  SubjectScore,
} from "@/types/student-support";

interface Props {
  schoolUdise: string;
  grade: number;
  program: string;
  stream?: string;
  testGrade?: number;
  onOpenStudent: (uid: string) => void;
}

const STATUSES: AlStatus[] = ["Sliding", "Same", "Improving"];

const COLUMNS: { key: SortKey | null; label: string; title?: string; group?: AlGroup; width?: number }[] = [
  { key: "name", label: "Student", width: 15 },
  { key: null, label: "Gender" },
  { key: null, label: "Stream" },
  { key: null, label: "Category" },
  { key: "predicted", label: "Predicted AL", group: "placed" },
  { key: null, label: "Mode AL", group: "placed" },
  { key: "status", label: "AL status", title: "Mode AL compared with Predicted AL", group: "placed" },
  { key: "latestAl", label: "Latest AL", title: "Level on the latest full test (retests skipped)", group: "latest" },
  {
    key: "toNext",
    label: "Questions to next AL",
    title: "Extra correct answers (+4 each) needed on the next test to reach the level above the Latest AL",
    group: "latest",
  },
  { key: null, label: "Mentor notes" },
  { key: "trend", label: "Score graph", title: "Score % in every test, joined test to test; colour = direction over the last 5" },
];

const RETEST_TITLE = "Retest — not counted in Latest AL, the score graph or the change.";
const RETEST_COLUMN_TITLE =
  "Retest: students had already taken this paper. Not counted in the AL, Latest AL, the score graph or the change, " +
  "for anyone (a student who sat only the retest counts as absent from the original).";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function streamLabel(row: ScoreJourneyRow): string {
  if (row.examStream === "engineering") return "Engineering";
  if (row.examStream === "medical") return "Medical";
  return row.stream ?? "—";
}

/** Column `i`'s group tint, with a light border on the group's outer edges
 *  only, so the columns of a group read as one block. */
function groupClass(i: number): string {
  const group = COLUMNS[i].group;
  if (!group) return "";
  const first = COLUMNS[i - 1]?.group !== group;
  const last = COLUMNS[i + 1]?.group !== group;
  return `${AL_GROUP_CELL[group]} ${first ? "border-l" : ""} ${last ? "border-r" : ""}`;
}

/** The Student column stays frozen at the left, at a fixed width, with an
 *  opaque background (`bg`) so scrolled cells don't show through. */
function frozen(i: number, bg: string): { className: string; style?: React.CSSProperties } {
  const width = COLUMNS[i].width;
  if (i !== 0 || width === undefined) return { className: "" };
  return {
    className: `sticky left-0 z-10 border-r border-border ${bg}`,
    style: { width: `${width}rem`, minWidth: `${width}rem`, maxWidth: `${width}rem` },
  };
}

/** A body cell of column `i`: padding, its group tint and, for Student, its
 *  frozen place. */
function cellProps(i: number): { className: string; style?: React.CSSProperties } {
  const f = frozen(i, "bg-bg-card");
  return { className: `px-3 py-2 ${groupClass(i)} ${f.className}`, style: f.style };
}

function GraphCell({ trend }: { trend: ScoreTrend | null }) {
  const title = trend
    ? `All ${trend.points.length} tests: ${trend.points.map((v) => `${Math.round(v)}%`).join(" → ")} · ` +
      `last ${trend.recent} tests trend ${trend.slope > 0 ? "+" : ""}${trend.slope.toFixed(1)} points per test`
    : "Fewer than two tests";
  return (
    <span className="inline-block align-middle" title={title}>
      <ScoreGraph trend={trend} />
    </span>
  );
}

const OVERALL = "Overall";
const SUBJECT_ORDER = ["Physics", "Chemistry", "Maths", "Biology"];

// A subject counts for a section when at least this share of its results
// have it, so a stray Biology section on a few engineering papers isn't offered.
const MIN_SUBJECT_SHARE = 0.2;

/** The subjects a section's papers have, in order. */
function sectionSubjects(section: StreamSection): string[] {
  const ids = new Set(section.tests.map((t) => t.sessionId));
  const counts = new Map<string, number>();
  let results = 0;
  for (const r of section.rows) {
    for (const [id, res] of Object.entries(r.results)) {
      if (!ids.has(id)) continue;
      results += 1;
      for (const s of Object.keys(res.subjects ?? {})) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
  }
  return SUBJECT_ORDER.filter((s) => results > 0 && (counts.get(s) ?? 0) >= MIN_SUBJECT_SHARE * results);
}

/** Overall, then each subject some section's papers have. */
function subjectChoices(sections: StreamSection[]): string[] {
  const seen = new Set(sections.flatMap(sectionSubjects));
  return [OVERALL, ...SUBJECT_ORDER.filter((s) => seen.has(s))];
}

/** A test cell's marks in one subject: no level or change, which are the
 *  whole paper's; "—" when the paper had no such section. */
function SubjectCell({ score, retest, ownRetest }: { score: SubjectScore | undefined; retest: boolean; ownRetest: boolean }) {
  const text =
    score?.marks == null ? "—" : `${formatMarks(score.marks)}${score.max != null ? `/${formatMarks(score.max)}` : ""}`;
  if (retest) {
    return (
      <span className="tabular-nums text-text-muted line-through decoration-text-muted/60 opacity-60" title={RETEST_COLUMN_TITLE}>
        {text}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="tabular-nums">{text}</span>
      {ownRetest && (
        <span className="text-[10px] font-semibold text-accent" title={RETEST_TITLE}>
          R
        </span>
      )}
    </span>
  );
}

function TestCell({ row, test, subject }: { row: ScoreJourneyRow; test: JourneyTest; subject: string }) {
  const r = row.results[test.sessionId];
  if (!r) return <span className="text-text-muted">AB</span>;
  if (subject !== OVERALL) {
    return <SubjectCell score={r.subjects?.[subject]} retest={test.retest} ownRetest={r.retest} />;
  }
  const level = r.level === "Not Qualified" ? "NQ" : r.level;
  if (test.retest) {
    // The whole column is a retest: shown for reference, greyed, never counted.
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-text-muted opacity-60" title={RETEST_COLUMN_TITLE}>
        <span className="tabular-nums line-through decoration-text-muted/60">{r.marks !== null ? formatMarks(r.marks) : "—"}</span>
        <span className="rounded border border-border px-1 text-[11px]">{level}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className="tabular-nums">{r.marks !== null ? formatMarks(r.marks) : "—"}</span>
      <LevelChip level={level} />
      {r.retest && (
        <span className="text-[10px] font-semibold text-accent" title={RETEST_TITLE}>
          R
        </span>
      )}
      {row.change?.sessionId === test.sessionId && <ChangeArrow change={row.change} />}
    </span>
  );
}

function TestHeader({ test }: { test: JourneyTest }) {
  const title = `${test.retest ? `${RETEST_COLUMN_TITLE} ` : ""}${test.name} · out of ${test.max !== null ? formatMarks(test.max) : "—"}`;
  return (
    <th className={`px-2 py-2 font-semibold normal-case ${test.retest ? "bg-bg-card-alt opacity-70" : ""}`} title={title}>
      <div className="max-w-[7.5rem] truncate">{test.name}</div>
      <div className="font-normal text-[10.5px]">{formatDate(test.date)}</div>
      {test.retest && (
        <div className="mt-0.5 inline-block rounded bg-border/60 px-1 text-[10px] font-semibold uppercase tracking-wide">
          Retest · not in AL
        </div>
      )}
    </th>
  );
}

function Row({
  row,
  tests,
  subject,
  notes,
  onOpen,
  onOpenNotes,
}: {
  row: ScoreJourneyRow;
  tests: JourneyTest[];
  subject: string;
  notes: number | undefined;
  onOpen: () => void;
  onOpenNotes: () => void;
}) {
  const latest = row.latestAl;
  return (
    <tr className="border-t border-border hover:bg-bg-card-alt/40">
      <td {...cellProps(0)}>
        <button type="button" onClick={onOpen} className="text-left font-semibold text-accent hover:underline">
          {row.name}
        </button>
        {row.studentId && <div className="text-xs text-text-muted tabular-nums">{row.studentId}</div>}
      </td>
      <td {...cellProps(1)}>{row.gender ?? "—"}</td>
      <td {...cellProps(2)}>{streamLabel(row)}</td>
      <td {...cellProps(3)}>{row.category ?? "—"}</td>
      <td {...cellProps(4)}><LevelChip level={row.predicted} /></td>
      <td {...cellProps(5)}><LevelChip level={row.mode} /></td>
      <td {...cellProps(6)}><StatusChip status={row.status} /></td>
      <td
        {...cellProps(7)}
        title={latest ? `${latest.test}${latest.marks !== null ? ` · ${formatMarks(latest.marks)} marks` : ""}` : undefined}
      >
        <LevelChip level={latest?.level ?? null} />
      </td>
      <td {...cellProps(8)}><ToNextCell value={row.toNext} /></td>
      <td className="px-3 py-2"><NotesCell count={notes} onOpen={onOpenNotes} /></td>
      <td className="px-3 py-2"><GraphCell trend={row.trend} /></td>
      {tests.map((t) => (
        <td key={t.sessionId} className={`px-2 py-2 text-center ${t.retest ? "bg-bg-card-alt/60" : ""}`}>
          <TestCell row={row} test={t} subject={subject} />
        </td>
      ))}
    </tr>
  );
}

function SectionTable({
  section,
  subject,
  sort,
  notes,
  onSort,
  onOpenStudent,
  onOpenNotes,
}: {
  section: StreamSection;
  subject: string;
  sort: { key: SortKey; ascending: boolean };
  notes: Record<string, number>;
  onSort: (key: SortKey | null) => void;
  onOpenStudent: (uid: string) => void;
  onOpenNotes: (row: ScoreJourneyRow) => void;
}) {
  // Newest test first, always shown.
  const tests = [...section.tests].reverse();
  const has = sectionSubjects(section);
  const own = subject === OVERALL || has.includes(subject);
  const shown = own ? subject : OVERALL;
  const groups = groupRows(section.rows, sort.key, sort.ascending);
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-bold uppercase tracking-wide">
        {section.label} <span className="text-text-muted font-normal normal-case">· {section.rows.length} students</span>
        {!own && has.length > 0 && (
          <span className="ml-2 text-xs font-normal normal-case text-text-muted">· No {subject} in these papers · showing overall</span>
        )}
      </h4>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg-card">
        <table className="min-w-full text-sm">
          <thead className="sticky top-0 bg-bg-card-alt text-left text-[11.5px] uppercase tracking-wide text-text-muted">
            <tr>
              {COLUMNS.map((c, i) => {
                const f = frozen(i, "bg-bg-card-alt");
                return (
                  <th
                    key={c.label}
                    className={`px-3 py-2 font-semibold ${f.className} ${i === 0 ? "z-20" : ""} ${groupClass(i)}`}
                    style={f.style}
                    title={c.title}
                  >
                    {c.key ? (
                      <button type="button" onClick={() => onSort(c.key)} className="uppercase hover:text-text-primary">
                        {c.label}
                        {sort.key === c.key ? (sort.ascending ? " ▲" : " ▼") : ""}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                );
              })}
              {tests.map((t) => (
                <TestHeader key={t.sessionId} test={t} />
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.level ?? "none"}>
              <tr className="bg-bg-card-alt/70">
                <td colSpan={COLUMNS.length + tests.length} className="px-3 py-1.5 text-xs font-semibold">
                  {g.level ? <LevelChip level={g.level} /> : "No Mode AL yet"}{" "}
                  <span className="text-text-muted">
                    {g.rows.length} student{g.rows.length === 1 ? "" : "s"}
                  </span>
                </td>
              </tr>
              {g.rows.map((r) => (
                <Row
                  key={r.uid}
                  row={r}
                  tests={tests}
                  subject={shown}
                  notes={notes[r.uid]}
                  onOpen={() => onOpenStudent(r.uid)}
                  onOpenNotes={() => onOpenNotes(r)}
                />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </div>
  );
}

function StatusFilter({
  counts,
  status,
  shown,
  total,
  onChange,
}: {
  counts: Record<AlStatus, number>;
  status: AlStatus | null;
  shown: number;
  total: number;
  onChange: (status: AlStatus | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-xs font-bold uppercase tracking-wide text-text-muted">AL status</span>
      {STATUSES.map((st) => (
        <button
          key={st}
          type="button"
          aria-pressed={status === st}
          onClick={() => onChange(status === st ? null : st)}
          className={`rounded border px-2 py-1 text-xs font-semibold ${STATUS_CLASS[st]} ${
            status === st ? "ring-2 ring-current ring-offset-1" : status ? "opacity-50" : ""
          }`}
        >
          {st} <span className="tabular-nums">{counts[st]}</span>
        </button>
      ))}
      {status && (
        <span className="text-xs text-text-muted">
          Showing {shown} of {total} ·{" "}
          <button type="button" className="underline" onClick={() => onChange(null)}>
            Clear filter
          </button>
        </span>
      )}
    </div>
  );
}

function JourneyBody({
  data,
  noteCounts,
  notesFailed,
  onOpenStudent,
  onOpenNotes,
}: {
  data: ScoreJourneyData;
  noteCounts: Record<string, number>;
  notesFailed: boolean;
  onOpenStudent: (uid: string) => void;
  onOpenNotes: (row: ScoreJourneyRow) => void;
}) {
  const [gender, setGender] = useState<GenderFilter>("all");
  const [status, setStatus] = useState<AlStatus | null>(null);
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "default", ascending: false });

  const byGender = data.students.filter((r) => matchesGender(r, gender));
  const shown = status ? byGender.filter((r) => r.status === status) : byGender;
  const sections = streamSections(shown, data.tests);
  const subjects = subjectChoices(streamSections(byGender, data.tests));
  const [chosen, setSubject] = useState(OVERALL);
  const subject = subjects.includes(chosen) ? chosen : OVERALL;
  const onSort = (key: SortKey | null) => {
    if (key) setSort((s) => nextSort(s, key));
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        <StatCard label="Students" value={byGender.length} color="brand-gold" />
        <StatCard label="Major tests" value={data.tests.length} color="brand-coral" />
        <StatCard label="Mode AL distribution" value={modeDistribution(byGender) || "—"} size="sm" color="brand-amber" />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <SegmentedControl<GenderFilter>
          label="Students"
          options={[
            { value: "all", label: "All" },
            { value: "female", label: "Girls" },
            { value: "male", label: "Boys" },
          ]}
          value={gender}
          onChange={setGender}
        />
        <StatusFilter
          counts={statusCounts(byGender)}
          status={status}
          shown={shown.length}
          total={byGender.length}
          onChange={setStatus}
        />
        {subjects.length > 1 && (
          <SegmentedControl
            label="Subject"
            className="md:ml-auto"
            options={subjects.map((s) => ({ value: s, label: s }))}
            value={subject}
            onChange={setSubject}
          />
        )}
      </div>

      {notesFailed && <p className="text-sm text-text-muted">Mentor notes unavailable</p>}

      {data.tests.some((t) => t.retest) && (
        <p className="text-xs text-text-muted">
          Greyed columns marked <b>Retest · not in AL</b> are retests of a paper students had already taken. They are
          shown for reference and don&apos;t count toward the AL, Latest AL, the score graph or the change, for anyone.
        </p>
      )}

      {shown.length === 0 && (
        <div className="rounded-lg border border-border bg-bg-card-alt p-8 text-center text-sm text-text-muted shadow-sm">
          No students match these filters ·{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setStatus(null);
              setGender("all");
            }}
          >
            Clear
          </button>
        </div>
      )}

      {sections.map((s) => (
        <SectionTable
          key={s.key}
          section={s}
          subject={subject}
          sort={sort}
          notes={noteCounts}
          onSort={onSort}
          onOpenStudent={onOpenStudent}
          onOpenNotes={onOpenNotes}
        />
      ))}
    </>
  );
}

export default function ScoreJourney({ schoolUdise, grade, program, stream, testGrade, onOpenStudent }: Props) {
  const [notesFor, setNotesFor] = useState<ScoreJourneyRow | null>(null);
  const state = useJsonFetch<ScoreJourneyData>(
    `/api/quiz-analytics/${schoolUdise}/student-support?${journeyQuery(grade, program, stream, testGrade)}`,
    "Failed to load the score journey"
  );
  // Separate from the journey (and from MCP): counts only for students whose
  // mentorship notes this viewer may read. A failure leaves "—" in the cells
  // and says so above the table, so it doesn't read as "no notes".
  const notesState = useJsonFetch<MentorNoteCounts>(
    `/api/quiz-analytics/${schoolUdise}/student-support/notes?${new URLSearchParams({ grade: String(grade), program })}`,
    "Failed to load mentor notes"
  );

  if (state.status === "loading") return <PerformanceNotice>Loading the score journey…</PerformanceNotice>;
  if (state.status === "error") return <PerformanceNotice>{state.message}</PerformanceNotice>;
  if (state.data.students.length === 0) {
    return <PerformanceNotice>No enrolled students for this grade.</PerformanceNotice>;
  }

  return (
    <div className="space-y-4">
      <JourneyBody
        data={state.data}
        noteCounts={notesState.status === "ready" ? notesState.data.counts : {}}
        notesFailed={notesState.status === "error"}
        onOpenStudent={onOpenStudent}
        onOpenNotes={setNotesFor}
      />
      {notesFor && (
        <MentorNotes
          schoolUdise={schoolUdise}
          grade={grade}
          program={program}
          uid={notesFor.uid}
          name={notesFor.name}
          onClose={() => setNotesFor(null)}
        />
      )}
    </div>
  );
}
