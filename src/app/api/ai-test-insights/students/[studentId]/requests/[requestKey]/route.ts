import { NextResponse } from "next/server";

import { errorName } from "@/lib/ai-test-insights-env";
import { withInsightRequest } from "@/lib/ai-test-insights-request-routes";
import { redeliver, requestByKey } from "@/lib/ai-test-insights-requests";
import type { AiTestInsightsRequestStatusResponse } from "@/lib/ai-test-insights-shared";

// Polled status route for one Insight Request (read-gated; foreign key -> 404).
// Side effect: for callers with edit access, polling a `queued` request runs
// `redeliver` at most once per 30 s so a missed cold-start enqueue recovers;
// viewers never re-deliver, and a re-delivery error is logged without failing
// the status response.
export const GET = withInsightRequest("Request not found", async (requested, student) => {
  let found = requested;
  if (student.canEdit && found.state === "queued") {
    try {
      if (await redeliver(found.requestKey)) found = (await requestByKey(student.studentId, found.requestKey)) ?? found;
    } catch (error) {
      // Only the request key, the Student's id and the error name.
      console.error(
        `AI Test Insights re-delivery failed: request=${found.requestKey} student=${student.studentId} error=${
          errorName(error)
        }`,
      );
    }
  }

  const response: AiTestInsightsRequestStatusResponse = { request: found };
  return NextResponse.json(response);
});
