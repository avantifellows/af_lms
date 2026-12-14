import { NextRequest, NextResponse } from "next/server";
import { CENTRE_ASSIGNMENTS_SUBQUERY } from "@/lib/centres";
import { query, withTransaction } from "@/lib/db";
import {
  historyActor,
  lockPermissionEmail,
  recordPermissionGranted,
  withPermissionHistory,
} from "@/lib/staff-history";
import { isUserRole, type UserRole } from "@/lib/permissions";
import { HOLISTIC_MENTORSHIP_PROGRAM_IDS, isAlumniRole, isBlendedRole, isCommsRole, isPmuRole } from "@/lib/constants";
import { requireAdminApiAccess } from "../route-helpers";
import { ALUMNI_SEATED_ERROR, isSeatedEmail, PMU_SEATED_ERROR, resolvePmuRow, type PmuRow } from "./pmu-rows";
import { BLENDED_ROW, BLENDED_SEATED_ERROR, COMMS_SEATED_ERROR } from "./blended-rows";

// Disable Next.js caching for this route
export const dynamic = "force-dynamic";

type UserWrite = {
  email: string;
  level: number;
  role?: string;
  school_codes?: string[] | null;
  regions?: string[] | null;
  program_ids?: number[] | null;
  read_only?: boolean;
  full_name?: string | null;
};

function userRole(value: UserWrite): UserRole {
  return isUserRole(value.role) ? value.role : "teacher";
}

function validateUserWrite(value: UserWrite): string | null {
  if (typeof value.email !== "string" || !value.email.trim()) return "Email and level are required";
  if (!value.level) return "Email and level are required";
  if (![1, 2, 3].includes(value.level)) return "Level must be between 1 and 3";
  if (value.role !== undefined && !isUserRole(value.role)) return "Invalid role";
  const role = userRole(value);
  if (
    role === "holistic_mentorship_admin" ||
    isPmuRole(role) ||
    isBlendedRole(role) ||
    isAlumniRole(role) ||
    isCommsRole(role)
  ) {
    return null;
  }
  if (!Array.isArray(value.program_ids) || value.program_ids.length === 0) {
    return "At least one program must be assigned";
  }
  return null;
}

function userWriteParams(value: UserWrite, pmuRow: PmuRow | null) {
  const role = userRole(value);
  const holisticAdmin = role === "holistic_mentorship_admin";
  const scope = isBlendedRole(role) || isCommsRole(role)
    ? {
        level: BLENDED_ROW.level,
        schoolCodes: BLENDED_ROW.school_codes,
        regions: BLENDED_ROW.regions,
        programIds: BLENDED_ROW.program_ids,
      }
    : pmuRow
    ? {
        level: pmuRow.level,
        schoolCodes: pmuRow.school_codes,
        regions: pmuRow.regions,
        programIds: pmuRow.program_ids,
      }
    : holisticAdmin
    ? {
        level: 3,
        schoolCodes: null,
        regions: null,
        programIds: [...HOLISTIC_MENTORSHIP_PROGRAM_IDS],
      }
    : {
        level: value.level,
        schoolCodes: value.school_codes || null,
        regions: value.regions || null,
        // Alumni Managers reach alumni by School, never by Program (ADR 0008).
        programIds: isAlumniRole(role) ? [] : value.program_ids,
      };
  return [
    value.email,
    scope.level,
    role,
    scope.schoolCodes,
    scope.regions,
    scope.programIds,
    value.read_only || false,
    value.full_name || null,
  ];
}

// GET /api/admin/users - List all users
export async function GET() {
  const access = await requireAdminApiAccess();
  if (!access.ok) return access.response;

  const users = await query<{
    id: number;
    email: string;
    level: number;
    role: string;
    school_codes: string[] | null;
    regions: string[] | null;
    program_ids: number[] | null;
    read_only: boolean;
    full_name: string | null;
    centres: { centreName: string; role: string }[];
    inserted_at: string;
    updated_at: string;
  }>(
    `SELECT id, email, level, role, school_codes, regions, program_ids, read_only, full_name,
            ${CENTRE_ASSIGNMENTS_SUBQUERY},
            inserted_at, updated_at
     FROM user_permission
     WHERE revoked_at IS NULL
     ORDER BY level DESC, role, email`
  );

  return NextResponse.json(users);
}

// POST /api/admin/users - Create new user
export async function POST(request: NextRequest) {
  const access = await requireAdminApiAccess({ forWrite: true });
  if (!access.ok) return access.response;

  try {
    const body = await request.json() as UserWrite;
    const validationError = validateUserWrite(body);
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }
    body.email = body.email.trim();

    let pmuRow: PmuRow | null = null;
    const role = userRole(body);
    if (isPmuRole(role)) {
      const resolved = await resolvePmuRow({ ...body, role });
      if (!resolved.ok) {
        return NextResponse.json({ error: resolved.error }, { status: 400 });
      }
      if (await isSeatedEmail(body.email)) {
        return NextResponse.json({ error: PMU_SEATED_ERROR }, { status: 409 });
      }
      pmuRow = resolved.row;
    }
    if (isBlendedRole(role) && (await isSeatedEmail(body.email))) {
      return NextResponse.json({ error: BLENDED_SEATED_ERROR }, { status: 409 });
    }
    if (isAlumniRole(role) && (await isSeatedEmail(body.email))) {
      return NextResponse.json({ error: ALUMNI_SEATED_ERROR }, { status: 409 });
    }
    if (isCommsRole(role) && (await isSeatedEmail(body.email))) {
      return NextResponse.json({ error: COMMS_SEATED_ERROR }, { status: 409 });
    }

    // One row per person, matched case-insensitively (the unique index on email
    // is case-sensitive). A live row is refused: that person is edited, not
    // re-added, so Edit's seat and Holistic checks can't be skipped. A row
    // revoked by Delete or an exit is re-granted in place so its history
    // carries on.
    const actor = historyActor(access.email);
    const params = userWriteParams(body, pmuRow);
    const id = await withTransaction(async (client) => {
      await lockPermissionEmail(client, body.email);
      const existing = await client.query<{ id: number | string; revoked: boolean }>(
        `SELECT id, revoked_at IS NOT NULL AS revoked
         FROM user_permission WHERE LOWER(email) = LOWER($1)
         ORDER BY (revoked_at IS NULL) DESC, id
         LIMIT 1`,
        [body.email]
      );
      if (existing.rows.length > 0) {
        if (!existing.rows[0].revoked) return null;
        const existingId = Number(existing.rows[0].id);
        await withPermissionHistory(
          client,
          { ids: [existingId] },
          actor,
          () =>
            client.query(
              `UPDATE user_permission
               SET level = $1, role = $2, school_codes = $3, regions = $4,
                   program_ids = $5, read_only = $6, full_name = $7,
                   revoked_at = NULL, updated_at = NOW()
               WHERE id = $8`,
              // The stored email (params[0]) is kept as it is.
              [...params.slice(1), existingId]
            ),
          "added in Admin → Users"
        );
        return existingId;
      }
      const inserted = await client.query<{ id: number | string }>(
        `INSERT INTO user_permission (email, level, role, school_codes, regions, program_ids, read_only, full_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        params
      );
      const newId = Number(inserted.rows[0].id);
      await recordPermissionGranted(client, newId, actor, "added in Admin → Users");
      return newId;
    });

    if (id === null) {
      return NextResponse.json(
        { error: "A user with this email already exists. Edit them instead." },
        { status: 409 }
      );
    }
    return NextResponse.json({ id, success: true });
  } catch (error) {
    console.error("Error creating user:", error);
    return NextResponse.json(
      { error: "Failed to create user" },
      { status: 500 }
    );
  }
}
