import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import {
  createTeacher,
  requireStaffAdmin,
  safeStaffApiError,
} from "@/lib/staff-admin";
import { historyActor } from "@/lib/staff-history";

// Complete a pending_teacher into a real teacher record + centre seat.
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions);
  const access = await requireStaffAdmin(session, { forWrite: true });
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const result = await createTeacher({
    body: (body ?? {}) as Record<string, unknown>,
    actor: historyActor(access.email),
  });
  if (!result.ok) {
    return NextResponse.json(safeStaffApiError(result), {
      status: result.status,
    });
  }

  return NextResponse.json({ ok: true }, { status: 201 });
}
