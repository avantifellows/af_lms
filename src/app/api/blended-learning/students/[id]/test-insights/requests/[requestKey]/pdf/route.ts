import { NextResponse } from "next/server";

import { presignTestInsightPdf } from "@/lib/ai-test-insights-artifacts";
import { errorName } from "@/lib/ai-test-insights-env";
import { NO_STORE, readingNotConfigured } from "@/lib/ai-test-insights-request-routes";
import type { AiTestInsightsPdfResponse } from "@/lib/ai-test-insights-shared";
import { blendedStudentScope, canBlendedLearning } from "@/lib/blended-learning-access";
import { requireBlendedLearning } from "@/lib/blended-learning-guard";
import { canViewBlendedTestInsightRequest } from "@/lib/blended-learning-test-insights";

// Read-only route returning a 60 s presigned PDF URL for a completed Blended
// Learning Test Insight (302 redirect for browser visits; 200 `{ url }` for
// JSON requests). Viewers allowed for Conversation-linked requests; assigned
// editable Mentor may also read an unlinked Blended request waiting on `/log`.
// Physical-centre Test Insights always answer 404. Never logs S3 keys or URLs.
export async function GET(
  request: Request,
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
      return NextResponse.json({ error: "Test Insight PDF not found" }, { status: 404, headers: NO_STORE });
    }

    const signed = await presignTestInsightPdf(id, requestKey, "blended_learning");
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
        return NextResponse.json({ error: "Test Insight PDF not found" }, { status: 404, headers: NO_STORE });
      case "not_configured":
        return readingNotConfigured();
      case "unreadable":
        console.error(
          `Blended Learning Test Insights PDF unreadable: request=${requestKey} student=${id} reason=${
            signed.reason
          }${signed.errorName ? ` error=${signed.errorName}` : ""}`,
        );
        return NextResponse.json({ error: "Test Insight PDF could not be read" }, { status: 502, headers: NO_STORE });
    }
  } catch (error) {
    console.error(
      `Blended Learning Test Insights PDF read failed: student=${id} status=500 error=${errorName(error)}`,
    );
    return NextResponse.json({ error: "The request could not be read" }, { status: 500, headers: NO_STORE });
  }
}
