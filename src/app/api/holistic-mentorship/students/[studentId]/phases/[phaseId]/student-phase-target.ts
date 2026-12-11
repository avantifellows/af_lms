import { getServerSession } from "next-auth";
import { NextRequest, NextResponse } from "next/server";

import { authOptions } from "@/lib/auth";
import {
  requireHolisticMentorshipAccess,
  type HolisticMentorshipAction,
  type HolisticMentorshipSession,
} from "@/lib/holistic-mentorship";
import { validateAcademicYear } from "@/lib/holistic-phase-plans";
import { holisticProgramId, positiveIntegerString } from "../../../../route-helpers";

// Shared by the Student Phase route and its sub-routes so the target and
// query context parse identically.
export type RouteParams = Promise<{ studentId: string; phaseId: string }>;

type StudentPhaseTarget = {
  studentId: number;
  phaseId: number;
  schoolCode: string;
  academicYear: string;
  programId: number;
};

type AuthenticatedStudentPhase = {
  session: NonNullable<HolisticMentorshipSession>;
  target: StudentPhaseTarget;
};

async function targetFrom(request: NextRequest, params: RouteParams): Promise<StudentPhaseTarget | null> {
  const raw = await params;
  const studentId = positiveIntegerString(raw.studentId);
  const phaseId = positiveIntegerString(raw.phaseId);
  const searchParams = new URL(request.url).searchParams;
  const schoolCode = searchParams.get("school_code") ?? "";
  const academicYear = searchParams.get("academic_year") ?? "";
  const programId = holisticProgramId(searchParams.get("program_id"));
  return studentId && phaseId && schoolCode && programId &&
    validateAcademicYear(academicYear)
    ? { studentId, phaseId, schoolCode, academicYear, programId }
    : null;
}

export async function withAuthenticatedStudentPhase(
  request: NextRequest,
  params: RouteParams,
  handler: (context: AuthenticatedStudentPhase) => Promise<NextResponse>,
): Promise<NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const target = await targetFrom(request, params);
  if (!target) {
    return NextResponse.json(
      { error: "Invalid Student, Phase, School, or Academic Year" },
      { status: 422 }
    );
  }
  return handler({ session, target });
}

export async function authorizeStudentPhase(
  session: HolisticMentorshipSession,
  action: HolisticMentorshipAction,
  target: StudentPhaseTarget,
) {
  const access = await requireHolisticMentorshipAccess(session, action, {
    schoolCode: target.schoolCode,
    studentId: target.studentId,
    academicYear: target.academicYear,
    programId: target.programId,
  });
  return access.ok
    ? { ok: true as const, access }
    : { ok: false as const, response: NextResponse.json({ error: access.error }, { status: access.status }) };
}
