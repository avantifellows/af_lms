import { NextResponse } from "next/server";
import { authorizeSchoolAccess } from "@/lib/api-auth";
import { hidesNvs } from "@/lib/performance-program";
import { refuseOutsidePmuSession } from "@/lib/performance-session-pin";
import { refuseNvsCombinedReportSession } from "../../nvs-session-guard";
import {
  getCombinedReportJob,
  retryCombinedReportJob,
  ReportingServiceError,
} from "@/lib/reporting-service";

// POST /api/quiz-analytics/[udise]/combined-reports/[jobId]/retry
// Re-enqueue an errored job.
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ udise: string; jobId: string }> },
) {
  const { udise, jobId } = await params;
  // Same rule as generation: a retry re-enqueues work, so read-only callers 403.
  const auth = await authorizeSchoolAccess(udise, { requireEdit: true, feature: "performance" });
  if (!auth.authorized) return auth.response;

  try {
    // Confirm the job belongs to this school before retrying.
    const existing = await getCombinedReportJob(jobId);
    if (existing.school_code !== auth.school.code) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    // A PMU caller may only retry jobs for JNV NVS tests.
    const outside = await refuseOutsidePmuSession(
      auth.permission,
      udise,
      existing.session_id,
      404,
    );
    if (outside) return outside;
    // A caller who hides JNV NVS (#607) gets no job for an NVS Monthly Test or
    // any non-monthly session JNV NVS students sat: it 404s like an out-of-scope
    // job, so its link never leaves the server.
    const nvsSession = await refuseNvsCombinedReportSession(
      hidesNvs(auth.permission, auth.school),
      auth.school.udise_code,
      existing.session_id,
      404,
    );
    if (nvsSession) return nvsSession;
    const job = await retryCombinedReportJob(jobId);
    return NextResponse.json(job);
  } catch (error) {
    if (error instanceof ReportingServiceError) {
      if (error.status === 404) {
        return NextResponse.json({ error: "Job not found" }, { status: 404 });
      }
      if (error.status === 409) {
        return NextResponse.json(
          { error: "Only errored jobs can be retried" },
          { status: 409 },
        );
      }
    }
    console.error("Combined-report retry error:", error);
    return NextResponse.json(
      { error: "Failed to retry job" },
      { status: 502 },
    );
  }
}
