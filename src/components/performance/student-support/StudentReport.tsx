"use client";

import { useState } from "react";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useJsonFetch } from "../chapter-report/useJsonFetch";
import { PerformanceNotice } from "../PerformanceStates";
import PriorityBadge from "../PriorityBadge";
import { AL_GROUP_CELL, FlagChip, LevelChip, ScoreBar, StatusChip, ToNextCell } from "./chips";
import {
  type ChapterSort,
  OVERALL,
  chapterGroups,
  defaultExam,
  focusChapters,
  scoreFor,
  sortChapters,
  subjectPills,
} from "./report-view";
import { passMark } from "@/lib/student-support-rules";
import type {
  ChapterRow,
  ExamChapters,
  StudentReportData,
  SubjectChapters,
  TestHistoryRow,
  TestScore,
  TopicRow,
} from "@/types/student-support";

interface Props {
  schoolUdise: string;
  grade: number;
  program: string;
  uid: string;
  onBack: () => void;
}

function Section({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="rounded-lg border border-border bg-bg-card">
      <summary className="cursor-pointer px-4 py-3 text-sm font-bold uppercase tracking-wide">{title}</summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

function PyqLinks({ links }: { links: string[] }) {
  if (!links.length) return null;
  return (
    <span className="inline-flex gap-2 text-xs">
      {links.map((url, i) => (
        <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="text-accent underline">
          PYQ{links.length > 1 ? ` ${i + 1}` : ""}
        </a>
      ))}
    </span>
  );
}

function FocusCards({ subject }: { subject: SubjectChapters }) {
  const focus = focusChapters(subject.chapters);
  if (!focus.length) {
    return <p className="text-sm text-text-muted">No High or Medium priority chapters flagged in {subject.subject}.</p>;
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {focus.map((c) => (
        <div key={c.key} className="space-y-2 rounded-lg border border-border bg-bg-card p-3">
          <div className="font-semibold">{c.name}</div>
          <div className="text-xs text-text-muted">{c.code ?? ""}</div>
          <div className="flex flex-wrap items-center gap-2">
            <PriorityBadge priority={c.priority} />
            <FlagChip flag={c.flag} />
          </div>
          <ScoreBar value={c.score} pass={subject.passMark} />
          {c.topics.some((t) => t.flag) && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs">
              {c.topics.filter((t) => t.flag).slice(0, 3).map((t) => <li key={t.code}>{t.name}</li>)}
            </ul>
          )}
          <PyqLinks links={c.pyq} />
        </div>
      ))}
    </div>
  );
}

// The look the competency map and the test scores share: a bordered frame,
// a grey header row, and a stats + control bar above.
const TABLE_FRAME = "overflow-x-auto rounded-lg border border-border bg-bg-card";
const TABLE_HEAD = "bg-bg-card-alt text-left text-[11px] font-bold uppercase tracking-wide text-text-muted";
const TOOLBAR = "flex flex-wrap items-end justify-between gap-3";

// One grid for the map's header, chapters and topics, so the priority, score,
// questions and flag columns line up; rows wrap below md.
const MAP_ROW =
  "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 md:grid md:grid-cols-[minmax(0,1fr)_6rem_10rem_5rem_11rem]";

// Each group's band inside the table: tint and dot.
const GROUP_STYLE: Record<string, { band: string; dot: string }> = {
  "Needs work": { band: "bg-danger-bg text-danger", dot: "bg-danger" },
  "On track": { band: "bg-success-bg text-success", dot: "bg-success" },
};
const MUTED_GROUP = { band: "bg-bg-card-alt text-text-muted", dot: "bg-text-muted" };

function TopicLine({ t, pass }: { t: TopicRow; pass: number }) {
  return (
    <div className={`${MAP_ROW} py-1 text-xs`}>
      <span className="min-w-[12rem] flex-1 border-l-2 border-border pl-3 md:col-start-1 md:col-end-3 md:ml-5">{t.name}</span>
      <span className="md:col-start-3"><ScoreBar value={t.score} pass={pass} /></span>
      <span className="md:col-start-5"><FlagChip flag={t.flag} /></span>
    </div>
  );
}

/** Flagged topics first; topics on track behind a toggle. */
function ChapterTopics({ c, pass }: { c: ChapterRow; pass: number }) {
  const [showOk, setShowOk] = useState(false);
  const flagged = c.topics.filter((t) => t.flag);
  const onTrack = c.topics.filter((t) => !t.flag);
  return (
    <div className="pb-2">
      {(showOk ? c.topics : flagged).map((t) => <TopicLine key={t.code} t={t} pass={pass} />)}
      {onTrack.length > 0 && (
        <button type="button" onClick={() => setShowOk(!showOk)} className="mt-1 ml-3 text-xs text-accent hover:underline md:ml-11">
          {showOk ? "Hide" : "Show"} {onTrack.length} topic{onTrack.length === 1 ? "" : "s"} on track
        </button>
      )}
    </div>
  );
}

function ChapterLine({ c, pass }: { c: ChapterRow; pass: number }) {
  return (
    <details className="group border-t border-border">
      <summary className={`${MAP_ROW} cursor-pointer list-none py-2 text-sm hover:bg-bg-card-alt/50`}>
        <span className="flex min-w-[12rem] flex-1 items-baseline gap-2">
          <span className="inline-block w-3 text-xs text-text-muted transition-transform group-open:rotate-90">▸</span>
          <span className="font-medium">{c.name}</span>
          {c.code && <span className="text-[11px] text-text-muted tabular-nums">{c.code}</span>}
        </span>
        <span><PriorityBadge priority={c.priority} /></span>
        <ScoreBar value={c.score} pass={pass} />
        <span className="text-xs tabular-nums text-text-muted">
          {c.n}
          <span className="md:hidden"> questions</span>
          <span className="sr-only max-md:hidden"> questions</span>
        </span>
        <span><FlagChip flag={c.flag} /></span>
      </summary>
      <div className="px-3 pb-1 text-xs text-text-muted tabular-nums md:pl-11">
        attempt {c.attempt ?? "—"}% · accuracy {c.accuracy ?? "—"}% · {c.tests} tests
        {c.pyq.length > 0 && <span className="ml-3"><PyqLinks links={c.pyq} /></span>}
      </div>
      <ChapterTopics c={c} pass={pass} />
    </details>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className="text-[11px] uppercase tracking-wide text-text-muted">{label}</span>
      <span className="text-base font-bold tabular-nums">{value}</span>
    </div>
  );
}

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);

function ChapterMap({ subject }: { subject: SubjectChapters }) {
  const [sort, setSort] = useState<ChapterSort>("priority");
  const groups = chapterGroups(sortChapters(subject.chapters, sort));
  return (
    <div className="space-y-3">
      <div className={TOOLBAR}>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Stat label="Questions" value={String(subject.answers)} />
          <Stat label="Attempt" value={pct(subject.attempt)} />
          <Stat label="Accuracy" value={pct(subject.accuracy)} />
          <Stat label="Pass mark" value={`${subject.passMark}%`} />
        </div>
        <SegmentedControl<ChapterSort>
          label="Sort"
          options={[
            { value: "priority", label: "Priority" },
            { value: "weakest", label: "Weakest" },
            { value: "order", label: "Chapter order" },
          ]}
          value={sort}
          onChange={setSort}
        />
      </div>
      <div className={TABLE_FRAME}>
        <div className={`${MAP_ROW} ${TABLE_HEAD} hidden py-2 md:grid`}>
          <span className="pl-5">Chapter</span>
          <span>Priority</span>
          <span>Score</span>
          <span>Questions</span>
          <span>Flag</span>
        </div>
        {groups
          .filter(({ list }, i) => list.length > 0 || i < 2)
          .map(({ title, list }) => {
            const style = GROUP_STYLE[title] ?? MUTED_GROUP;
            return (
              <div key={title}>
                <h5 className={`flex items-center gap-2 border-t border-border px-3 py-1.5 text-xs font-bold uppercase tracking-wide ${style.band}`}>
                  <span aria-hidden className={`h-2 w-2 rounded-full ${style.dot}`} />
                  {`${title} · ${list.length}`}
                </h5>
                {list.map((c) => <ChapterLine key={c.key} c={c} pass={subject.passMark} />)}
              </div>
            );
          })}
      </div>
      <p className="text-[11px] text-text-muted">Topic-level mapping may have incomplete information.</p>
    </div>
  );
}

const fmt = (v: number | null) => (v === null ? "—" : String(v));

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function ScoreCells({ s, pass }: { s: TestScore | null; pass: number }) {
  if (!s) {
    return (
      <td className="px-3 py-2 text-text-muted" colSpan={4}>
        —
      </td>
    );
  }
  return (
    <>
      <td className="px-3 py-2 whitespace-nowrap">
        <ScoreBar value={s.pct} pass={pass} />
        <span className="ml-2 text-xs text-text-muted tabular-nums">{fmt(s.marks)}/{fmt(s.max)}</span>
      </td>
      <td className="px-3 py-2 tabular-nums">{fmt(s.correct)}</td>
      <td className="px-3 py-2 tabular-nums">{fmt(s.wrong)}{s.partial ? ` (+${s.partial} partial)` : ""}</td>
      <td className="px-3 py-2 tabular-nums">{fmt(s.skipped)}</td>
    </>
  );
}

function TestNameCell({ t }: { t: TestHistoryRow }) {
  return (
    <td className="px-3 py-2">
      {t.name}
      {t.retest && (
        <span className="ml-1 text-xs font-semibold text-accent" title="Retest — not counted in Latest AL, the score graph or the change">
          · Retest
        </span>
      )}
    </td>
  );
}

/** One test: name and date, then the chosen pill's scores. Level, change
 *  and rank are whole-paper figures, shown on Overall only. */
function TestRow({ t, pill }: { t: TestHistoryRow; pill: string }) {
  const overall = pill === OVERALL;
  const lead = (
    <>
      <TestNameCell t={t} />
      <td className="px-3 py-2 whitespace-nowrap text-xs text-text-muted tabular-nums">{formatDate(t.date)}</td>
    </>
  );
  if (t.absent || !t.overall) {
    return (
      <tr className="border-t border-border text-text-muted">
        {lead}
        <td className="px-3 py-2" colSpan={overall ? 7 : 4}>AB</td>
      </tr>
    );
  }
  return (
    <tr className="border-t border-border">
      {lead}
      {overall && <td className="px-3 py-2"><LevelChip level={t.level} /></td>}
      <ScoreCells s={scoreFor(t, pill)} pass={passMark(t.exam ?? "JEE Main", overall ? "overall" : pill)} />
      {overall && (
        <>
          <td className={`px-3 py-2 tabular-nums ${t.change !== null && t.change < 0 ? "text-danger" : ""}`}>
            {t.change === null ? "—" : `${t.change > 0 ? "+" : ""}${t.change}`}
          </td>
          <td className="px-3 py-2 tabular-nums">{t.rank !== null ? `${t.rank} / ${t.takers}` : "—"}</td>
        </>
      )}
    </tr>
  );
}

/** The chosen exam's full tests, newest first, with Overall / subject pills
 *  to switch the score columns. The AI Test Insights performance card reuses it. */
export function TestHistory({ tests }: { tests: TestHistoryRow[] }) {
  const [pill, setPill] = useState(OVERALL);
  if (!tests.length) return <p className="text-sm text-text-muted">No full tests yet.</p>;
  const pills = subjectPills(tests);
  const overall = pill === OVERALL;
  const sat = tests.filter((t) => !t.absent && t.overall?.pct != null);
  const avg = sat.length ? Math.round((sat.reduce((a, t) => a + (t.overall?.pct ?? 0), 0) / sat.length) * 10) / 10 : null;
  const headers = [
    "Test",
    "Date",
    ...(overall ? ["Level"] : []),
    "Marks",
    "Correct",
    "Incorrect",
    "Skipped",
    ...(overall ? ["Change vs last", "Rank in centre"] : []),
  ];
  return (
    <div className="space-y-3">
      <div className={TOOLBAR}>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Stat label="Tests sat" value={`${sat.length} of ${tests.length}`} />
          <Stat label="Average" value={avg === null ? "—" : `${avg}%`} />
        </div>
        {pills.length > 1 && (
          <SegmentedControl
            label="Scores"
            options={pills.map((p) => ({ value: p, label: p }))}
            value={pill}
            onChange={setPill}
            wrap
          />
        )}
      </div>
      <div className={TABLE_FRAME}>
        <table className="min-w-full text-sm">
          <thead className={TABLE_HEAD}>
            <tr>
              {headers.map((h) => (
                <th key={h} className="px-3 py-2">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tests.map((t) => <TestRow key={t.sessionId} t={t} pill={pill} />)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Full tests with no exam are listed under this choice.
const OTHER_EXAM = "Other";
const examOf = (t: TestHistoryRow) => t.exam ?? OTHER_EXAM;

/**
 * The exams a student can be shown: those with chapter data (labelled with
 * their flagged-chapter count), then any other exam they have full tests in,
 * so every test is reachable under its exam.
 */
function examChoices(chapters: ExamChapters[], tests: TestHistoryRow[]): { exam: string; label: string }[] {
  const choices = chapters.map((e) => ({
    exam: e.exam,
    label: `${e.exam} (${e.subjects.reduce((n, s) => n + s.chapters.filter((c) => c.flag).length, 0)})`,
  }));
  for (const t of tests) {
    if (!choices.some((c) => c.exam === examOf(t))) choices.push({ exam: examOf(t), label: examOf(t) });
  }
  return choices;
}

function HeaderGroup({ group, children }: { group: keyof typeof AL_GROUP_CELL; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1.5 ${AL_GROUP_CELL[group]}`}>{children}</span>
  );
}

function ReportHeader({ student }: { student: StudentReportData["student"] }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-bg-card p-4">
      <div className="mr-4">
        <div className="text-lg font-bold">{student.name}</div>
        <div className="text-xs text-text-muted">
          {[student.studentId, student.gender, student.category].filter(Boolean).join(" · ")}
        </div>
      </div>
      <HeaderGroup group="placed">
        <span className="text-xs text-text-muted">Predicted AL</span> <LevelChip level={student.predicted} />
        <span className="text-xs text-text-muted">Mode AL</span> <LevelChip level={student.mode} />
        <StatusChip status={student.status} />
      </HeaderGroup>
      <HeaderGroup group="latest">
        <span className="text-xs text-text-muted">Latest AL</span> <LevelChip level={student.latestAl?.level ?? null} />
        <span className="text-xs text-text-muted">Questions to next AL</span> <ToNextCell value={student.toNext} />
      </HeaderGroup>
    </div>
  );
}

function ChapterSections({ examData, subjectData }: { examData: ExamChapters | undefined; subjectData: SubjectChapters | undefined }) {
  if (!examData) return <PerformanceNotice>No chapter data for this student yet.</PerformanceNotice>;
  if (!subjectData) return null;
  return (
    <>
      <Section title="Focus chapters · self-prep plan" open>
        <FocusCards subject={subjectData} />
      </Section>
      <Section title="Detailed chapter competency map" open>
        <ChapterMap key={`${examData.exam}|${subjectData.subject}`} subject={subjectData} />
      </Section>
    </>
  );
}

function ReportBody({ data }: { data: StudentReportData }) {
  const { student, chapters, tests } = data;
  const choices = examChoices(chapters, tests);
  const [exam, setExam] = useState<string | undefined>(() =>
    defaultExam(
      choices.map((c) => c.exam),
      student.examStream
    )
  );
  const [subject, setSubject] = useState<string | null>(null);
  const selected = choices.find((c) => c.exam === exam)?.exam ?? choices[0]?.exam;
  const examData = chapters.find((e) => e.exam === selected);
  const subjectData = examData?.subjects.find((s) => s.subject === subject) ?? examData?.subjects[0];
  const examTests = selected ? tests.filter((t) => examOf(t) === selected) : tests;

  return (
    <>
      <ReportHeader student={student} />

      {(choices.length > 1 || examData) && (
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {choices.length > 1 && (
            <SegmentedControl
              label="Exam"
              options={choices.map((c) => ({ value: c.exam, label: c.label }))}
              value={selected ?? ""}
              onChange={(v) => { setExam(v); setSubject(null); }}
            />
          )}
          {examData && (
            <SegmentedControl
              label="Subject"
              options={examData.subjects.map((s) => ({
                value: s.subject,
                label: `${s.subject} (${s.chapters.filter((c) => c.flag).length})`,
              }))}
              value={subjectData?.subject ?? ""}
              onChange={setSubject}
            />
          )}
        </div>
      )}
      <ChapterSections examData={examData} subjectData={subjectData} />

      <Section title={`Detailed full test scores${selected ? ` · ${selected}` : ""}`}>
        {/* Keyed by exam: a new exam starts on Overall. */}
        <TestHistory key={selected ?? ""} tests={examTests} />
      </Section>
    </>
  );
}

export default function StudentReport({ schoolUdise, grade, program, uid, onBack }: Props) {
  const qs = new URLSearchParams({ grade: String(grade), program, student: uid });
  const state = useJsonFetch<StudentReportData>(
    `/api/quiz-analytics/${schoolUdise}/student-report?${qs}`,
    "Failed to load the student report"
  );

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className="text-sm text-accent hover:underline">
        ← Score journey
      </button>
      {state.status === "loading" && <PerformanceNotice>Loading the report…</PerformanceNotice>}
      {state.status === "error" && <PerformanceNotice>{state.message}</PerformanceNotice>}
      {state.status === "ready" && <ReportBody data={state.data} />}
    </div>
  );
}
