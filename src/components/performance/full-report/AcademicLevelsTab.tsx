"use client";

import { SectionCard } from "@/components/ui/SectionCard";
import { levelMovement, type LevelMovement, type Mover } from "@/lib/level-movement";
import type { ScoreJourneyData } from "@/types/student-support";
import { journeyQuery } from "../student-support/score-journey-view";
import { useJsonFetch } from "../chapter-report/useJsonFetch";
import Fetched from "./Fetched";
import { TD, TH } from "../chapter-report/QuestionTable";

const LEVEL_MEANING: Record<string, string> = {
  M1: "On track for NIT admission",
  M2: "Qualifies JEE Main, below NIT level",
  M3: "Below JEE Main qualifying marks",
  B1: "On track for a government MBBS seat",
  B2: "Qualifies NEET, below government MBBS level",
  B3: "Below NEET qualifying marks",
  Cf1: "Qualifies CA Foundation",
  L1: "Qualifies CLAT",
  "Not Qualified": "Below the qualifying marks",
};

const GRID_COLS: Record<number, string> = { 2: "md:grid-cols-2", 3: "md:grid-cols-3" };

const marks = (v: number | null) => (v == null ? "—" : `${v}`);

function changeText(change: number | null): string {
  if (change == null) return "—";
  if (change === 0) return "–";
  return `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}`;
}

function LevelCards({ m }: { m: LevelMovement }) {
  const current = m.history[m.history.length - 1].counts;
  const before = m.history.length > 1 ? m.history[m.history.length - 2].counts : null;
  return (
    <div className={`grid grid-cols-1 ${GRID_COLS[m.levels.length] ?? "md:grid-cols-3"} gap-3 md:gap-4`}>
      {m.levels.map((level) => {
        const delta = before ? current[level] - before[level] : null;
        return (
          <div key={level} className="rounded-lg border border-border bg-bg-card shadow-sm p-4 space-y-2">
            <div>
              <div className="text-sm font-bold text-text-primary">{level}</div>
              <div className="text-xs text-text-muted">{LEVEL_MEANING[level]}</div>
            </div>
            <div className="text-3xl font-bold font-mono text-text-primary">{current[level]}</div>
            {delta != null && m.previous && (
              <div className="text-xs font-mono text-text-secondary">
                {delta === 0
                  ? `same as ${m.previous.name}`
                  : `${delta > 0 ? "▲" : "▼"} ${Math.abs(delta)} from ${m.previous.name}`}
              </div>
            )}
            {m.history.length > 1 && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 border-t border-border pt-2">
                {m.history.map((h, i) => (
                  <span
                    key={h.test.sessionId}
                    className={`text-xs font-mono ${i === m.history.length - 1 ? "font-bold text-text-primary" : "text-text-muted"}`}
                    title={h.test.name}
                  >
                    {h.test.name}: {h.counts[level]}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "AIAT-02" beside a student whose previous test isn't the class's previous one. */
function FromTest({ mover, m }: { mover: Mover; m: LevelMovement }) {
  if (mover.from.test.sessionId === m.previous?.sessionId) return null;
  return <span className="ml-1 text-xs text-text-muted">(vs {mover.from.test.name})</span>;
}

function MoverTable({ title, movers, m }: { title: string; movers: Mover[]; m: LevelMovement }) {
  return (
    <SectionCard title={`${title} (${movers.length})`}>
      {movers.length === 0 ? (
        <p className="text-sm text-text-muted">Nobody.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b-2 border-border-accent">
                {["Student", "Level", "Marks"].map((h) => (
                  <th key={h} className={TH}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {movers.map((x) => (
                <tr key={x.uid} className="border-b border-border/25">
                  <td className="px-3 py-2 text-sm text-text-primary">
                    {x.name}
                    <FromTest mover={x} m={m} />
                  </td>
                  <td className={TD}>{x.from.level} → {x.to.level}</td>
                  <td className={TD}>{marks(x.from.marks)} → {marks(x.to.marks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

function StayedSection({ m }: { m: LevelMovement }) {
  if (m.stayed.length === 0) return null;
  return (
    <SectionCard title="Stayed at the same level" subtitle="Biggest gain in marks first.">
      <div className="space-y-2">
        {m.stayed.map((g) => (
          <details key={g.level} className="rounded-lg border border-border">
            <summary className="cursor-pointer px-3 min-h-[44px] flex items-center text-sm font-bold text-text-primary hover:bg-hover-bg">
              Stayed at {g.level} ({g.students.length})
            </summary>
            <div className="overflow-x-auto px-1 pb-2">
              <table className="w-full">
                <thead>
                  <tr className="border-b-2 border-border-accent">
                    {["Student", "Marks", "Change"].map((h) => (
                      <th key={h} className={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {g.students.map((x) => (
                    <tr key={x.uid} className="border-b border-border/25">
                      <td className="px-3 py-2 text-sm text-text-primary">
                        {x.name}
                        <FromTest mover={x} m={m} />
                      </td>
                      <td className={TD}>{marks(x.from.marks)} → {marks(x.to.marks)}</td>
                      <td className={TD}>{changeText(x.change)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </div>
    </SectionCard>
  );
}

function Movement({ m }: { m: LevelMovement }) {
  const max = m.test.max;
  return (
    <div className="space-y-6">
      <LevelCards m={m} />
      <p className="text-xs text-text-secondary">
        Each student is compared with their own previous full test
        {m.previous ? ` (usually ${m.previous.name}; marked where it is an earlier one)` : ""}.
        {max ? ` Marks are out of ${max}.` : ""}
        {m.firstTest.length > 0 &&
          ` ${m.firstTest.join(", ")} sat their first full test, so ${m.firstTest.length > 1 ? "are" : "is"} not in these lists.`}
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <MoverTable title="Moved up" movers={m.movedUp} m={m} />
        <MoverTable title="Moved down" movers={m.movedDown} m={m} />
      </div>
      <StayedSection m={m} />
    </div>
  );
}

interface Props {
  schoolUdise: string;
  grade: number;
  sessionId: string;
  program?: string;
  stream?: string;
  /** The test's own grade, so the history holds the same grade's tests. */
  testGrade: number | null;
}

/** Academic Levels: the warehouse's per-test levels for this test, and who moved since their last test. */
export default function AcademicLevelsTab({ program, ...rest }: Props) {
  if (!program) {
    return <p className="text-sm text-text-muted">Choose a program to see Academic Levels.</p>;
  }
  return <AcademicLevels program={program} {...rest} />;
}

function AcademicLevels({ schoolUdise, grade, sessionId, program, stream, testGrade }: Props & { program: string }) {
  const state = useJsonFetch<ScoreJourneyData>(
    `/api/quiz-analytics/${schoolUdise}/student-support?${journeyQuery(grade, program, stream, testGrade ?? undefined)}`,
    "Failed to fetch academic levels",
  );
  return (
    <Fetched state={state} loading="Loading academic levels...">
      {(journey) => {
        const m = levelMovement(journey, sessionId);
        return m ? (
          <Movement m={m} />
        ) : (
          <p className="text-sm text-text-muted">
            Academic levels are not available for this test. They are set for JEE, NEET, CA Foundation and CLAT tests.
          </p>
        );
      }}
    </Fetched>
  );
}
