// The Student card on the AI Test Insights Student page (#550): who the
// Student is, how many Insight Sessions they have had, and their newest test.
// A missing value shows a dash.
import type { ReactNode } from "react";

import { Card } from "@/components/ui";
import {
  formatInsightSessionDate,
  type AiTestInsightsStudentCardData,
  type AiTestInsightsTestsState,
} from "@/lib/ai-test-insights-shared";
import { formatExamPreparingFor } from "@/lib/stream-rules";

const DASH = "—";

/** The newest test: the test picker's first row, from the same read as the picker. */
function newestTest(tests: AiTestInsightsTestsState): ReactNode {
  if (tests.status === "loading") return "Loading…";
  if (tests.status === "failed") return "unavailable";
  const [newest] = tests.tests;
  if (!newest) return DASH;
  return (
    <>
      {newest.name} · <span className="font-mono tabular-nums">{formatInsightSessionDate(newest.date)}</span>
    </>
  );
}

interface StudentField {
  label: string;
  value: ReactNode;
  mono?: boolean;
  wide?: boolean;
}

export default function AiTestInsightsStudentCard({
  student,
  tests,
}: {
  student: AiTestInsightsStudentCardData;
  /** The test picker's read. */
  tests: AiTestInsightsTestsState;
}) {
  const fields: StudentField[] = [
    { label: "Student ID", value: student.studentCode || DASH, mono: true },
    { label: "Grade", value: String(student.grade), mono: true },
    { label: "Batch", value: student.batches.length > 0 ? student.batches.join(", ") : DASH },
    { label: "Gender", value: student.gender || DASH },
    { label: "Category", value: student.category || DASH },
    { label: "Stream", value: formatExamPreparingFor(student.stream).trim() || DASH },
    { label: "Insight Sessions completed", value: String(student.insightSessionsCompleted), mono: true },
    { label: "Last Insight Session", value: formatInsightSessionDate(student.lastInsightSessionDate) || DASH, mono: true },
    { label: "Newest test", value: newestTest(tests), wide: true },
  ];

  return (
    <section aria-label="Student">
      <Card elevation="sm" className="p-4 sm:p-6">
        <h2 className="break-words text-xl font-bold text-text-primary sm:text-2xl">{student.name}</h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:gap-x-6 lg:grid-cols-4">
          {fields.map(({ label, value, mono, wide }) => (
            <div key={label} className={wide ? "col-span-2 min-w-0 lg:col-span-2" : "min-w-0"}>
              <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">{label}</dt>
              <dd className={`mt-0.5 break-words text-sm text-text-primary${mono ? " font-mono tabular-nums" : ""}`}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </Card>
    </section>
  );
}
