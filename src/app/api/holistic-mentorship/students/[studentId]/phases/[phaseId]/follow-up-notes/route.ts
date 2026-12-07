import { NextRequest, NextResponse } from "next/server";

import { addHolisticFollowUpNote } from "@/lib/holistic-follow-up-notes";
import { normalizeHolisticFollowUpAnswers } from "@/lib/holistic-follow-up-questions";
import { readJsonObject } from "../../../../../route-helpers";
import {
  authorizeStudentPhase,
  withAuthenticatedStudentPhase,
  type RouteParams,
} from "../student-phase-target";

// Follow-up Notes are immutable: this route only adds them.
export async function POST(request: NextRequest, { params }: { params: RouteParams }) {
  return withAuthenticatedStudentPhase(request, params, async ({ session, target }) => {
    const body = await readJsonObject(request);
    const rawAnswers = body?.answers;
    if (!rawAnswers || typeof rawAnswers !== "object" || Array.isArray(rawAnswers)) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 422 });
    }
    const auth = await authorizeStudentPhase(session, "follow_up_note_add", target);
    if (!auth.ok) return auth.response;
    const { access } = auth;

    const normalized = normalizeHolisticFollowUpAnswers(rawAnswers as Record<string, unknown>);
    if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 422 });

    const result = await addHolisticFollowUpNote({
      studentId: target.studentId,
      phaseId: target.phaseId,
      schoolId: access.school!.id,
      programId: target.programId,
      academicYear: target.academicYear,
      actorUserId: access.actorUserId!,
      actorEmail: access.email,
      answers: normalized.answers,
    });
    return result.ok
      ? NextResponse.json({ id: result.id }, { status: 201 })
      : NextResponse.json(
          { error: result.error, currentPhaseId: result.currentPhaseId },
          { status: result.status }
        );
  });
}
