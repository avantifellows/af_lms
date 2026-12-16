import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { query, withTransaction } from "@/lib/db";
import { endIneligibleHolisticMappings } from "@/lib/staff-admin";
import { isUserRole } from "@/lib/permissions";
import {
  HOLISTIC_MENTORSHIP_PROGRAM_IDS,
  isAlumniRole,
  isBlendedRole,
  isCommsRole,
  isPmuRole,
  type PmuRole,
} from "@/lib/constants";
import { requireAdminApiAccess } from "../../route-helpers";
import { ALUMNI_SEATED_ERROR, isSeatedEmail, PMU_SEATED_ERROR, resolvePmuRow } from "../pmu-rows";
import { BLENDED_ROW, BLENDED_SEATED_ERROR, COMMS_SEATED_ERROR } from "../blended-rows";
import { appendSeatHistory, historyActor, type HistoryActor, withPermissionHistory } from "@/lib/staff-history";

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface UserPatchBody {
  level?: number;
  role?: string;
  school_codes?: string[];
  regions?: string[];
  program_ids?: number[];
  read_only?: boolean;
  full_name?: string | null;
}

function validatePatch(body: UserPatchBody, isHolisticAdmin: boolean) {
  if (body.level && (body.level < 1 || body.level > 3)) {
    return NextResponse.json(
      { error: "Level must be between 1 and 3" },
      { status: 400 }
    );
  }

  if (
    !isHolisticAdmin &&
    body.program_ids !== undefined &&
    (!Array.isArray(body.program_ids) || body.program_ids.length === 0)
  ) {
    return NextResponse.json(
      { error: "At least one program must be assigned" },
      { status: 400 }
    );
  }

  return null;
}

function explicitScope(value: string[] | undefined, clear: boolean) {
  return clear ? null : value || null;
}

function assignedPrograms(programIds: number[] | undefined, isHolisticAdmin: boolean) {
  return isHolisticAdmin ? [...HOLISTIC_MENTORSHIP_PROGRAM_IDS] : programIds || null;
}

async function storedPermission(id: string) {
  const rows = await query<{
    email: string | null;
    level: number;
    role: string;
    school_codes: string[] | null;
    regions: string[] | null;
  }>(
    `SELECT email, level, role, school_codes, regions
     FROM user_permission
     WHERE id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

async function updatePermission(
  client: PoolClient,
  updateParams: unknown[],
  userRole: string | undefined,
  targetUserId: number,
  actor: HistoryActor
) {
  const permissionId = Number(updateParams[updateParams.length - 1]);
  const updated = await withPermissionHistory(client, { ids: [permissionId] }, actor, () => client.query(
    `UPDATE user_permission
     SET level = COALESCE($1, level),
         role = COALESCE($2, role),
         school_codes = $3,
         regions = $4,
         program_ids = COALESCE($5, program_ids),
         read_only = COALESCE($6, read_only),
         full_name = $7,
         updated_at = NOW()
     WHERE id = $8 AND revoked_at IS NULL`,
    updateParams
  ), "edited in Admin → Users");
  // A removed (revoked) user isn't edited; re-adding them re-grants the row.
  if (updated.rowCount === 0) return false;

  if (!userRole || userRole === "teacher" || !Number.isSafeInteger(targetUserId)) return true;

  await endIneligibleHolisticMappings(
    client,
    targetUserId,
    "mentor_role_changed",
    true
  );
  return true;
}

function patchResponse(updated: boolean) {
  return updated
    ? NextResponse.json({ success: true })
    : NextResponse.json({ error: "User not found" }, { status: 404 });
}

type StoredPermission = NonNullable<Awaited<ReturnType<typeof storedPermission>>>;

interface SeatedUser {
  isSeated: boolean;
  targetUserId: number;
}

const SEATED_SCOPE_ERROR =
  "This user is assigned to a centre, so their school scope is derived from that centre and can't be edited here. Change their centre assignment instead.";

function invalidRequest(body: UserPatchBody) {
  if (body.role !== undefined && !isUserRole(body.role)) {
    return NextResponse.json({ error: "Invalid role" }, { status: 400 });
  }
  const isHolisticAdmin = body.role === "holistic_mentorship_admin";
  return validatePatch(
    body,
    isHolisticAdmin ||
      isPmuRole(body.role) ||
      isBlendedRole(body.role) ||
      isAlumniRole(body.role) ||
      isCommsRole(body.role)
  );
}

// Centre seats are the source of truth for a seated user's school scope
// (staff-admin clears school_codes/regions on assignment; resolveScope derives
// schools from the seat). Editing explicit scope here would re-introduce the
// over-grant / move-doesn't-revoke staleness, so it's disabled for seated
// users: reject any attempt to set school_codes/regions, and keep both NULL.
async function seatedUser(id: string): Promise<SeatedUser> {
  const seated = await query<{ one: number; user_id: number | string }>(
    `SELECT 1 AS one, up.user_id
     FROM centre_positions cp
     JOIN user_permission up ON up.user_id = cp.user_id
     WHERE up.id = $1 AND cp.deleted_at IS NULL
     LIMIT 1`,
    [id]
  );
  return { isSeated: seated.length > 0, targetUserId: Number(seated[0]?.user_id) };
}

// The seat check above joins on user_id only; a row Admin created carries just
// an email, so also look the seat up by the stored email.
async function seatTakenByEitherLink(isSeated: boolean, stored: StoredPermission | null) {
  if (isSeated) return true;
  return Boolean(stored?.email && (await isSeatedEmail(stored.email)));
}

function wantsScopeEdit({ school_codes, regions }: UserPatchBody) {
  return (
    (Array.isArray(school_codes) && school_codes.length > 0) ||
    (Array.isArray(regions) && regions.length > 0)
  );
}

// A PMU row is validated as the stored row with the body merged over it, so
// a role-only change can't leave a multi-school Govt School User behind. A
// Blended Learning row needs the stored role too, so an edit that doesn't name
// the role still keeps it scope-free. An Alumni Manager needs the stored email
// for the seat check.
async function storedForPinnedRoleCheck(id: string, role: string | undefined) {
  return role === undefined || isPmuRole(role) || isBlendedRole(role) || isAlumniRole(role) || isCommsRole(role)
    ? storedPermission(id)
    : null;
}

// The 409 for seating a role that can't hold a centre seat, if any.
function seatedRoleError(role: string | undefined) {
  if (isPmuRole(role)) return PMU_SEATED_ERROR;
  if (isBlendedRole(role)) return BLENDED_SEATED_ERROR;
  // Alumni Managers ignore seats (ADR 0008), so a seated one would reach nothing.
  if (isAlumniRole(role)) return ALUMNI_SEATED_ERROR;
  if (isCommsRole(role)) return COMMS_SEATED_ERROR;
  return null;
}

/**
 * The 409s for a seated target. The role seat rules run before the
 * seated-scope rule, so a seated user given a PMU, Blended Learning or Alumni
 * Manager role always gets that role's error, even when the body also carries
 * school_codes/regions.
 */
async function seatConflict(
  body: UserPatchBody,
  effectiveRole: string | undefined,
  seat: SeatedUser,
  stored: StoredPermission | null,
) {
  const roleError = seatedRoleError(effectiveRole);
  if (roleError && (await seatTakenByEitherLink(seat.isSeated, stored))) {
    return NextResponse.json({ error: roleError }, { status: 409 });
  }
  if (seat.isSeated && wantsScopeEdit(body)) {
    return NextResponse.json({ error: SEATED_SCOPE_ERROR }, { status: 409 });
  }
  return null;
}

function movingOffPinnedRoleError(role: string) {
  if (isPmuRole(role)) return "program_ids is required when moving a user off a PMU role";
  if (isBlendedRole(role)) return "program_ids is required when moving a user off a Blended Learning role";
  if (isAlumniRole(role)) return "program_ids is required when moving a user off the Alumni Manager role";
  if (isCommsRole(role)) return "program_ids is required when moving a user off the Comms role";
  return null;
}

/**
 * Moving off a PMU, Blended Learning or Alumni Manager role must say which
 * programs the user gets; otherwise the stored [64] (or none) would silently
 * carry over.
 */
async function missingProgramsError(id: string, body: UserPatchBody, stored: StoredPermission | null, isAlumni: boolean) {
  if (body.program_ids !== undefined || body.role === "holistic_mentorship_admin" || isAlumni) return null;
  const current = stored ?? (await storedPermission(id));
  const error = current && movingOffPinnedRoleError(current.role);
  return error ? NextResponse.json({ error }, { status: 400 }) : null;
}

async function isLivePermission(id: string) {
  const rows = await query<{ id: number }>(
    `SELECT id FROM user_permission WHERE id = $1 AND revoked_at IS NULL`,
    [id]
  );
  return rows.length > 0;
}

async function applyPatch(id: string, body: UserPatchBody, actor: HistoryActor) {
  // A removed user is re-added, not edited; refuse before any other check reads
  // the removed row.
  if (!(await isLivePermission(id))) return patchResponse(false);
  const seat = await seatedUser(id);
  const stored = await storedForPinnedRoleCheck(id, body.role);
  const effectiveRole = body.role ?? stored?.role;

  const conflict = await seatConflict(body, effectiveRole, seat, stored);
  if (conflict) return conflict;

  if (isPmuRole(effectiveRole)) return updatePmuUser(id, body, effectiveRole, stored, seat, actor);
  // Comms stores the same scope-free row as Blended Learning (BLENDED_ROW).
  if (isBlendedRole(effectiveRole) || isCommsRole(effectiveRole)) return updateBlendedUser(id, body, seat, actor);

  const isAlumni = isAlumniRole(effectiveRole);
  const missing = await missingProgramsError(id, body, stored, isAlumni);
  if (missing) return missing;
  return updateStandardUser(id, body, seat, isAlumni, actor);
}

async function updatePmuUser(
  id: string,
  body: UserPatchBody,
  role: PmuRole,
  stored: StoredPermission | null,
  seat: SeatedUser,
  actor: HistoryActor
) {
  const { school_codes, regions } = body;
  const resolved = await resolvePmuRow({
    role,
    level: body.level ?? stored?.level,
    school_codes: school_codes !== undefined ? school_codes : stored?.school_codes,
    regions: regions !== undefined ? regions : stored?.regions,
  });
  if (!resolved.ok) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  const { row } = resolved;
  const updated = await withTransaction((client) =>
    updatePermission(
      client,
      [row.level, body.role, row.school_codes, row.regions, row.program_ids,
        body.read_only, body.full_name ?? null, id],
      body.role,
      seat.targetUserId,
      actor
    )
  );
  return patchResponse(updated);
}

// Blended Learning rows never carry School scope or Programs.
async function updateBlendedUser(id: string, body: UserPatchBody, seat: SeatedUser, actor: HistoryActor) {
  const updated = await withTransaction((client) =>
    updatePermission(
      client,
      [BLENDED_ROW.level, body.role, BLENDED_ROW.school_codes, BLENDED_ROW.regions,
        BLENDED_ROW.program_ids, body.read_only, body.full_name ?? null, id],
      body.role,
      seat.targetUserId,
      actor
    )
  );
  return patchResponse(updated);
}

async function updateStandardUser(
  id: string,
  body: UserPatchBody,
  seat: SeatedUser,
  isAlumni: boolean,
  actor: HistoryActor
) {
  const userRole = body.role;
  const isHolisticAdmin = userRole === "holistic_mentorship_admin";
  const clearExplicitScope = isHolisticAdmin || seat.isSeated;
  const updateParams = [
    isHolisticAdmin ? 3 : body.level,
    userRole,
    explicitScope(body.school_codes, clearExplicitScope),
    explicitScope(body.regions, clearExplicitScope),
    // Alumni Managers reach alumni by School, never by Program (ADR 0008).
    isAlumni ? [] : assignedPrograms(body.program_ids, isHolisticAdmin),
    body.read_only,
    body.full_name ?? null,
    id,
  ];
  const updated = await withTransaction((client) =>
    updatePermission(client, updateParams, userRole, seat.targetUserId, actor)
  );

  return patchResponse(updated);
}

// DELETE /api/admin/users/[id] - Remove a user's access.
// Revokes rather than deleting the row, so its change history survives; every
// access check reads only live (revoked_at IS NULL) rows. Re-adding the email
// re-grants this same row.
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const access = await requireAdminApiAccess({ forWrite: true });
  const { id } = await params;
  if (!access.ok) return access.response;

  // Prevent deleting yourself
  const userToDelete = await query<{ email: string; user_id: number | null; revoked?: boolean }>(
    `SELECT up.email,
            COALESCE(up.user_id, u.id) AS user_id,
            up.revoked_at IS NOT NULL AS revoked
     FROM user_permission up
     LEFT JOIN "user" u
       ON up.user_id IS NULL
      AND LOWER(u.email) = LOWER(up.email)
     WHERE up.id = $1
     ORDER BY u.id
     LIMIT 1`,
    [id]
  );

  if (userToDelete.length > 0 && userToDelete[0].email.toLowerCase() === access.email.toLowerCase()) {
    return NextResponse.json(
      { error: "Cannot delete your own account" },
      { status: 400 }
    );
  }

  // Already removed: nothing to do. (Their user_id may belong to someone
  // re-added under another row, whose seats must not be touched.)
  if (userToDelete[0]?.revoked) {
    return NextResponse.json({ success: true });
  }

  // Removing a user also frees their centre seats: soft-delete the person's
  // active centre_positions so they vacate the centre (and stop appearing in
  // Staff Management). We deliberately do NOT delete the teacher/staff/user
  // rows — those live in the shared db-service DB and may be referenced by
  // other systems; the roster already hides them once no live permission
  // exists, and a later re-add reactivates the dormant record.
  const targetUserId = userToDelete[0]?.user_id ?? null;
  const actor = historyActor(access.email);
  await withTransaction(async (client) => {
    // Revoke first: if the row was already revoked (a double submit, or a
    // re-add in between), stop, so another live row's seats aren't touched.
    const revoked = await withPermissionHistory(
      client,
      { ids: [Number(id)] },
      actor,
      () =>
        client.query(
          `UPDATE user_permission SET revoked_at = now(), updated_at = now()
           WHERE id = $1 AND revoked_at IS NULL`,
          [id]
        ),
      "removed in Admin → Users"
    );
    if (!revoked.rowCount || targetUserId == null) return;
    await endIneligibleHolisticMappings(
      client,
      Number(targetUserId),
      "mentor_access_revoked",
      true
    );
    const seats = await client.query<{ id: number }>(
      `UPDATE centre_positions SET deleted_at = now(), updated_at = now()
       WHERE user_id = $1 AND deleted_at IS NULL
       RETURNING id`,
      [targetUserId]
    );
    // No date is asked for here: today, or the seat's last recorded date if
    // that is later, so the period never ends before it starts.
    await appendSeatHistory(
      client,
      seats.rows.map((row) => Number(row.id)),
      {
        action: "deleted",
        userId: Number(targetUserId),
        notBeforeLast: true,
        reason: "user removed in Admin → Users",
      },
      actor
    );
  });

  return NextResponse.json({ success: true });
}

// PATCH /api/admin/users/[id] - Update user
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const access = await requireAdminApiAccess({ forWrite: true });
  const { id } = await params;
  if (!access.ok) return access.response;

  try {
    const body = (await request.json()) as UserPatchBody;
    const invalid = invalidRequest(body);
    if (invalid) return invalid;
    return await applyPatch(id, body, historyActor(access.email));
  } catch (error) {
    console.error("Error updating user:", error);
    return NextResponse.json(
      { error: "Failed to update user" },
      { status: 500 }
    );
  }
}
