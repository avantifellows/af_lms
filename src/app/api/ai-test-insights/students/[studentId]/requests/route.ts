import { NextResponse } from "next/server";

import { createRequest } from "@/lib/ai-test-insights-requests";
import { NOT_CONFIGURED_CODE, type AiTestInsightsCreateRequestResponse } from "@/lib/ai-test-insights-shared";
import { withAiTestInsightsStudentWrite, type ParsedBody } from "@/lib/ai-test-insights-student-routes";

// Creates and delivers an Insight Request (physical centres only). Gates on
// write-level Student access first (edit check before Student lookup so 403
// precedes 404), then validates the body (422) and linked User (409). Optional
// `?centre=` selects the centre whose School and Program are recorded.

const MAX_TESTS = 50;
const TEST_ID = /^[A-Za-z0-9_-]{1,64}$/;

type Body = { selectedTestIds: string[]; generateAgain: boolean };

/** 1 to 50 distinct ids of 1 to 64 letters, digits, `_` and `-`; `generateAgain` a boolean if present. */
function parseBody(raw: unknown): Body | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const { selectedTestIds, generateAgain } = raw as Record<string, unknown>;
  if (!Array.isArray(selectedTestIds)) return null;
  if (selectedTestIds.length < 1 || selectedTestIds.length > MAX_TESTS) return null;
  if (!selectedTestIds.every((id) => typeof id === "string" && TEST_ID.test(id))) return null;
  if (new Set(selectedTestIds).size !== selectedTestIds.length) return null;
  if (generateAgain !== undefined && typeof generateAgain !== "boolean") return null;
  return { selectedTestIds: selectedTestIds as string[], generateAgain: generateAgain === true };
}

export const POST = withAiTestInsightsStudentWrite(
  { log: "AI Test Insights request create failed", message: "The AI Summary could not be requested" },
  (raw): ParsedBody<Body> => {
    const body = parseBody(raw);
    return body ? { ok: true, value: body } : { ok: false };
  },
  async ({ student, actorUserId, body }) => {
    const result = await createRequest({ student, actorUserId, ...body });
    if (result.outcome === "not_configured") {
      return NextResponse.json(
        { error: "AI Summary generation is not set up in this environment.", code: NOT_CONFIGURED_CODE },
        { status: 503 },
      );
    }
    const response: AiTestInsightsCreateRequestResponse = result;
    return NextResponse.json(response, { status: result.outcome === "created" ? 201 : 200 });
  },
);
