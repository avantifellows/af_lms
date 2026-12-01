import { NextResponse } from "next/server";
import { failureResponse, withBlendedLearning } from "@/lib/blended-learning-guard";
import { recordJeeForm } from "@/lib/blended-learning-jee-form";

// Record a Mentee's JEE Main 2027 form status from the JEE Form tab:
// multipart `status` (filled | not_filled), `applicationNumber`, one
// `sessions` entry per JEE Main session applied for (1, 2; at least one,
// saved to the exam record's `sessions_applied`), and the exam-portal
// `password` (required while none is saved; blank keeps the saved one) when
// filled, or one `reasons` entry per reason and optional `details` when not.
// Confirmation pages are uploaded per saved session via `./confirmation?session=N`
// (never on this POST, keeping S3 out of the save transaction).
//
// Only the Mentor of an active Mapping records it; Blended Learning Admins
// and read-only accounts get 403 (they may still view files and, unless
// read-only, reveal the password through ./password). JNV NVS-only Students
// are refused (403) on any Filled save.
export const POST = withBlendedLearning("record_jee_form", async (request, { access, id }) => {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 422 });
  }

  const result = await recordJeeForm(access, id, {
    status: form.get("status"),
    applicationNumber: form.get("applicationNumber"),
    password: form.get("password"),
    sessions: form.getAll("sessions"),
    reasons: form.getAll("reasons"),
    details: form.get("details"),
  });
  if (!result.ok) return failureResponse(result);
  return NextResponse.json({ form: result.form }, { status: result.created ? 201 : 200 });
});
