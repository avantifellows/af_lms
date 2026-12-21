import { NextResponse } from "next/server";

import { readTestInsightText } from "@/lib/ai-test-insights-artifacts";
import {
  NO_STORE,
  readingNotConfigured,
  withInsightRequestAccess,
} from "@/lib/ai-test-insights-request-routes";
import type { AiTestInsightsSummaryResponse } from "@/lib/ai-test-insights-shared";

// Read-only route returning the Markdown text of a completed Insight Request
// (viewers allowed; never cached, never wakes/enqueues). Precedence after
// Student access: 404 (not completed / foreign / no file) -> 503 (unconfigured)
// -> 502 (prefix/size/store error). Never log summary text or S3 keys.
export const GET = withInsightRequestAccess(async (requestKey, student) => {
  const read = await readTestInsightText(student.studentId, requestKey, "ai_test_insights");
  switch (read.status) {
    case "read": {
      const body: AiTestInsightsSummaryResponse = { markdown: read.markdown };
      return NextResponse.json(body, { headers: NO_STORE });
    }
    case "no_file":
      return NextResponse.json({ error: "Summary not found" }, { status: 404, headers: NO_STORE });
    case "not_configured":
      return readingNotConfigured();
    case "unreadable":
      console.error(
        `AI Test Insights summary unreadable: request=${requestKey} student=${student.studentId} reason=${
          read.reason
        }${read.errorName ? ` error=${read.errorName}` : ""}`,
      );
      return NextResponse.json({ error: "Summary could not be read" }, { status: 502, headers: NO_STORE });
  }
});
