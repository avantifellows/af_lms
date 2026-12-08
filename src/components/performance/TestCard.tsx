"use client";

import { Card } from "@/components/ui/Card";
import PriorityBadge from "./PriorityBadge";
import { chapterTitle, formatLongDate, formatPct } from "./chapter-report/format";
import type { TestTrendPoint } from "@/types/quiz";

interface Props {
  test: TestTrendPoint;
  /** Students in the test's stream at this School and grade; null when unknown. */
  enrolled: number | null;
  /** The grade the overview is showing; used when the test has no target grade. */
  grade: number;
  /** The newest test in the list. */
  latest: boolean;
  onClick: () => void;
}

const STREAM_EXAM: Record<string, string> = {
  engineering: "JEE", medical: "NEET", ca: "CA", clat: "CLAT", cet: "CET", cuet: "CUET", defence: "NDA",
};

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wider text-text-muted">{label}</p>
      <p className="font-bold font-mono text-lg text-text-primary">{value}</p>
    </div>
  );
}

/** The chapter ("12P24 – Wave Optics · Physics") for a chapter test, else "AIAT-04 · JEE Mains". */
function titleOf(test: TestTrendPoint): string {
  if (test.chapter?.name) return chapterTitle(test.chapter, test.test_name);
  return test.exam ? `${test.test_name} · ${test.exam}` : test.test_name;
}

/** "Grade 12 JEE · Oct 19, 2026". */
function metaOf(test: TestTrendPoint, grade: number): string {
  const streamExam = test.test_stream ? STREAM_EXAM[test.test_stream.toLowerCase()] : undefined;
  return [
    [`Grade ${test.test_grade ?? grade}`, streamExam].filter(Boolean).join(" "),
    formatLongDate(test.start_date, "short"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "43.7 / 300"; just the marks when the maximum is unknown; "—" with no marks. */
function scoreOf(test: TestTrendPoint): string {
  if (test.avg_marks == null) return "—";
  return test.max_marks ? `${test.avg_marks} / ${test.max_marks}` : `${test.avg_marks}`;
}

function Badges({ test, latest }: { test: TestTrendPoint; latest: boolean }) {
  return (
    <>
      {test.chapter?.name && test.exam && (
        <span className="text-xs font-bold uppercase tracking-wide text-text-secondary">{test.exam}</span>
      )}
      {test.chapter?.priority && <PriorityBadge priority={test.chapter.priority} suffix=" priority" />}
      {latest && (
        <span className="text-xs font-bold uppercase tracking-wide text-text-secondary border border-border rounded-full px-2 py-0.5">
          Latest
        </span>
      )}
    </>
  );
}

/**
 * One test on the Performance overview, chapter or full (Poojita's report
 * indexes, in LMS style): what it was, who sat it and how the class did.
 * Averages are over students who submitted, in the test's stream.
 */
export default function TestCard({ test, enrolled, grade, latest, onClick }: Props) {
  const appeared = enrolled && enrolled > 0 ? `${test.appeared_count} of ${enrolled}` : `${test.appeared_count}`;

  return (
    <Card
      elevation="sm"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="p-4 cursor-pointer transition-colors hover:border-accent/50 hover:bg-hover-bg"
    >
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-bold text-text-primary">{titleOf(test)}</h4>
            <Badges test={test} latest={latest} />
          </div>
          <p className="text-xs text-text-muted mt-1">{metaOf(test, grade)}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2 mt-3">
            <Metric label="Appeared" value={appeared} />
            <Metric label="Avg score" value={scoreOf(test)} />
            <Metric label="Avg accuracy" value={formatPct(test.avg_accuracy)} />
            <Metric label="Avg attempt" value={formatPct(test.avg_attempt_rate)} />
          </div>
        </div>
        <span className="text-xs font-bold uppercase tracking-wide text-accent shrink-0">Open report &rarr;</span>
      </div>
    </Card>
  );
}
