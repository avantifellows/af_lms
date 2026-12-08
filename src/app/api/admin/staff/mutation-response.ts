import { NextResponse } from "next/server";

import { safeStaffApiError, type StaffMutationResult } from "@/lib/staff-admin";

// The response every Staff Management write route sends: the safe error with
// its status, or `{ ok: true }` (201 for creates).
export function staffMutationResponse(
  result: StaffMutationResult,
  successStatus: 200 | 201 = 200
): NextResponse {
  if (!result.ok) {
    return NextResponse.json(safeStaffApiError(result), { status: result.status });
  }
  return NextResponse.json({ ok: true }, { status: successStatus });
}
