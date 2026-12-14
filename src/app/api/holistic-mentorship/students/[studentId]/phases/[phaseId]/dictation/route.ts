import { NextRequest, NextResponse } from "next/server";

import {
  checkHolisticDictationScope,
  holisticDictationSettings,
  transcribeHolisticDictation,
  type HolisticDictationKind,
} from "@/lib/holistic-dictation";
import { HOLISTIC_DICTATION_MAX_CLIP_SECONDS } from "@/lib/holistic-dictation-limits";
import {
  authorizeStudentPhase,
  withAuthenticatedStudentPhase,
  type RouteParams,
} from "../student-phase-target";

const ACCESS_ACTION = {
  post_session: "notes_draft",
  follow_up: "follow_up_note_add",
} as const satisfies Record<HolisticDictationKind, string>;

async function readForm(request: NextRequest): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

function dictationKind(value: FormDataEntryValue | null): HolisticDictationKind | null {
  return value === "post_session" || value === "follow_up" ? value : null;
}

const ALLOWED_AUDIO_TYPES = new Set(["audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg"]);
const MAX_CLIP_BYTES = 10 * 1024 * 1024;
// Five minutes plus 5 s of client timer slop.
const MAX_DURATION_MS = HOLISTIC_DICTATION_MAX_CLIP_SECONDS * 1000;

type ValidClip = { audio: Blob; filename: string; durationMs: number };

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

// The attached clip, or null when there is none or it holds no audio (an
// empty clip is refused before any usage record or provider call). A file part
// keeps the filename it was sent with; the recorder names it dictation.<type>.
function attachedAudio(form: FormData): File | null {
  const audio = form.get("audio");
  return audio instanceof Blob && audio.size > 0 ? audio as File : null;
}

function validateClip(form: FormData): { ok: true; clip: ValidClip } | { ok: false; response: NextResponse } {
  const audio = attachedAudio(form);
  if (!audio) return { ok: false, response: refuse("Attach one audio clip", 422) };
  // Ignore codec parameters: "audio/webm;codecs=opus" is "audio/webm".
  const contentType = audio.type.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_AUDIO_TYPES.has(contentType)) {
    return { ok: false, response: refuse("Unsupported audio type", 415) };
  }
  if (audio.size > MAX_CLIP_BYTES) return { ok: false, response: refuse("Audio clip is too large", 413) };
  const rawDuration = form.get("duration_ms");
  const durationMs = typeof rawDuration === "string" && /^\d+$/.test(rawDuration) ? Number(rawDuration) : 0;
  if (durationMs < 1 || durationMs > MAX_DURATION_MS) {
    return { ok: false, response: refuse("Invalid recording duration", 422) };
  }
  return { ok: true, clip: { audio, filename: audio.name, durationMs } };
}

async function readDictationForm(request: NextRequest) {
  const form = await readForm(request);
  const kind = form ? dictationKind(form.get("kind")) : null;
  return form && kind
    ? { ok: true as const, form, kind }
    : { ok: false as const, response: refuse("Invalid request body", 422) };
}

function dictationOutcomeResponse(
  result: Awaited<ReturnType<typeof transcribeHolisticDictation>>,
) {
  // The refused clip leaves no usage record; remainingSeconds is the Mentor's
  // real time left, so a page with a stale count can correct it.
  if (result.outcome === "daily_limit") {
    return NextResponse.json(
      { error: "You've used today's Dictation time", code: "daily_limit", remainingSeconds: result.remainingSeconds },
      { status: 429 }
    );
  }
  return result.outcome === "failed"
    ? NextResponse.json(
      { error: "Couldn't transcribe. Try again", remainingSeconds: result.remainingSeconds },
      { status: 502 }
    )
    : NextResponse.json(result);
}

// Dictation (#500): one recorded clip in, everything said out as English text
// (translated in full when it was not spoken in English). A failed translation
// fails the clip exactly like a failed transcription. The route only parses,
// gates and maps; the Holistic Dictation module does the work.
export async function POST(request: NextRequest, { params }: { params: RouteParams }) {
  return withAuthenticatedStudentPhase(request, params, async ({ session, target }) => {
    if (!holisticDictationSettings().enabled) {
      return refuse("Not found", 404);
    }

    // The kind picks the access action, so it is read before the access check.
    const parsedForm = await readDictationForm(request);
    if (!parsedForm.ok) return parsedForm.response;
    const { form, kind } = parsedForm;

    const auth = await authorizeStudentPhase(session, ACCESS_ACTION[kind], target);
    if (!auth.ok) return auth.response;
    const mentorUserId = auth.access.actorUserId!;
    const schoolId = auth.access.school!.id;

    const refusal = await checkHolisticDictationScope({
      studentId: target.studentId,
      phaseId: target.phaseId,
      schoolId,
      programId: target.programId,
      academicYear: target.academicYear,
      actorUserId: mentorUserId,
      kind,
    });
    if (refusal) {
      return NextResponse.json(
        { error: refusal.error, currentPhaseId: refusal.currentPhaseId },
        { status: refusal.status }
      );
    }

    const valid = validateClip(form);
    if (!valid.ok) return valid.response;
    const { durationMs, ...clip } = valid.clip;

    const result = await transcribeHolisticDictation({
      mentorUserId,
      schoolId,
      programId: target.programId,
      kind,
      clip,
      durationMs,
      now: new Date(),
    });
    return dictationOutcomeResponse(result);
  });
}
