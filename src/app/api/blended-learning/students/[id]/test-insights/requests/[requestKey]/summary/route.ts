import { NextResponse } from "next/server";

import { readTestInsightText } from "@/lib/ai-test-insights-artifacts";
import { errorName } from "@/lib/ai-test-insights-env";
import { NO_STORE, readingNotConfigured } from "@/lib/ai-test-insights-request-routes";
import type { AiTestInsightsSummaryResponse } from "@/lib/ai-test-insights-shared";
import { blendedStudentScope, canBlendedLearning } from "@/lib/blended-learning-access";
import { requireBlendedLearning } from "@/lib/blended-learning-guard";
import { canViewBlendedTestInsightRequest } from "@/lib/blended-learning-test-insights";

// Read-only route returning the Markdown text of a completed Blended Learning
// Test Insight (viewers allowed for Conversation-linked requests; assigned
// editable Mentor may also read an unlinked Blended request waiting on `/log`).
// Physical-centre Test Insights always answer 404. Never cached; never logs
// summary text or S3 keys.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; requestKey: string }> },
) {
  const guard = await requireBlendedLearning("view_student", params);
  if (guard instanceof NextResponse) return guard;
  const { access, id } = guard;
  const { requestKey } = await params;

  try {
    const scope = await blendedStudentScope(access, id);
    if (!scope) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });

    const allowUnlinked = scope === "full" && canBlendedLearning(access, "log");
    if (!(await canViewBlendedTestInsightRequest(id, requestKey, { allowUnlinked }))) {
      return NextResponse.json({ error: "Test Insight not found" }, { status: 404, headers: NO_STORE });
    }

    const read = await readTestInsightText(id, requestKey, "blended_learning");
    switch (read.status) {
      case "read": {
        const body: AiTestInsightsSummaryResponse = { markdown: read.markdown };
        return NextResponse.json(body, { headers: NO_STORE });
      }
      case "no_file":
        return NextResponse.json({ error: "Test Insight not found" }, { status: 404, headers: NO_STORE });
      case "not_configured":
        return readingNotConfigured();
      case "unreadable":
        console.error(
          `Blended Learning Test Insights summary unreadable: request=${requestKey} student=${id} reason=${
            read.reason
          }${read.errorName ? ` error=${read.errorName}` : ""}`,
        );
        return NextResponse.json({ error: "Test Insight could not be read" }, { status: 502, headers: NO_STORE });
    }
  } catch (error) {
    console.error(
      `Blended Learning Test Insights summary read failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "The request could not be read" }, { status: 500, headers: NO_STORE });
  }
}
