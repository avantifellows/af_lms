// Server-side client for the Reporting engine's combined-report job API.
// Mirrors the db-service-documents.ts pattern: a shared service key in an env
// var, never exposed to the browser. The user is authorized for the school by
// the calling API route (authorizeSchoolAccess); reporting trusts this key.
// Wire contract: reporting/docs/combined-reports-contract.md.

import { CURRENT_ACADEMIC_YEAR } from "./constants";
import type { CumulativeStudent } from "./cumulative-report";
import type { CumulativeDesign, CumulativeReportJob, CumulativeTest } from "@/types/cumulative-report";

export interface ReportStudentRef {
  user_id?: string | null;
  student_id?: string | null;
  apaar_id?: string | null;
}

export interface SchoolRef {
  udise?: string | null;
  code?: string | null;
  name?: string | null;
}

export interface CombinedReportJob {
  job_id: string;
  session_id: string;
  school_code: string;
  test_name: string | null;
  status: "queued" | "started" | "processing" | "done" | "errored";
  student_count: number | null;
  matched_count: number | null;
  missing_count: number | null;
  error: string | null;
  download_url: string | null;
  created_at: string;
  updated_at: string;
  retry_count: number;
}

export class ReportingServiceError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = "ReportingServiceError";
    this.status = status;
    this.body = body;
  }
}

function reportingUrl(): string {
  const url = process.env.REPORTING_SERVICE_URL;
  if (!url) throw new Error("REPORTING_SERVICE_URL is not set");
  return url.replace(/\/$/, "");
}

function serviceKey(): string {
  const key = process.env.REPORTING_SERVICE_API_KEY;
  if (!key) throw new Error("REPORTING_SERVICE_API_KEY is not set");
  return key;
}

function headers(): HeadersInit {
  return {
    "X-Api-Key": serviceKey(),
    "Content-Type": "application/json",
    accept: "application/json",
  };
}

async function parseOrThrow(res: Response, action: string) {
  if (!res.ok) {
    const body = await res.text();
    throw new ReportingServiceError(
      `Reporting service ${action} failed (${res.status})`,
      res.status,
      body,
    );
  }
  return res.json();
}

export async function submitCombinedReport(input: {
  sessionId: string;
  school: SchoolRef;
  students: ReportStudentRef[];
  testName?: string | null;
  requestedBy?: string | null;
}): Promise<{ job_id: string; status: string }> {
  const res = await fetch(`${reportingUrl()}/reports/combined`, {
    method: "POST",
    headers: headers(),
    cache: "no-store",
    body: JSON.stringify({
      session_id: input.sessionId,
      school: input.school,
      students: input.students,
      test_name: input.testName ?? null,
      requested_by: input.requestedBy ?? null,
    }),
  });
  return parseOrThrow(res, "submit");
}

export async function getCombinedReportJob(
  jobId: string,
): Promise<CombinedReportJob> {
  const res = await fetch(
    `${reportingUrl()}/reports/combined/${encodeURIComponent(jobId)}`,
    { method: "GET", headers: headers(), cache: "no-store" },
  );
  return parseOrThrow(res, "status");
}

export async function listCombinedReportJobs(
  sessionId: string,
  schoolCode: string,
): Promise<CombinedReportJob[]> {
  const url =
    `${reportingUrl()}/reports/combined` +
    `?session_id=${encodeURIComponent(sessionId)}` +
    `&school_code=${encodeURIComponent(schoolCode)}`;
  const res = await fetch(url, {
    method: "GET",
    headers: headers(),
    cache: "no-store",
  });
  const data = await parseOrThrow(res, "list");
  return data.jobs ?? [];
}

export async function retryCombinedReportJob(
  jobId: string,
): Promise<CombinedReportJob> {
  const res = await fetch(
    `${reportingUrl()}/reports/combined/${encodeURIComponent(jobId)}/retry`,
    { method: "POST", headers: headers(), cache: "no-store" },
  );
  return parseOrThrow(res, "retry");
}

// --- Cumulative student report: the same job API under /reports/cumulative ---

export interface CumulativeScope {
  schoolCode: string;
  program: string;
  grade: number;
  design: CumulativeDesign;
}

async function cumulativeRequest(path: string, action: string, init: RequestInit = {}) {
  const res = await fetch(`${reportingUrl()}/reports/cumulative${path}`, {
    method: "GET",
    ...init,
    headers: headers(),
    cache: "no-store",
  });
  return parseOrThrow(res, action);
}

const cumulativeJobPath = (jobId: string) => `/${encodeURIComponent(jobId)}`;

export async function submitCumulativeReport(
  scope: CumulativeScope,
  input: {
    school: SchoolRef;
    tests: CumulativeTest[];
    chapterScope: string;
    students: CumulativeStudent[];
    requestedBy: string | null;
  },
): Promise<{ job_id: string; status: string }> {
  return cumulativeRequest("", "cumulative submit", {
    method: "POST",
    body: JSON.stringify({
      anchor_session_id: input.tests.at(-1)?.session_ids.at(-1) ?? null,
      tests: input.tests,
      design: scope.design,
      grade: scope.grade,
      program: scope.program,
      academic_year: CURRENT_ACADEMIC_YEAR,
      chapter_scope: input.chapterScope,
      school: input.school,
      students: input.students,
      requested_by: input.requestedBy,
    }),
  });
}

/**
 * Newest first. Listed by cohort, not by session: the report spans many tests,
 * and two programs can share a School and a session. This academic year's only,
 * so a new grade 12 never sees the last one's PDF. Null while the engine has
 * no cumulative endpoint yet (404), so this app can be deployed before it.
 */
export async function listCumulativeReportJobs(scope: CumulativeScope): Promise<CumulativeReportJob[] | null> {
  const params = new URLSearchParams({
    school_code: scope.schoolCode,
    program: scope.program,
    grade: String(scope.grade),
    design: scope.design,
    academic_year: CURRENT_ACADEMIC_YEAR,
  });
  try {
    const data = await cumulativeRequest(`?${params}`, "cumulative list");
    return data.jobs ?? [];
  } catch (error) {
    if (error instanceof ReportingServiceError && error.status === 404) return null;
    throw error;
  }
}

export async function getCumulativeReportJob(jobId: string): Promise<CumulativeReportJob> {
  return cumulativeRequest(cumulativeJobPath(jobId), "cumulative status");
}

export async function retryCumulativeReportJob(jobId: string): Promise<CumulativeReportJob> {
  return cumulativeRequest(`${cumulativeJobPath(jobId)}/retry`, "cumulative retry", { method: "POST" });
}
