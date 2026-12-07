"use client";

import { Modal } from "@/components/ui/Modal";
import { useJsonFetch } from "../chapter-report/useJsonFetch";
import { PerformanceNotice } from "../PerformanceStates";
import { LevelChip } from "./chips";
import type { CutoffRow } from "@/types/student-support";

interface Props {
  schoolUdise: string;
  grade: number;
  program: string;
  onClose: () => void;
}

// One table per exam: its stream in the cutoff table, paper total and levels.
const EXAMS = [
  { stream: "engineering", exam: "JEE Main", outOf: 300, levels: ["M1", "M2", "M3"] },
  { stream: "medical", exam: "NEET", outOf: 720, levels: ["B1", "B2", "B3"] },
];

const ALL_PWD = "All PwD";
const CATEGORY_ORDER = ["Gen", "Gen-EWS", "OBC", "SC", "ST", "PWD-Gen", "PWD-EWS", "PWD-OBC", "PWD-SC", "PWD-ST", ALL_PWD];
const categoryRank = (c: string) => (CATEGORY_ORDER.includes(c) ? CATEGORY_ORDER.indexOf(c) : CATEGORY_ORDER.length);

const isPwd = (c: string) => c.toUpperCase().startsWith("PWD");

/** Folds the PwD categories into one "All PwD" row when they share the same
 *  cutoffs at every level; if any differs, they stay as separate rows. */
function mergePwd(rows: CutoffRow[]): CutoffRow[] {
  const pwd = rows.filter((r) => isPwd(r.category));
  const categories = new Set(pwd.map((r) => r.category));
  if (categories.size < 2) return rows;
  const levels = new Map<string, Set<number>>();
  for (const r of pwd) levels.set(r.level, (levels.get(r.level) ?? new Set()).add(r.marks));
  const same = [...levels.values()].every((m) => m.size === 1) &&
    [...categories].every((c) => new Set(pwd.filter((r) => r.category === c).map((r) => r.level)).size === levels.size);
  if (!same) return rows;
  const merged = [...levels].map(([level, marks]) => ({ ...pwd[0], category: ALL_PWD, level, marks: [...marks][0] }));
  return [...rows.filter((r) => !isPwd(r.category)), ...merged];
}

function ExamTable({ exam, rows: allRows }: { exam: (typeof EXAMS)[number]; rows: CutoffRow[] }) {
  const rows = mergePwd(allRows);
  const [top, mid, low] = exam.levels;
  const cut = new Map(rows.map((r) => [`${r.category}|${r.level}`, r.marks]));
  const categories = [...new Set(rows.map((r) => r.category))].sort(
    (a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b)
  );
  if (!categories.length) return null;
  return (
    <div className="space-y-2">
      <h5 className="text-sm font-bold">
        {exam.exam} <span className="font-normal text-text-muted">· marks out of {exam.outOf} · {rows[0].year} cutoffs</span>
      </h5>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-bg-card-alt text-left text-[11.5px] uppercase tracking-wide text-text-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Category</th>
              {exam.levels.map((l) => (
                <th key={l} className="px-3 py-2 font-semibold">
                  <LevelChip level={l} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => {
              const hi = cut.get(`${c}|${top}`);
              const md = cut.get(`${c}|${mid}`);
              return (
                <tr key={c} className="border-t border-border tabular-nums">
                  <td className="px-3 py-1.5 font-semibold">{c}</td>
                  <td className="px-3 py-1.5">{hi !== undefined ? `${hi}+` : "—"}</td>
                  <td className="px-3 py-1.5">{md !== undefined && hi !== undefined ? `${md}–${hi - 1}` : "—"}</td>
                  <td className="px-3 py-1.5">{md !== undefined ? `below ${md}` : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-text-muted">
        <b>{top}</b>: at or above the {top} cutoff · <b>{mid}</b>: at or above the {mid} cutoff, below {top} ·{" "}
        <b>{low}</b>: below the {mid} cutoff (a test&apos;s &ldquo;Not Qualified&rdquo; counts as {low}).
      </p>
    </div>
  );
}

/** The AL score table: the marks on a JEE Main or NEET paper that place a
 *  student of each category at each level. */
export default function AlScoreTable({ schoolUdise, grade, program, onClose }: Props) {
  const state = useJsonFetch<{ cutoffs: CutoffRow[] }>(
    `/api/quiz-analytics/${schoolUdise}/student-support/cutoffs?${new URLSearchParams({ grade: String(grade), program })}`,
    "Failed to load the AL score table"
  );
  return (
    <Modal open onClose={onClose}>
      <div className="max-h-[85vh] max-w-xl space-y-4 overflow-y-auto rounded-xl bg-bg-card p-5 text-sm">
        <h4 className="text-base font-bold">AL score table</h4>
        <p className="text-text-muted">
          A test&apos;s AL comes from the student&apos;s marks on that paper against their category&apos;s cutoffs.
        </p>
        {state.status === "loading" && <PerformanceNotice>Loading…</PerformanceNotice>}
        {state.status === "error" && <PerformanceNotice>{state.message}</PerformanceNotice>}
        {state.status === "ready" &&
          EXAMS.map((e) => (
            <ExamTable key={e.exam} exam={e} rows={state.data.cutoffs.filter((r) => r.stream === e.stream)} />
          ))}
        <div className="text-right">
          <button type="button" onClick={onClose} className="rounded border border-border px-3 py-1 text-sm">
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
