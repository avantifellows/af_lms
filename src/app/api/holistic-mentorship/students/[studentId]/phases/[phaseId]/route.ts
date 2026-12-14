import { NextRequest, NextResponse } from "next/server";

import { HOLISTIC_ANSWER_MAX_LENGTH } from "@/lib/holistic-answer-limit";
import { validateHolisticChallengeCategories } from "@/lib/holistic-challenge-categories";
import { saveHolisticNotes } from "@/lib/holistic-notes";
import { getHolisticStudentPhase } from "@/lib/holistic-student-phase";
import { positiveInteger, readJsonObject } from "../../../../route-helpers";
import {
  authorizeStudentPhase,
  withAuthenticatedStudentPhase,
  type RouteParams,
} from "./student-phase-target";

type NotesMode = "draft" | "submit" | "edit";

function notesMode(value: unknown): NotesMode | null {
  return value === "draft" || value === "submit" || value === "edit" ? value : null;
}

function parseAnswer(value: unknown): { questionId: number; answer: string } | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const questionId = positiveInteger(item.question_id);
  return questionId && typeof item.answer === "string" && item.answer.length <= HOLISTIC_ANSWER_MAX_LENGTH
    ? { questionId, answer: item.answer }
    : null;
}

function parseAnswers(value: unknown): Array<{ questionId: number; answer: string }> | null {
  if (!Array.isArray(value)) return null;
  const answers = value.map(parseAnswer);
  if (answers.some((answer) => !answer)) return null;
  const parsed = answers as Array<{ questionId: number; answer: string }>;
  return new Set(parsed.map(({ questionId }) => questionId)).size === parsed.length
    ? parsed
    : null;
}

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function currentRevisionTokens(value: Record<string, unknown>, mode: NotesMode) {
  if (mode === "draft") {
    return { expectedMappingId: undefined, expectedPhaseRevision: undefined, confirmed: false };
  }
  const expectedMappingId = positiveInteger(value.expected_mapping_id);
  const expectedPhaseRevision = positiveInteger(value.expected_phase_revision);
  return expectedMappingId && expectedPhaseRevision && value.confirmed === true
    ? { expectedMappingId, expectedPhaseRevision, confirmed: true }
    : null;
}

export async function GET(request: NextRequest, { params }: { params: RouteParams }) {
  return withAuthenticatedStudentPhase(request, params, async ({ session, target }) => {
    const auth = await authorizeStudentPhase(session, "mapped_student_read", target);
    if (!auth.ok) return auth.response;
    const { access } = auth;

    const detail = await getHolisticStudentPhase({
      studentId: target.studentId,
      phaseId: target.phaseId,
      schoolId: access.school!.id,
      programId: target.programId,
      academicYear: target.academicYear,
      actorUserId: access.actorUserId,
      role: access.permission.role,
      canEdit: access.canEdit,
    });
    return detail
      ? NextResponse.json(detail)
      : NextResponse.json({ error: "Not found" }, { status: 404 });
  });
}

function parseNotesPayload(value: Record<string, unknown>, mode: NotesMode) {
  const expectedRevision = nonNegativeInteger(value.expected_revision);
  const answers = parseAnswers(value.answers);
  if (expectedRevision === null || !answers || !Array.isArray(value.challenge_categories)) {
    return { ok: false as const, response: NextResponse.json({ error: "Invalid Notes" }, { status: 422 }) };
  }
  // Submit / Edit notes check both groups in the save, after its token, state
  // and every-answer checks; here every mode rejects unknown or mixed codes.
  const challengeCategories = validateHolisticChallengeCategories(value.challenge_categories, { final: false });
  if (!challengeCategories.ok) {
    return { ok: false as const, response: NextResponse.json({ error: challengeCategories.error }, { status: 422 }) };
  }
  const currentTokens = currentRevisionTokens(value, mode);
  if (!currentTokens) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Current revisions and confirmation are required" }, { status: 422 }),
    };
  }
  return {
    ok: true as const,
    payload: {
      expectedRevision,
      answers,
      challengeCategories: challengeCategories.codes,
      ...currentTokens,
    },
  };
}

export async function PATCH(request: NextRequest, { params }: { params: RouteParams }) {
  return withAuthenticatedStudentPhase(request, params, async ({ session, target }) => {
    const value = await readJsonObject(request);
    if (!value) {
      return NextResponse.json({ error: "Invalid request body" }, { status: 422 });
    }
    const mode = notesMode(value.action);
    if (!mode) return NextResponse.json({ error: "Invalid Notes" }, { status: 422 });
    const auth = await authorizeStudentPhase(
      session,
      `notes_${mode}` as "notes_draft" | "notes_submit" | "notes_edit",
      target,
    );
    if (!auth.ok) return auth.response;
    const { access } = auth;

    const parsedPayload = parseNotesPayload(value, mode);
    if (!parsedPayload.ok) return parsedPayload.response;

    const result = await saveHolisticNotes({
      mode,
      studentId: target.studentId,
      phaseId: target.phaseId,
      schoolId: access.school!.id,
      programId: target.programId,
      academicYear: target.academicYear,
      actorUserId: access.actorUserId!,
      ...parsedPayload.payload,
    });
    return result.ok
      ? NextResponse.json(result)
      : NextResponse.json(
          {
            error: result.error,
            currentRevision: result.currentRevision,
            currentPhaseId: result.currentPhaseId,
          },
          { status: result.status }
        );
  });
}
