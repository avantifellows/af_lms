import { NextResponse } from "next/server";

import { errorName } from "@/lib/ai-test-insights-env";
import { NO_STORE } from "@/lib/ai-test-insights-request-routes";
import { redeliver } from "@/lib/ai-test-insights-requests";
import type { AiTestInsightsRequestStatusResponse } from "@/lib/ai-test-insights-shared";
import { canAccessBlendedStudent } from "@/lib/blended-learning-access";
import { requireBlendedLearning } from "@/lib/blended-learning-guard";
import { readBlendedTestInsightRequestByKey } from "@/lib/blended-learning-test-insights";

// Polled status route for one Blended Learning Test Insight Request. Assigned
// editable Mentor only (`log` + `canAccessBlendedStudent`). Refuses
// physical-centre requests with 404 before any re-delivery; while `queued`,
// triggers `redeliver` (at most once per 30 s) so a missed cold-start enqueue
// recovers.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; requestKey: string }> },
) {
  const guard = await requireBlendedLearning("log", params);
  if (guard instanceof NextResponse) return guard;
  const { access, id } = guard;
  const { requestKey } = await params;

  try {
    if (!(await canAccessBlendedStudent(access, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    let found = await readBlendedTestInsightRequestByKey(id, requestKey);
    if (!found) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    if (found.state === "queued") {
      try {
        if (await redeliver(found.requestKey)) {
          found = (await readBlendedTestInsightRequestByKey(id, found.requestKey)) ?? found;
        }
      } catch (error) {
        // Only the request key, the Student's id and the error name.
        console.error(
          `Blended Learning Test Insights re-delivery failed: request=${found.requestKey} student=${id} error=${errorName(error)}`,
        );
      }
    }

    const response: AiTestInsightsRequestStatusResponse = { request: found };
    return NextResponse.json(response);
  } catch (error) {
    console.error(
      `Blended Learning Test Insights request read failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "The request could not be read" }, { status: 500, headers: NO_STORE });
  }
}
