// AI Test Insights (#550): the opening every route of one Insight Request
// shares (`/api/ai-test-insights/students/[studentId]/requests/[requestKey]`,
// and its `summary` and `pdf`). Server-only.
//
// Student access gates first, as a read, with the page's `centre`: 401 no
// session, 422 bad id, 403 no `ai_test_insights` view, 404 Student missing,
// not listed or out of scope. Then the request by its key, which must be that
// Student's; otherwise the route's own 404. A database error in either read
// (or thrown by a completed-request handler) answers 500 and logs only the
// Student's `student.id` (`unresolved` before access found the Student) and
// the error name.
import { NextResponse, type NextRequest } from "next/server";

import { resolveAiTestInsightsStudentAccess, type AiTestInsightsStudentContext } from "@/lib/ai-test-insights-access";
import { errorName } from "@/lib/ai-test-insights-env";
import { requestByKey } from "@/lib/ai-test-insights-requests";
import { NOT_CONFIGURED_CODE, type InsightRequestView } from "@/lib/ai-test-insights-shared";

/** The AI Summary text and PDF answers are never cached. */
export const NO_STORE = { "Cache-Control": "no-store" };

type InsightRequestRouteContext = { params: Promise<{ studentId: string; requestKey: string }> };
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
 * The Student access refusal, or the Student and their request (null when the
 * key is not theirs); a 500 when the database fails either read.
 */
async function openInsightRequest(
  request: NextRequest,
  params: InsightRequestRouteContext["params"],
): Promise<Response | { student: AiTestInsightsStudentContext; found: InsightRequestView | null }> {
  const { studentId, requestKey } = await params;
  let resolvedStudentId: number | null = null;
  try {
    const access = await resolveAiTestInsightsStudentAccess(studentId, {
      centre: request.nextUrl.searchParams.get("centre"),
    });
    if (!access.authorized) return access.response;
    resolvedStudentId = access.student.studentId;
    return { student: access.student, found: await requestByKey(access.student.studentId, requestKey) };
  } catch (error) {
    return requestReadFailed(resolvedStudentId, error);
  }
}

/** A GET of one Insight Request in any state; 404 `notFoundError` when the key is not the Student's. */
export function withInsightRequest(notFoundError: string, handle: InsightRequestHandler): InsightRequestRoute {
  return async (request, { params }) => {
    const opened = await openInsightRequest(request, params);
    if (opened instanceof Response) return opened;
    if (!opened.found) return NextResponse.json({ error: notFoundError }, { status: 404 });
    return handle(opened.found, opened.student, request);
  };
}

/**
 * A GET of a file of one `completed` Insight Request, never cached: 404
 * `notFoundError` when the key is not the Student's or the request is not
 * `completed`, and a curated 500 when the handler throws.
 */
export function withCompletedInsightRequest(notFoundError: string, handle: InsightRequestHandler): InsightRequestRoute {
  return async (request, { params }) => {
    const opened = await openInsightRequest(request, params);
    if (opened instanceof Response) return opened;
    if (!opened.found || opened.found.state !== "completed") {
      return NextResponse.json({ error: notFoundError }, { status: 404, headers: NO_STORE });
    }
    try {
      return await handle(opened.found, opened.student, request);
    } catch (error) {
      return requestReadFailed(opened.student.studentId, error);
    }
  };
}

/** The 503 when this environment has no AI Summary reading settings. */
export function readingNotConfigured(): NextResponse {
  return NextResponse.json(
    { error: "AI Summary reading is not configured", code: NOT_CONFIGURED_CODE },
    { status: 503, headers: NO_STORE },
  );
}
