import { NextResponse } from "next/server";

import { errorName } from "@/lib/ai-test-insights-env";
import {
  ALREADY_RUNNING_OTHER_SOURCE_CODE,
  NO_CURRENT_PROGRAM_CODE,
  NO_LINKED_USER_CODE,
  NOT_CONFIGURED_CODE,
  parseInsightRequestCreateBody,
  type AiTestInsightsCreateRequestResponse,
} from "@/lib/ai-test-insights-shared";
import { canAccessBlendedStudent } from "@/lib/blended-learning-access";
import { readJsonBody, withBlendedLearning } from "@/lib/blended-learning-guard";
import { createBlendedTestInsightRequest, loadBlendedLogTestInsight } from "@/lib/blended-learning-test-insights";

// The Test Insight state of the log page as it is now, for a card that may be
// behind (opened earlier, or brought back by the browser). Same access as POST.
export const GET = withBlendedLearning("log", async (_request, { access, id }) => {
  try {
    if (!(await canAccessBlendedStudent(access, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json(await loadBlendedLogTestInsight(id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error(`Blended Learning Test Insights state failed: student=${id} status=500 error=${errorName(error)}`);
    return NextResponse.json({ error: "The Test Insight could not be loaded" }, { status: 500 });
  }
});

// Creates and delivers a Blended Learning Test Insight Request. Assigned
// editable Mentor only (`log` + `canAccessBlendedStudent`). Records
// `source = 'blended_learning'` and snapshots up to 5 past Conversations.
export const POST = withBlendedLearning("log", async (request, { access, id }) => {
  if (access.mentorUserId == null) {
    return NextResponse.json(
      { error: "Your login is not linked to a user record.", code: NO_LINKED_USER_CODE },
      { status: 409 },
    );
  }

  try {
    if (!(await canAccessBlendedStudent(access, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
  } catch (error) {
    console.error(
      `Blended Learning Test Insights request access failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "The Test Insight could not be requested" }, { status: 500 });
  }

  const rawBody = await readJsonBody(request);
  if (rawBody instanceof NextResponse) return rawBody;
  const body = parseInsightRequestCreateBody(rawBody.body);
  if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 422 });

  try {
    const result = await createBlendedTestInsightRequest({
      studentId: id,
      actorUserId: access.mentorUserId,
      ...body,
    });
    switch (result.outcome) {
      case "not_found":
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      case "no_current_program":
        return NextResponse.json({ error: result.error, code: NO_CURRENT_PROGRAM_CODE }, { status: 422 });
      case "not_configured":
        return NextResponse.json(
          { error: "Test Insight generation is not set up in this environment.", code: NOT_CONFIGURED_CODE },
          { status: 503 },
        );
      case "schema_unavailable":
        return NextResponse.json(
          { error: "Test Insights are not available yet.", code: NOT_CONFIGURED_CODE },
          { status: 503 },
        );
      case "other_source_running":
        return NextResponse.json(
          {
            error: "A Test Insight is already being generated for this student. Try again in a few minutes.",
            code: ALREADY_RUNNING_OTHER_SOURCE_CODE,
          },
          { status: 409 },
        );
      case "created":
      case "already_running":
      case "existing": {
        const response: AiTestInsightsCreateRequestResponse = result;
        return NextResponse.json(response, { status: result.outcome === "created" ? 201 : 200 });
      }
    }
  } catch (error) {
    console.error(
      `Blended Learning Test Insights request create failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "The Test Insight could not be requested" }, { status: 500 });
  }
});
