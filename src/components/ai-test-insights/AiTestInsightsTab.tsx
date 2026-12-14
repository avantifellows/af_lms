"use client";

// The School and Centre page's AI Test Insights Tab (#550, physical centres
// only). The roster page passes only the School code and, on a Centre page,
// the centre id; the tab loads its own list when shown. A failed load shows an
// error with Retry, never an empty list.
import Link from "next/link";
import { useId, useState } from "react";

import { Card, Input, Select } from "@/components/ui";
import { RetryAlert } from "@/components/ui/RetryAlert";
import TestInsightsTutorial from "@/components/ai-test-insights/TestInsightsTutorial";
import { useFetchWithRetry } from "@/hooks/use-fetch-with-retry";
import {
  aiTestInsightsListUrl,
  aiTestInsightsStudentPageUrl,
  formatInsightSessionDate,
  type AiTestInsightsListResponse,
  type AiTestInsightsStudent,
} from "@/lib/ai-test-insights-shared";

type LoadState = { status: "failed" } | { status: "loaded"; students: AiTestInsightsStudent[] };

async function readList(response: Response): Promise<LoadState> {
  const body = (await response.json().catch(() => null)) as Partial<AiTestInsightsListResponse> | null;
  return response.ok && Array.isArray(body?.students) ? { status: "loaded", students: body.students } : { status: "failed" };
}

function StudentTable({ students, centreId }: { students: AiTestInsightsStudent[]; centreId?: number }) {
  return (
    <div className="hidden overflow-x-auto rounded-lg border border-border sm:block">
      <table aria-label="Test Insights students" className="min-w-full text-sm">
        <thead className="border-b-2 border-border-accent bg-bg-card-alt">
          <tr>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Student
            </th>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Grade
            </th>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Insight Sessions completed
            </th>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Test Insights generated
            </th>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Last Insight Session
            </th>
            <th scope="col" className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wider text-text-muted">
              Open
            </th>
          </tr>
        </thead>
        <tbody className="bg-bg-card">
          {students.map((student) => (
            <tr
              key={student.studentId}
              className="border-b border-border/40 transition-colors last:border-0 hover:bg-hover-bg"
            >
              <td className="px-4 py-3">
                <div className="font-medium text-text-primary">{student.name}</div>
                <div className="font-mono text-xs text-text-secondary">{student.studentCode ?? "—"}</div>
              </td>
              <td className="px-4 py-3 font-mono tabular-nums text-text-secondary">{student.grade}</td>
              <td className="px-4 py-3 font-mono tabular-nums text-text-secondary">
                {student.insightSessionsCompleted}
              </td>
              <td className="px-4 py-3 font-mono tabular-nums text-text-secondary">{student.testInsightsGenerated}</td>
              <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-text-secondary">
                {formatInsightSessionDate(student.lastInsightSessionDate) || "—"}
              </td>
              <td className="px-4 py-1.5">
                <Link
                  href={aiTestInsightsStudentPageUrl(student.studentId, centreId)}
                  aria-label={`Open ${student.name}`}
                  className="inline-flex min-h-[44px] items-center font-bold text-accent hover:text-accent-hover hover:underline"
                >
                  Open
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The same Student rows as compact cards for phone screens. */
function StudentCards({ students, centreId }: { students: AiTestInsightsStudent[]; centreId?: number }) {
  return (
    <ul aria-label="Test Insights students" className="divide-y divide-border sm:hidden">
      {students.map((student) => (
        <li key={student.studentId} className="py-3 first:pt-1 last:pb-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="break-words text-sm font-medium text-text-primary">{student.name}</div>
              <div className="font-mono text-xs text-text-secondary">{student.studentCode ?? "—"}</div>
            </div>
            <Link
              href={aiTestInsightsStudentPageUrl(student.studentId, centreId)}
              aria-label={`Open ${student.name}`}
              className="inline-flex min-h-[44px] shrink-0 items-center px-1 text-sm font-bold text-accent hover:text-accent-hover hover:underline"
            >
              Open
            </Link>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2">
            <div className="min-w-0">
              <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">Grade</dt>
              <dd className="mt-0.5 font-mono text-sm tabular-nums text-text-primary">{student.grade}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">Last Insight Session</dt>
              <dd className="mt-0.5 whitespace-nowrap font-mono text-sm tabular-nums text-text-primary">
                {formatInsightSessionDate(student.lastInsightSessionDate) || "—"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">Insight Sessions completed</dt>
              <dd className="mt-0.5 font-mono text-sm tabular-nums text-text-primary">
                {student.insightSessionsCompleted}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-bold uppercase tracking-wide text-text-muted">Test Insights generated</dt>
              <dd className="mt-0.5 font-mono text-sm tabular-nums text-text-primary">
                {student.testInsightsGenerated}
              </dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

type GradeFilter = "all" | "11" | "12";

/** Search and filter the loaded list in the browser; no new request. */
function StudentList({ students, centreId }: { students: AiTestInsightsStudent[]; centreId?: number }) {
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState<GradeFilter>("all");
  const gradeId = useId();

  if (students.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-text-muted">
        No JEE Students in Grade 11 or 12 are listed here.
      </p>
    );
  }

  const needle = search.trim().toLowerCase();
  const shown = students.filter(
    (student) =>
      (grade === "all" || String(student.grade) === grade) &&
      (!needle ||
        student.name.toLowerCase().includes(needle) ||
        (student.studentCode ?? "").toLowerCase().includes(needle)),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          type="search"
          aria-label="Search by name or Student ID"
          placeholder="Search by name or Student ID"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="sm:max-w-xs"
        />
        <div className="flex items-center gap-2">
          <label
            htmlFor={gradeId}
            className="whitespace-nowrap text-xs font-bold uppercase tracking-wide text-text-muted"
          >
            Grade
          </label>
          <Select
            id={gradeId}
            value={grade}
            onChange={(event) => setGrade(event.target.value as GradeFilter)}
            className="min-w-0 flex-1 sm:w-32 sm:flex-none"
          >
            <option value="all">All</option>
            <option value="11">11</option>
            <option value="12">12</option>
          </Select>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-text-muted">No Students match your search.</p>
      ) : (
        <>
          <StudentCards students={shown} centreId={centreId} />
          <StudentTable students={shown} centreId={centreId} />
        </>
      )}
    </div>
  );
}

export default function AiTestInsightsTab({
  schoolCode,
  centreId,
}: {
  schoolCode: string;
  /** Set on a Centre page: the list narrows to that centre. */
  centreId?: number;
}) {
  // Reads the list once, and again on each Retry; an unmount or a newer read drops an older answer.
  const { state, retry } = useFetchWithRetry(aiTestInsightsListUrl(schoolCode, centreId), readList);

  let body;
  if (state.status === "loading") {
    body = <p className="py-8 text-center text-sm text-text-muted">Loading Test Insights…</p>;
  } else if (state.status === "failed") {
    body = <RetryAlert onRetry={retry}>Couldn&apos;t load Test Insights. Please try again.</RetryAlert>;
  } else {
    body = (
      <Card elevation="sm" className="p-4">
        <StudentList students={state.students} centreId={centreId} />
      </Card>
    );
  }

  // The tutorial stays reachable while the list loads or after it fails.
  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <TestInsightsTutorial />
      </div>
      {body}
    </div>
  );
}
