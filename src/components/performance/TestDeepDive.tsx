"use client";

import type { ReactNode } from "react";
import { useJsonFetch } from "./chapter-report/useJsonFetch";
import StatCard from "../StatCard";
import SubjectAnalysisSection from "./SubjectAnalysisSection";
import ChapterAnalysisSection from "./ChapterAnalysisSection";
import StudentResultsTable from "./StudentResultsTable";
import type { TestDeepDiveData } from "@/types/quiz";

interface Props {
  schoolUdise: string;
  grade: number;
  sessionId: string;
  program?: string;
  stream?: string;
  onDataLoaded?: (testName: string) => void;
  /** Rendered between the stat cards and the subject analysis — the combined
   *  reports panel lives there so the headline numbers stay first. The title
   *  and the way back are the parent's (PerformanceTab), above this component. */
  afterStats?: ReactNode;
  /** Only Student Results: the chapter-test report brings its own overview and
   *  analysis and keeps this table from the general report. */
  studentsOnly?: boolean;
}

/** Mean minutes per subject over the students with a recorded time, 1 dp. */
function subjectAvgMinutes(students: TestDeepDiveData["students"]): Record<string, number> {
  const sums = new Map<string, { seconds: number; n: number }>();
  for (const s of students) {
    for (const ss of s.subject_scores) {
      if (ss.time_spent_seconds == null) continue;
      const key = ss.subject.toLowerCase();
      const acc = sums.get(key) ?? { seconds: 0, n: 0 };
      sums.set(key, { seconds: acc.seconds + ss.time_spent_seconds, n: acc.n + 1 });
    }
  }
  return Object.fromEntries(
    Array.from(sums, ([subject, { seconds, n }]) => [subject, Math.round(seconds / n / 6) / 10]),
  );
}

/** The test's headline numbers. Scores cover submitted attempts only, so when
 *  some never submitted, the count shows both rather than one head count. */
function SummaryStats({ summary }: { summary: TestDeepDiveData["summary"] }) {
  const marks = (m: number, pct: number) => `${m}/${summary.total_marks} (${pct}%)`;
  const partial = summary.students_submitted < summary.students_appeared;
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 md:gap-4">
      <StatCard
        label={partial ? "Submitted / Appeared" : "Students Appeared"}
        value={partial ? `${summary.students_submitted} / ${summary.students_appeared}` : summary.students_appeared}
        size="sm"
        color="brand-gold"
      />
      <StatCard label="Avg Score" value={marks(summary.avg_marks, summary.avg_score)} size="sm" color="brand-coral" />
      <StatCard label="Min Score" value={marks(summary.min_marks, summary.min_score)} size="sm" color="brand-amber" />
      <StatCard label="Max Score" value={marks(summary.max_marks, summary.max_score)} size="sm" color="brand-gold" />
      <StatCard label="Avg Accuracy" value={`${summary.avg_accuracy}%`} size="sm" color="brand-gold" />
      <StatCard label="Avg Attempt Rate" value={`${summary.avg_attempt_rate}%`} size="sm" color="brand-coral" />
    </div>
  );
}

export default function TestDeepDive({
  schoolUdise,
  grade,
  sessionId,
  program,
  stream,
  onDataLoaded,
  afterStats,
  studentsOnly = false,
}: Props) {
  const programParam = program ? `&program=${encodeURIComponent(program)}` : "";
  const streamParam = stream ? `&stream=${encodeURIComponent(stream)}` : "";
  const state = useJsonFetch<TestDeepDiveData>(
    `/api/quiz-analytics/${schoolUdise}/test-deep-dive?grade=${grade}&sessionId=${encodeURIComponent(sessionId)}${programParam}${streamParam}`,
    "Failed to fetch test details",
    (d) => {
      if (onDataLoaded && d.summary.test_name) onDataLoaded(d.summary.test_name);
    }
  );
  const error = state.status === "error" ? state.message : null;
  const data = state.status === "ready" ? state.data : null;

  return (
    <div className="space-y-6">
      {state.status === "loading" && (
        <div className="flex justify-center items-center h-[30vh]">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-accent" />
          <span className="ml-3 text-sm text-text-secondary">Loading test details...</span>
        </div>
      )}

      {error && (
        <div className="p-4 bg-danger-bg border border-danger text-danger rounded-lg">
          {error}
        </div>
      )}

      {data && !studentsOnly && <SummaryStats summary={data.summary} />}

      {/* Outside the data branch on purpose: the combined reports are their own
          job with their own status, and must stay reachable while this summary
          is loading or has failed. */}
      {!studentsOnly && afterStats}

      {data && (
        <>
          {!studentsOnly && (
            <>
              <SubjectAnalysisSection subjects={data.subjects} avgMinutes={subjectAvgMinutes(data.students)} />
              <ChapterAnalysisSection
                chapters={data.chapters}
                schoolUdise={schoolUdise}
                grade={grade}
                sessionId={sessionId}
                program={program}
                stream={stream}
              />
            </>
          )}
          <StudentResultsTable
            students={data.students}
            schoolUdise={schoolUdise}
            grade={grade}
            sessionId={sessionId}
            program={program}
            stream={stream}
            testName={data.summary.test_name}
          />
        </>
      )}
    </div>
  );
}
