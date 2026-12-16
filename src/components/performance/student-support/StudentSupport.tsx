"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import AlScoreTable from "./AlScoreTable";
import CumulativeReportCard from "./CumulativeReportCard";
import ScoreJourney from "./ScoreJourney";
import StudentReport from "./StudentReport";

interface Props {
  schoolUdise: string;
  grade: number;
  program: string;
  stream?: string;
  testGrade?: number;
}

// The "?" help, one term and its explanation per line.
const HELP: [string, React.ReactNode][] = [
  ["Test grade", <>filters the test columns (Latest AL, questions to next AL, score graph, per-test columns). Mode AL, Predicted AL and AL status are the student&apos;s overall values.</>],
  ["Mode AL", <>the most frequent level in the student&apos;s last 3 full tests (JEE Advanced papers excluded; a tie goes to the lower level). Retests count as tests.</>],
  ["Stream", <>a student sees only their own stream&apos;s tests (JEE or NEET); one with no stream recorded is read as engineering.</>],
  [
    "Predicted AL",
    <>
      from grade-10 Maths and Science marks; below 65 in either is M3. It is for JEE Main only, so it is blank for every
      medical (NEET) student. It is also blank wherever grade-10 marks are missing, which today includes every
      engineering student in several physical-centre programs. With no Predicted AL, AL status is blank too.
    </>,
  ],
  ["AL status", <>Mode AL better than Predicted AL is <i>Improving</i>, worse is <i>Sliding</i>, equal is <i>Same</i>.</>],
  ["Latest AL", <>the level on the student&apos;s newest full test that has one, retests skipped.</>],
  [
    "Questions to next AL",
    <>extra correct answers (+4 each) the marks on that latest test need to reach the cutoff of the level above the Latest AL, for the student&apos;s category. <i>Top</i> when already at M1 / B1. The cutoffs are in the <i>AL score table</i>.</>,
  ],
  [
    "Score graph",
    <>score % on every levelled test (JEE Main or NEET), oldest to newest, retests skipped. Its colour is the direction over the last 5 tests: green <i>Improving</i>, red <i>Declining</i>, grey <i>Same</i> (less than a quarter of a point per test either way).</>,
  ],
  [
    "Test columns",
    <>newest first, marks (<i>AB</i> when absent) and the level on that test. The student&apos;s latest test shows ▲ / ▼ / ▬ and the change in score % (percentage points) since their previous test of the same exam, skipping retests and tests with no level. The <i>Subject</i> filter switches these columns to one subject&apos;s marks (out of that subject&apos;s marks); level and change are for the whole paper, so they show on <i>Overall</i> only. A section whose papers don&apos;t have the subject (Maths in NEET papers) keeps showing overall.</>,
  ],
  [
    "Which tests are listed",
    <>tests dated this academic year (from 1 April) that at least 20% of the students who sat that stream&apos;s tests sat; a student&apos;s report has no date limit: every full test, of any year, that 20% of the students sat or they sat themselves, newest first, under the exam chosen above (its header, Mode AL and score graph stay this year&apos;s).</>,
  ],
  [
    "Retests",
    <>a test the student sits again under the same name. Their second sitting is marked <i>R</i> (a column is marked <i>Retest</i> when every sitting in it is one). Retests are shown but not counted in Latest AL, the score graph, the change or the chapter competency map.</>,
  ],
  [
    "Chapter competency",
    <>every full test and chapter test of the student&apos;s exams (JEE Main and Advanced, or NEET) they sat since 1 April of last academic year, so grade 12 keeps grade-11 tests; retests, baselines and dummy tests left out. Questions count under their chapter in this year&apos;s chapter mapping; an older question without its own tag counts under the chapter the old CMS gave it, matched to this year&apos;s chapters. Topic-level mapping may be incomplete.</>,
  ],
  ["Chapter flags", <>only for 4+ questions scoring below the pass mark: <i>C · Concept gap</i> when accuracy is under 60%; <i>S · Skipping</i> when attempt is under 70% or nothing was attempted. A chapter with under 4 questions (asked in tests the student sat, skipped ones included) is listed under <i>Too few questions</i>.</>],
  ["Rank in centre", <>among everyone at the School, grade and program who sat the test, including students who have since left.</>],
  ["Pass marks", <>score %: JEE Main 35, JEE Advanced 30, NEET Physics/Chemistry 50, Biology 75.</>],
];

/**
 * The cumulative report (Teacher View v2, #324): the Score journey for the grade,
 * and a student's report one click away. It replaced the per-test AL matrix,
 * which survives as its per-test columns. Physical centres only — the filters
 * never offer Cumulative to JNV NVS, and the API refuses NVS too.
 */
function StudentSupportView({ schoolUdise, grade, program, stream, testGrade }: Props) {
  const [student, setStudent] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [alTable, setAlTable] = useState(false);
  const scope = { schoolUdise, grade, program };
  // Where the Score journey was scrolled to when a report was opened.
  const journeyScroll = useRef(0);

  // A report opens at the top of the page; Back returns to the same place in the list.
  // The Score journey stays mounted (hidden) under the report, so its data,
  // filters and sort are still there and the page is the same height.
  // Only on opening or closing a report, never on first load (the view
  // remounts on a grade or program change and must not jump to the top).
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = student;
    if (student && !before) {
      // A report always opens at the top of the page.
      window.scrollTo({ top: 0 });
    } else if (!student && before) {
      window.scrollTo({ top: journeyScroll.current });
    }
  }, [student]);

  const openStudent = (uid: string) => {
    journeyScroll.current = window.scrollY;
    setStudent(uid);
  };

  return (
    <div className="space-y-3">
      <div hidden={student !== null} className="empty:hidden">
        <CumulativeReportCard {...scope} stream={stream} />
      </div>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold uppercase tracking-wide text-text-muted">
          {student ? "Student report" : "Score journey"}
        </h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAlTable(true)}
            className="h-7 rounded-full border border-border px-3 text-xs font-semibold text-text-muted hover:text-text-primary"
          >
            AL score table
          </button>
          <button
            type="button"
            onClick={() => setHelp(true)}
            aria-label="How these numbers are worked out"
            className="h-7 w-7 rounded-full border border-border text-sm font-bold text-text-muted hover:text-text-primary"
          >
            ?
          </button>
        </div>
      </div>

      {student && (
        // Keyed so a new student starts with a fresh report state.
        <StudentReport key={student} {...scope} uid={student} onBack={() => setStudent(null)} />
      )}
      <div hidden={student !== null}>
        <ScoreJourney {...scope} stream={stream} testGrade={testGrade} onOpenStudent={openStudent} />
      </div>

      <Modal open={help} onClose={() => setHelp(false)}>
        <div className="max-w-lg space-y-3 rounded-xl bg-bg-card p-5 text-sm">
          <h4 className="text-base font-bold">How these are worked out</h4>
          <ul className="list-disc space-y-1.5 pl-5">
            {HELP.map(([term, text]) => (
              <li key={term}>
                <b>{term}</b>: {text}
              </li>
            ))}
          </ul>
          <div className="text-right">
            <button type="button" onClick={() => setHelp(false)} className="rounded border border-border px-3 py-1 text-sm">
              Close
            </button>
          </div>
        </div>
      </Modal>

      {alTable && <AlScoreTable {...scope} onClose={() => setAlTable(false)} />}
    </div>
  );
}

/** Keyed by grade and program: a student open in one grade isn't in the
 *  next, so a change goes back to the Score journey. */
export default function StudentSupport(props: Props) {
  return <StudentSupportView key={`${props.grade}|${props.program}`} {...props} />;
}
