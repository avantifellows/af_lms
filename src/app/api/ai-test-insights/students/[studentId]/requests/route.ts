import { NextResponse } from "next/server";

import { createRequest } from "@/lib/ai-test-insights-requests";
import {
  ALREADY_RUNNING_OTHER_SOURCE_CODE,
  NOT_CONFIGURED_CODE,
  parseInsightRequestCreateBody,
  type AiTestInsightsCreateRequestResponse,
  type InsightRequestCreateBody,
} from "@/lib/ai-test-insights-shared";
import { withAiTestInsightsStudentWrite, type ParsedBody } from "@/lib/ai-test-insights-student-routes";

// Creates and delivers an Insight Request (physical centres only). Gates on
// write-level Student access first (edit check before Student lookup so 403
// precedes 404), then validates the body (422) and linked User (409). Optional
// `?centre=` selects the centre whose School and Program are recorded.

export const POST = withAiTestInsightsStudentWrite(
  { log: "AI Test Insights request create failed", message: "The Summary could not be requested" },
  (raw): ParsedBody<InsightRequestCreateBody> => {
    const body = parseInsightRequestCreateBody(raw);
    return body ? { ok: true, value: body } : { ok: false };
  },
  async ({ student, actorUserId, body }) => {
    const result = await createRequest({ student, actorUserId, ...body });
    if (result.outcome === "not_configured") {
      return NextResponse.json(
        { error: "Summary generation is not set up in this environment.", code: NOT_CONFIGURED_CODE },
        { status: 503 },
      );
    }
    if (result.outcome === "other_source_running") {
      return NextResponse.json(
        {
          error: "A Summary is already being generated for this student. Try again in a few minutes.",
          code: ALREADY_RUNNING_OTHER_SOURCE_CODE,
        },
        { status: 409 },
      );
    }
    const response: AiTestInsightsCreateRequestResponse = result;
    return NextResponse.json(response, { status: result.outcome === "created" ? 201 : 200 });
  },
);
