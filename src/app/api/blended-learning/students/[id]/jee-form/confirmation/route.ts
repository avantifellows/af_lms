import { NextResponse } from "next/server";
import { failureResponse, withBlendedLearning } from "@/lib/blended-learning-guard";
import {
  getJeeConfirmationRedirect,
  removeJeeConfirmation,
  uploadJeeConfirmation,
} from "@/lib/blended-learning-jee-confirmation";

// Per-session JEE Main exam acknowledgement routes:
// - GET    [?session=N]: 302 redirect to a 5-minute presigned S3 GET using the
//          page's stored `mime_type` (view_student + full BL scope; read-only
//          and admins allowed; team lead on supervised Mentee gets 404; NVS 403).
//          Without `?session`, serves only when exactly one acknowledgement is
//          live (400 if >1, 404 if 0).
// - POST   ?session=N: upload/replace one photo or PDF via shared
//          `storeExamAcknowledgement` with `history_source: "bl_jee_form"`
//          (record_jee_form: assigned writable Mentor only; NVS 403).
// - DELETE ?session=N: soft-delete that session's live acknowledgement on the
//          target record with history params (record_jee_form; NVS 403).

function sessionParam(request: Request): string | null {
  return new URL(request.url).searchParams.get("session");
}

export const GET = withBlendedLearning("view_student", async (request, { access, id }) => {
  const result = await getJeeConfirmationRedirect(access, id, sessionParam(request));
  if (!result.ok) return failureResponse(result);
  return NextResponse.redirect(result.url, { status: 302, headers: { "cache-control": "no-store" } });
});

export const POST = withBlendedLearning("record_jee_form", async (request, { access, id }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 });
  }

  const result = await uploadJeeConfirmation(access, id, sessionParam(request), form);
  if (!result.ok) return failureResponse(result);
  return NextResponse.json(
    { acknowledgement: result.acknowledgement, form: result.form },
    { status: 201 }
  );
});

export const DELETE = withBlendedLearning("record_jee_form", async (request, { access, id }) => {
  const result = await removeJeeConfirmation(access, id, sessionParam(request));
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ form: result.form }, { status: 200 });
});
