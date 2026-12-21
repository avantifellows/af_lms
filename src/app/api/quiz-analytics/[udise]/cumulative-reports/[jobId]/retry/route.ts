import { NextResponse } from "next/server";
import { ReportingServiceError, getCumulativeReportJob, retryCumulativeReportJob } from "@/lib/reporting-service";
import { authorizeStudentSupport } from "@/lib/student-support-request";

const RETRY_ERRORS: Record<number, string> = {
  404: "Job not found",
  409: "Only errored jobs can be retried",
};

// POST /api/quiz-analytics/[udise]/cumulative-reports/[jobId]/retry?grade=&program=
// Re-enqueue an errored job of this School, grade and program.
export async function POST(request: Request, { params }: { params: Promise<{ udise: string; jobId: string }> }) {
  const { udise, jobId } = await params;
  const { searchParams } = new URL(request.url);
  const req = await authorizeStudentSupport(
    udise,
    { program: searchParams.get("program"), grade: searchParams.get("grade") },
    { requireEdit: true }
  );
  if (!req.ok) return req.response;

  try {
    // A job id is opaque: check the job is this cohort's before retrying it.
    const job = await getCumulativeReportJob(jobId);
    if (job.school_code !== req.schoolCode || job.program !== req.program || Number(job.grade) !== req.grade) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }
    return NextResponse.json(await retryCumulativeReportJob(jobId));
  } catch (error) {
    const known = error instanceof ReportingServiceError ? RETRY_ERRORS[error.status] : undefined;
    if (known) return NextResponse.json({ error: known }, { status: (error as ReportingServiceError).status });
    console.error("Cumulative-report retry error:", error);
    return NextResponse.json({ error: "Failed to retry job" }, { status: 502 });
  }
}
