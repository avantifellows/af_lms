import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import {
  createStaffMember,
  requireStaffAdmin,
} from "@/lib/staff-admin";
import { historyActor } from "@/lib/staff-history";
import { staffMutationResponse } from "../mutation-response";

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

  const result = await createStaffMember({
    body: (body ?? {}) as Record<string, unknown>,
    actor: historyActor(access.email),
  });
  return staffMutationResponse(result, 201);
}
