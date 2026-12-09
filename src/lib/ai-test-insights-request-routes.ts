// Server-only shared wrappers for per-request AI Test Insights GET routes
// (`[requestKey]`, `summary`, `pdf`). Gates on read-level Student access (with
// `centre`) first and turns any read error into a curated 500 logging only
// `student.id` (or `unresolved`) and the error name.
import { NextResponse, type NextRequest } from "next/server";

import { resolveAiTestInsightsStudentAccess, type AiTestInsightsStudentContext } from "@/lib/ai-test-insights-access";
import { errorName } from "@/lib/ai-test-insights-env";
import { requestByKey } from "@/lib/ai-test-insights-requests";
import { NOT_CONFIGURED_CODE, type InsightRequestView } from "@/lib/ai-test-insights-shared";

/** The AI Summary text and PDF answers are never cached. */
export const NO_STORE = { "Cache-Control": "no-store" };

type InsightRequestRouteContext = { params: Promise<{ studentId: string; requestKey: string }> };
type InsightRequestAccessHandler = (
  requestKey: string,
  student: AiTestInsightsStudentContext,
  request: NextRequest,
) => Promise<Response>;
type InsightRequestHandler = (
  found: InsightRequestView,
  student: AiTestInsightsStudentContext,
  request: NextRequest,
) => Promise<Response>;
type InsightRequestRoute = (request: NextRequest, context: InsightRequestRouteContext) => Promise<Response>;

/** Curated 500 and one-line log when a request read fails: never the error message or summary text. */
function requestReadFailed(studentId: number | null, error: unknown): NextResponse {
  console.error(
    `AI Test Insights request read failed: student=${studentId ?? "unresolved"} status=500 error=${errorName(error)}`,
  );
  return NextResponse.json({ error: "The request could not be read" }, { status: 500, headers: NO_STORE });
}

/**
 * Gates a per-request GET on Student access (with the page's `centre`) and
 * turns any database or handler error into a curated 500.
 */
export function withInsightRequestAccess(handle: InsightRequestAccessHandler): InsightRequestRoute {
  return async (request, { params }) => {
    const { studentId, requestKey } = await params;
    let resolvedStudentId: number | null = null;
    try {
      const access = await resolveAiTestInsightsStudentAccess(studentId, {
        centre: request.nextUrl.searchParams.get("centre"),
      });
      if (!access.authorized) return access.response;
      resolvedStudentId = access.student.studentId;
      return await handle(requestKey, access.student, request);
    } catch (error) {
      return requestReadFailed(resolvedStudentId, error);
    }
  };
}

/** A GET of one Insight Request in any state; 404 `notFoundError` when the key is not the Student's. */
export function withInsightRequest(notFoundError: string, handle: InsightRequestHandler): InsightRequestRoute {
  return withInsightRequestAccess(async (requestKey, student, request) => {
    const found = await requestByKey(student.studentId, requestKey);
    if (!found) return NextResponse.json({ error: notFoundError }, { status: 404 });
    return handle(found, student, request);
  });
}

/** The 503 when this environment has no AI Summary reading settings. */
export function readingNotConfigured(): NextResponse {
  return NextResponse.json(
    { error: "AI Summary reading is not configured", code: NOT_CONFIGURED_CODE },
    { status: 503, headers: NO_STORE },
  );
}
