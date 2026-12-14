"use client";

// The `/admin/nvs-exams` screen (#613, PRD §7): every NVS Exam of the year,
// hidden ones included, in list order, with its registration dates, status,
// *In To record* switch and visibility, and the summary counts above them.
// Window state and effective *In To record* come from the server for its IST
// `today` (`GET /api/admin/nvs-exams`); the screen only counts and words them.
import { useCallback, useEffect, useRef, useState } from "react";

import { formatShortExamDate } from "@/components/exam-data/exam-dates";
import { Badge, Button, Card } from "@/components/ui";
import type { NvsExamAdminExam, NvsExamAdminResponse } from "@/types/exam-data";

/** Effective *In To record* as the screen shows it: a hidden exam's switch is always off. */
const isOn = (exam: NvsExamAdminExam) => exam.visible && exam.inToRecord;

type LoadState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: NvsExamAdminResponse };

function useNvsExams() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  // Only the latest request may set state, and none after unmount.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const response = await fetch("/api/admin/nvs-exams", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as NvsExamAdminResponse;
      if (request === latestRequest.current) setState({ status: "loaded", data });
    } catch {
      if (request === latestRequest.current) setState({ status: "failed" });
    }
  }, []);

  useEffect(() => {
    const requests = latestRequest;
    void load();
    return () => {
      requests.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  return { state, retry };
}

/**
 * The summary: how many exams are in each window state (every exam, hidden
 * included, falls in exactly one) and how many are effectively *In To record*.
 */
function Summary({ exams }: { exams: NvsExamAdminExam[] }) {
  const count = (state: NvsExamAdminExam["windowState"]) => exams.filter((exam) => exam.windowState === state).length;
  const stats = [
    { label: "Open now", value: count("open") },
    { label: "Opening soon", value: count("opening_soon") },
    { label: "Closed", value: count("closed") },
    { label: "Dates not set", value: count("dates_not_set") },
    { label: "In To record", value: exams.filter(isOn).length },
  ];
  return (
    <section aria-label="Summary">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(({ label, value }) => (
          <Card key={label} elevation="sm" className="flex flex-col-reverse gap-1 p-4">
            <dt className="text-xs font-medium text-text-muted">{label}</dt>
            <dd className="font-mono text-2xl font-bold text-text-primary">{value}</dd>
          </Card>
        ))}
      </dl>
    </section>
  );
}

/** The registration status for today: `Open now · closes 28 Nov`, `Opening soon · 10 Dec`, `Closed · 18 Nov` or `Dates not set`. */
function registrationStatus({ windowState, opensOn, closesOn }: NvsExamAdminExam): string {
  if (windowState === "dates_not_set" || opensOn == null || closesOn == null) return "Dates not set";
  if (windowState === "opening_soon") return `Opening soon · ${formatShortExamDate(opensOn)}`;
  if (windowState === "open") return `Open now · closes ${formatShortExamDate(closesOn)}`;
  return `Closed · ${formatShortExamDate(closesOn)}`;
}

/**
 * What the *In To record* switch says beside it: before opening it turns on by
 * itself; without both dates it waits for them; on after closing, a reminder
 * to turn it off. Otherwise nothing.
 */
function switchNote(exam: NvsExamAdminExam): string | null {
  if (exam.windowState === "dates_not_set") return "Set dates first; turns on when registration opens";
  if (exam.windowState === "opening_soon" && exam.opensOn != null)
    return `Turns on by itself ${formatShortExamDate(exam.opensOn)}`;
  if (exam.windowState === "closed" && isOn(exam)) return "Turn off when collection is done";
  return null;
}

const CELL = "px-3 py-2 align-middle";
const DATE_INPUT =
  "rounded-md border border-border bg-bg-card px-2 py-1 font-mono text-xs text-text-primary disabled:cursor-not-allowed disabled:bg-bg";

/** A hidden exam's row is greyed out, all but its Visible to schools cell. */
function ExamRow({ exam }: { exam: NvsExamAdminExam }) {
  const note = switchNote(exam);
  const on = isOn(exam);
  const cell = exam.visible ? CELL : `${CELL} opacity-50`;
  return (
    <tr className="border-t border-border">
      <th scope="row" className={`${cell} text-left font-medium text-text-primary`}>
        {exam.name}
      </th>
      <td className={cell}>
        {exam.examPreparingFor ? (
          <Badge variant="info">{exam.examPreparingFor}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        )}
      </td>
      <td className={cell}>
        <input
          type="date"
          aria-label={`Opens for ${exam.name}`}
          value={exam.opensOn ?? ""}
          readOnly
          disabled
          className={DATE_INPUT}
        />
      </td>
      <td className={cell}>
        <input
          type="date"
          aria-label={`Closes for ${exam.name}`}
          value={exam.closesOn ?? ""}
          readOnly
          disabled
          className={DATE_INPUT}
        />
      </td>
      <td className={`${cell} whitespace-nowrap text-text-secondary`}>{registrationStatus(exam)}</td>
      <td className={cell}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={`In To record for ${exam.name}`}
            disabled
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-not-allowed items-center rounded-full ${
              on ? "bg-success" : "bg-border"
            }`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-4 w-4 rounded-full bg-bg-card shadow transition-transform ${
                on ? "translate-x-4" : "translate-x-0.5"
              }`}
            />
          </button>
          {note && <span className="text-xs text-text-muted">{note}</span>}
        </div>
      </td>
      <td className={CELL}>
        <div className="flex items-center gap-2">
          <span className="text-text-primary">{exam.visible ? "Visible" : "Hidden"}</span>
          <Button variant="secondary" size="sm" disabled>
            {exam.visible ? "Hide" : "Make visible"}
          </Button>
        </div>
      </td>
    </tr>
  );
}

/**
 * `readOnly`: the viewer is a read-only admin, who sees every value and can
 * change nothing. For now every control is display-only for every admin.
 */
export default function NvsExamsAdmin({ readOnly }: { readOnly: boolean }) {
  const { state, retry } = useNvsExams();

  if (state.status === "loading") {
    return <p className="py-8 text-center text-sm text-text-muted">Loading NVS Exams…</p>;
  }

  if (state.status === "failed") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-danger bg-danger-bg p-4">
        <p className="text-sm text-text-primary">Couldn&apos;t load NVS Exams. Please try again.</p>
        <Button variant="secondary" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }

  const { exams } = state.data;
  return (
    <div className="space-y-6">
      {readOnly && (
        <p className="text-sm text-text-muted">View only: you can see every NVS Exam but not change them.</p>
      )}
      <Summary exams={exams} />
      {exams.length === 0 ? (
        <Card elevation="sm" className="p-8 text-center text-sm text-text-muted">
          No NVS Exams on this year&apos;s list yet.
        </Card>
      ) : (
        <Card elevation="sm" className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="bg-bg text-left text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th scope="col" className="px-3 py-2">
                  Exam
                </th>
                <th scope="col" className="px-3 py-2">
                  Exam Preparing For
                </th>
                <th scope="col" className="px-3 py-2">
                  Opens
                </th>
                <th scope="col" className="px-3 py-2">
                  Closes
                </th>
                <th scope="col" className="px-3 py-2">
                  Registration
                </th>
                <th scope="col" className="px-3 py-2">
                  In To record
                </th>
                <th scope="col" className="px-3 py-2">
                  Visible to schools
                </th>
              </tr>
            </thead>
            <tbody>
              {exams.map((exam) => (
                <ExamRow key={exam.id} exam={exam} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
