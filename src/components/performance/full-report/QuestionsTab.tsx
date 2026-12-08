"use client";

import { useState } from "react";
import { SectionCard } from "@/components/ui/SectionCard";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { revisionInsights } from "@/lib/revision-insights";
import type { QuestionStat } from "@/types/question-analytics";
import PriorityBadge from "../PriorityBadge";
import { QuestionBreakdownSection, QuestionRankingsSection } from "../chapter-report/QuestionSections";
import type { QuestionColumn } from "../chapter-report/QuestionTable";

/** Subjects in test order. */
function subjectsOf(questions: QuestionStat[]): string[] {
  return [...new Set(questions.map((q) => q.subject).filter((s): s is string => !!s))];
}

const CHAPTER_COLUMNS: QuestionColumn[] = [
  {
    header: "Chapter",
    cell: (q) => (
      <span className="font-sans whitespace-normal">{q.chapter_name ?? <span className="text-text-muted">—</span>}</span>
    ),
  },
  { header: "Priority", cell: (q) => <PriorityBadge priority={q.priority} /> },
];

function RevisionSection({ questions }: { questions: QuestionStat[] }) {
  const sections = revisionInsights(questions);
  return (
    <SectionCard
      title="What to revise first"
      subtitle={`Counts are out of the ${questions[0]?.responses ?? 0} students who sat the test.`}
    >
      {sections.length === 0 ? (
        <p className="text-sm text-text-muted">Nothing stands out in this subject.</p>
      ) : (
        <div className="divide-y divide-border">
          {sections.map((s) => (
            <div key={s.key} className="py-3 first:pt-0 last:pb-0">
              <h4 className="text-xs font-bold uppercase tracking-wide text-accent">{s.title}</h4>
              <ul className="mt-2 space-y-1 list-disc pl-5 text-sm text-text-secondary">
                {s.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

interface Props {
  questions: QuestionStat[];
  schoolUdise: string;
  sessionQuery: string | null;
}

/** Questions to Revise: one subject at a time, what to revise first, then every question. */
export default function QuestionsTab({ questions, schoolUdise, sessionQuery }: Props) {
  const subjects = subjectsOf(questions);
  const [subject, setSubject] = useState(subjects[0] ?? "");
  const shown = subjects.length > 0 ? questions.filter((q) => q.subject === subject) : questions;

  if (questions.length === 0) {
    return <p className="text-sm text-text-muted">No question-level results for this test yet.</p>;
  }
  return (
    <div className="space-y-6">
      {subjects.length > 1 && (
        <SegmentedControl
          label="Subject"
          options={subjects.map((s) => ({ value: s, label: s }))}
          value={subject}
          onChange={setSubject}
          wrap
        />
      )}
      {/* Keyed by subject: each subject's tables start on their first tab. */}
      <div key={subject} className="space-y-6">
        <RevisionSection questions={shown} />
        <QuestionBreakdownSection
          questions={shown}
          schoolUdise={schoolUdise}
          sessionQuery={sessionQuery}
          leadColumns={CHAPTER_COLUMNS}
        />
        <QuestionRankingsSection
          questions={shown}
          schoolUdise={schoolUdise}
          sessionQuery={sessionQuery}
          leadColumns={CHAPTER_COLUMNS}
        />
      </div>
    </div>
  );
}
