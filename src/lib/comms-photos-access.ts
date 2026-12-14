import { query } from "./db";
import {
  getCommsPhotosPermission,
  getFeatureAccess,
  isCentreSeated,
  type UserPermission,
} from "./permissions";
import { isCommsRole } from "./constants";
import { getCentre, type Place } from "./comms-photos";

// The one access decision for centre photos (lms-photos v1). Every comms photo
// page, route and the MCP tool call this first.
//
// - The "comms_photos" feature decides whether the user sees photos at all
//   (view) and may upload, replace or delete (edit; read_only downgrades).
// - Comms and admins reach every photo.
// - Everyone else reaches photos only through their centre seats, the way they
//   reach the rest of the LMS (Pritam, 14 Dec 2026): a seat at a centre reaches
//   that centre's photos and the School-only photos of its School; a
//   visit-manager seat (APM / PM / SPM / PH) reaches every photo at the centre's
//   School, as for visits. No seat, no photos, whatever the School list or level.
//   Portraits filed only under a School need a visit-manager seat there: a
//   centre seat sees its own students' portraits through the centre.

export type CommsPhotosPlace = {
  kind: Place["kind"];
  id: number;
  name: string;
  /** The School of a centre (null for a city centre), or the School itself. */
  school_id: number | null;
};

export type Reach =
  | { all: true }
  | { all: false; centres: Set<number>; seatSchools: Set<number>; managedSchools: Set<number> };

export type CommsPhotosUser = { email: string; permission: UserPermission; canEdit: boolean; reach: Reach };

export type CommsPhotosAccess =
  | ({ ok: true; place: CommsPhotosPlace } & CommsPhotosUser)
  | { ok: false; status: 401 | 403 | 404; error: string };

type SessionLike = { user?: { email?: string | null } | null } | null;

/** Where a photo or event is filed. */
export type Filed = {
  kind?: string;
  school_id: number | null;
  centre_id: number | null;
  centre_school_id: number | null;
};

function seesAllPhotos(permission: UserPermission | null): boolean {
  return !!permission && (isCommsRole(permission.role) || permission.role === "admin");
}

const NO_REACH: Reach = { all: false, centres: new Set(), seatSchools: new Set(), managedSchools: new Set() };

export async function loadReach(permission: UserPermission): Promise<Reach> {
  if (seesAllPhotos(permission)) return { all: true };
  if (!isCentreSeated(permission)) return NO_REACH;
  const centres = new Set([...(permission.scope!.centres as Set<number>)]);
  const managedCodes = [...(permission.scope?.visitManagedSchools ?? [])];
  const [seatRows, managedRows] = await Promise.all([
    query<{ id: number }>(
      `SELECT DISTINCT school_id::int AS id FROM centres WHERE id = ANY($1::bigint[]) AND school_id IS NOT NULL`,
      [[...centres]],
    ),
    managedCodes.length
      ? query<{ id: number }>(`SELECT id::int AS id FROM school WHERE code = ANY($1::text[])`, [managedCodes])
      : Promise.resolve([]),
  ]);
  return {
    all: false,
    centres,
    seatSchools: new Set(seatRows.map((r) => Number(r.id))),
    managedSchools: new Set(managedRows.map((r) => Number(r.id))),
  };
}

export function reachesFiled(reach: Reach, filed: Filed): boolean {
  if (reach.all) return true;
  const school = filed.school_id ?? filed.centre_school_id;
  if (school !== null && reach.managedSchools.has(school)) return true;
  if (filed.centre_id !== null) return reach.centres.has(filed.centre_id);
  return filed.kind !== "student_portrait" && filed.school_id !== null && reach.seatSchools.has(filed.school_id);
}

// A School page needs all-photo access or a visit-manager seat there (centre
// staff use their centre's page); a Centre page, a seat at it or a
// visit-manager seat at its School.
export function reachesPlace(reach: Reach, place: CommsPhotosPlace): boolean {
  if (reach.all) return true;
  if (place.kind === "school") return reach.managedSchools.has(place.id);
  return reach.centres.has(place.id) || (place.school_id !== null && reach.managedSchools.has(place.school_id));
}

// The feature gate plus the user's reach, for routes not about one page.
export async function resolveCommsPhotosUser(
  session: SessionLike,
): Promise<({ ok: true } & CommsPhotosUser) | { ok: false; status: 401 | 403 }> {
  const email = session?.user?.email;
  if (!email) return { ok: false, status: 401 };
  const permission = await getCommsPhotosPermission(email);
  const access = getFeatureAccess(permission, "comms_photos");
  if (!permission || !access.canView) return { ok: false, status: 403 };
  return { ok: true, email, permission, canEdit: access.canEdit, reach: await loadReach(permission) };
}

export async function resolveCommsPhotosAccess(
  session: SessionLike,
  options: { place: Place; write?: boolean },
): Promise<CommsPhotosAccess> {
  const user = await resolveCommsPhotosUser(session);
  if (!user.ok) return { ok: false, status: user.status, error: user.status === 401 ? "Unauthorized" : "Forbidden" };
  if (options.write && !user.canEdit) return { ok: false, status: 403, error: "Forbidden" };
  const place = await readPlace(options.place);
  if (!place || !reachesPlace(user.reach, place)) return { ok: false, status: 404, error: "Not found" };
  return { ...user, place };
}

export async function readPlace(place: Place): Promise<CommsPhotosPlace | null> {
  if (!Number.isSafeInteger(place.id) || place.id <= 0) return null;
  if (place.kind === "centre") {
    const centre = await getCentre(place.id);
    return centre ? { kind: "centre", id: centre.id, name: centre.name, school_id: centre.school_id } : null;
  }
  const rows = await query<{ id: number; name: string }>(`SELECT id::int AS id, name FROM school WHERE id = $1`, [
    place.id,
  ]);
  return rows[0] ? { kind: "school", id: rows[0].id, name: rows[0].name, school_id: rows[0].id } : null;
}

// The pages a user can open, for /photos: every School and city centre for
// all-photo users (they search it), else their visit-managed Schools and seat centres.
export async function reachablePlaces(reach: Reach): Promise<CommsPhotosPlace[]> {
  if (reach.all) {
    // Every School, plus city centres (no School page covers them).
    return query<CommsPhotosPlace>(
      `SELECT 'school' AS kind, id::int AS id, name, id::int AS school_id FROM school
       UNION ALL
       SELECT 'centre', id::int, name, NULL FROM centres WHERE school_id IS NULL AND is_active
       ORDER BY name`,
    );
  }
  const [centres, schools] = await Promise.all([
    reach.centres.size
      ? query<CommsPhotosPlace>(
          `SELECT 'centre' AS kind, id::int AS id, name, school_id::int AS school_id FROM centres
           WHERE id = ANY($1::bigint[]) ORDER BY name`,
          [[...reach.centres]],
        )
      : Promise.resolve([]),
    reach.managedSchools.size
      ? query<CommsPhotosPlace>(
          `SELECT 'school' AS kind, id::int AS id, name, id::int AS school_id FROM school
           WHERE id = ANY($1::bigint[]) ORDER BY name`,
          [[...reach.managedSchools]],
        )
      : Promise.resolve([]),
  ]);
  return [...schools, ...centres];
}
