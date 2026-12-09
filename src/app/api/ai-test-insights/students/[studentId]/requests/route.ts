import { NextResponse, type NextRequest } from "next/server";

import { actorUserId } from "@/lib/actor-user";
import { resolveAiTestInsightsStudentAccess } from "@/lib/ai-test-insights-access";
import { errorName } from "@/lib/ai-test-insights-env";
import { createRequest } from "@/lib/ai-test-insights-requests";
import {
  NO_LINKED_USER_CODE,
  NOT_CONFIGURED_CODE,
  type AiTestInsightsCreateRequestResponse,
} from "@/lib/ai-test-insights-shared";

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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> },
) {
  const { studentId } = await params;
  // The Student's `student.id` once access resolved it; a failure before that logs `unresolved`.
  let resolvedStudentId: number | null = null;
  try {
    const access = await resolveAiTestInsightsStudentAccess(studentId, {
      centre: request.nextUrl.searchParams.get("centre"),
      write: true,
    });
    if (!access.authorized) return access.response;
    const { student } = access;
    resolvedStudentId = student.studentId;

    const body = parseBody(await request.json().catch(() => null));
    if (!body) return NextResponse.json({ error: "Invalid request body" }, { status: 422 });

    const actorUser = await actorUserId(access.actor.email, access.actor.linkedUserId);
    if (actorUser === null) {
      return NextResponse.json(
        { error: "Your login is not linked to a user record.", code: NO_LINKED_USER_CODE },
        { status: 409 },
      );
    }

    const result = await createRequest({ student, actorUserId: actorUser, ...body });
    if (result.outcome === "not_configured") {
      return NextResponse.json(
        { error: "AI Summary generation is not set up in this environment.", code: NOT_CONFIGURED_CODE },
        { status: 503 },
      );
    }
    const response: AiTestInsightsCreateRequestResponse = result;
    return NextResponse.json(response, { status: result.outcome === "created" ? 201 : 200 });
  } catch (error) {
    // Only the Student's id and the error name: a database message can quote values.
    console.error(
      `AI Test Insights request create failed: student=${resolvedStudentId ?? "unresolved"} status=500 error=${
        errorName(error)
      }`,
    );
    return NextResponse.json({ error: "The AI Summary could not be requested" }, { status: 500 });
  }
}
