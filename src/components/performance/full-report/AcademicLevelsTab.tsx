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
        <p className="text-sm text-text-muted">No students {title.toLowerCase()}.</p>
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

function Chevron() {
  return (
    <span aria-hidden className="inline-block w-3 text-sm text-text-secondary transition-transform group-open:rotate-90">
      ▸
    </span>
  );
}

/** "3 students sat their first full test", the names behind it. */
function FirstTest({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const count = names.length === 1 ? "1 student" : `${names.length} students`;
  return (
    <details className="group text-xs text-text-secondary">
      <summary className="cursor-pointer inline-flex items-center gap-2 min-h-[44px]">
        <Chevron />
        {count} sat their first full test, so {names.length === 1 ? "is" : "are"} not in these lists.
      </summary>
      <p className="pb-2 pl-5">{names.join(", ")}</p>
    </details>
  );
}

function StayedSection({ m }: { m: LevelMovement }) {
  if (m.stayed.length === 0) return null;
  return (
    <SectionCard title="Stayed at the same level" subtitle="Biggest gain in marks first.">
      <div className="space-y-2">
        {m.stayed.map((g) => (
          <details key={g.level} className="group rounded-lg border border-border">
            <summary className="cursor-pointer px-3 min-h-[44px] flex items-center gap-2 text-sm font-bold text-text-primary hover:bg-hover-bg">
              <Chevron />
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

/** "41 of 45 students who appeared have a level": the level counts come from
 *  the grade's current roster and the warehouse's levels, "appeared" (the test
 *  card's) from everyone who submitted. The gap is mostly students who have
 *  left, but also a level not in yet or a student's own retest. */
function LevelledOf({ m, appeared }: { m: LevelMovement; appeared?: number }) {
  if (appeared == null) return null;
  const current = m.history[m.history.length - 1].counts;
  const levelled = m.levels.reduce((n, level) => n + (current[level] ?? 0), 0);
  if (levelled >= appeared) return null;
  const rest = appeared - levelled;
  return (
    <p className="text-sm text-text-secondary">
      {levelled} of {appeared} students who appeared have a level here. The other {rest}{" "}
      {rest === 1 ? "has" : "have"} no level on this test: for example, they have left the
      grade, or the level isn&apos;t in yet.
    </p>
  );
}

function Movement({ m, appeared }: { m: LevelMovement; appeared?: number }) {
  const max = m.test.max;
  return (
    <div className="space-y-6">
      <LevelCards m={m} />
      <LevelledOf m={m} appeared={appeared} />
      <p className="text-xs text-text-secondary">
        Each student is compared with their own previous full test
        {m.previous ? ` (usually ${m.previous.name}; marked where it is an earlier one)` : ""}.
        {max ? ` Marks are out of ${max}.` : ""}
      </p>
      <FirstTest names={m.firstTest} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <MoverTable title="Moved up" movers={m.movedUp} m={m} />
        <MoverTable title="Moved down" movers={m.movedDown} m={m} />
      </div>
      <StayedSection m={m} />
    </div>
  );
}

const LEVELLED_STREAMS = ["engineering", "medical", "ca", "clat"];

/** Why a test has no Academic Levels: not in the grade's Score journey, a
 *  retest, a stream without levels of its own, or no level in yet. */
function notLevelled(journey: ScoreJourneyData, sessionId: string): string {
  const test = journey.tests.find((t) => t.sessionId === sessionId);
  if (!test) {
    return "Academic levels are not available for this test. They are shown for this year's JEE, NEET, CA Foundation and CLAT full tests that at least 20% of a stream's students sat, not JEE Advanced.";
  }
  if (test.retest) return "This is a retest, so it has no Academic Levels of its own. See the first sitting.";
  const stream = (test.stream ?? "").trim().toLowerCase();
  if (stream && !LEVELLED_STREAMS.includes(stream)) {
    return "Academic levels are not available for this test. They are set for JEE, NEET, CA Foundation and CLAT tests.";
  }
  return "No student has an academic level on this test yet.";
}

interface Props {
  schoolUdise: string;
  grade: number;
  sessionId: string;
  program?: string;
  stream?: string;
}

/** Academic Levels: the warehouse's per-test levels for this test, and who moved since their last test. */
export default function AcademicLevelsTab({ program, ...rest }: Props) {
  if (!program) {
    return <p className="text-sm text-text-muted">Choose a program to see Academic Levels.</p>;
  }
  return <AcademicLevels program={program} {...rest} />;
}

function AcademicLevels({ schoolUdise, grade, sessionId, program, stream }: Props & { program: string }) {
  // The session, so the server reads the journey for its test's grade: the
  // history then holds the same grade's tests.
  const query = journeyQuery(grade, program, stream);
  query.set("sessionId", sessionId);
  const state = useJsonFetch<ScoreJourneyData>(
    `/api/quiz-analytics/${schoolUdise}/student-support?${query}`,
    "Failed to fetch academic levels",
  );
  return (
    <Fetched state={state} loading="Loading academic levels...">
      {(journey) => {
        const m = levelMovement(journey, sessionId, program);
        if (m) return <Movement m={m} appeared={journey.appeared} />;
        return <p className="text-sm text-text-muted">{notLevelled(journey, sessionId)}</p>;
      }}
    </Fetched>
  );
}
