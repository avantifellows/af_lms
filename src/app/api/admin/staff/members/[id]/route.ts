import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import {
  requireStaffAdmin,
  updateStaffMember,
} from "@/lib/staff-admin";
import { historyActor } from "@/lib/staff-history";
import { staffMutationResponse } from "../../mutation-response";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  const access = await requireStaffAdmin(session, { forWrite: true });
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { id } = await params;
  const staffId = Number.parseInt(id, 10);
  if (!Number.isInteger(staffId) || staffId <= 0) {
    return NextResponse.json({ error: "Invalid staff id" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const result = await updateStaffMember({
    id: staffId,
    body: (body ?? {}) as Record<string, unknown>,
    actor: historyActor(access.email),
  });
  return staffMutationResponse(result);
}
