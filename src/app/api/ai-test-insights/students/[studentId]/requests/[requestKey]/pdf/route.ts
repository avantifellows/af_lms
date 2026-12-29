import { NextResponse } from "next/server";

import { presignTestInsightPdf } from "@/lib/ai-test-insights-artifacts";
import {
  NO_STORE,
  readingNotConfigured,
  withInsightRequestAccess,
} from "@/lib/ai-test-insights-request-routes";
import type { AiTestInsightsPdfResponse } from "@/lib/ai-test-insights-shared";

// Read-only route returning a 60 s presigned PDF URL for a completed Insight
// Request (302 redirect for browser visits; 200 `{ url }` for JSON requests so
// the card handles signing errors in place). Precedence after Student access:
// 404 -> 503 -> 502. Download filename uses `student.id` and IST date only,
// never the Student's name; never log S3 keys or presigned URLs.
export const GET = withInsightRequestAccess(async (requestKey, student, request) => {
  const signed = await presignTestInsightPdf(student.studentId, requestKey, "ai_test_insights");
  switch (signed.status) {
    case "signed":
      if (request.headers.get("Accept")?.includes("application/json")) {
        const body: AiTestInsightsPdfResponse = { url: signed.url };
        return NextResponse.json(body, { headers: NO_STORE });
      }
      return NextResponse.redirect(signed.url, {
        status: 302,
        headers: { ...NO_STORE, "Content-Disposition": `attachment; filename="${signed.fileName}"` },
      });
    case "no_file":
      return NextResponse.json({ error: "Summary PDF not found" }, { status: 404, headers: NO_STORE });
    case "not_configured":
      return readingNotConfigured();
    case "unreadable":
      console.error(
        `AI Test Insights PDF unreadable: request=${requestKey} student=${student.studentId} reason=${
          signed.reason
        }${signed.errorName ? ` error=${signed.errorName}` : ""}`,
      );
      return NextResponse.json({ error: "Summary PDF could not be read" }, { status: 502, headers: NO_STORE });
  }
});
