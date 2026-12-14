import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { canAccessSchool, getFeatureAccess, getResolvedPermission } from "@/lib/permissions";
import type { Feature, UserPermission } from "@/lib/permissions";
import { query } from "@/lib/db";
import { isPmuRole } from "@/lib/constants";

interface SchoolInfo {
  id: string;
  code: string;
  name: string;
  region: string | null;
  af_school_category?: string | null;
}

type AuthResult =
  | {
      authorized: true;
      school: SchoolInfo;
      /**
       * True when the caller's `user_permission.read_only` flag is set. School
       * access says nothing about *changing* things — a read-only admin still
       * passes `canAccessSchool` — so routes that trigger work (report
       * generation, retries) pass `requireEdit`, and views consult this to
       * render the same verdict.
       */
      readOnly: boolean;
      /**
       * The caller's resolved permission row, so
       * routes can apply role rules — e.g. the PMU Performance pin — without
       * resolving it again.
       */
      permission?: UserPermission | null;
    }
  | { authorized: false; response: NextResponse };

// `requireEdit`: additionally refuse read-only callers with 403.
// `feature`: additionally refuse callers whose role can't view that feature
// (e.g. performance for holistic_mentorship_admin), so the API enforces what
// the page would otherwise only hide.
export async function authorizeSchoolAccess(
  udise: string,
  options?: { requireEdit?: boolean; feature?: Feature },
): Promise<AuthResult> {
  const session = await getSession();
  if (!session) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const schools = await query<SchoolInfo>(
    `SELECT id, code, name, region, af_school_category FROM school WHERE udise_code = $1 OR code = $1`,
    [udise]
  );
  const school = schools[0];
  if (!school) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "School not found" }, { status: 404 }),
    };
  }

  const email = session.user?.email || null;
  const hasAccess = await canAccessSchool(
    email,
    school.code,
    school.region || undefined
  );
  if (!hasAccess) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    };
  }

  const permission = email ? await getResolvedPermission(email) : null;
  // PMU roles are NVS-only, so non-JNV schools are out of scope (as on the School page).
  if (isPmuRole(permission?.role) && school.af_school_category !== "JNV") {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    };
  }
  if (options?.feature && !getFeatureAccess(permission ?? null, options.feature).canView) {
    return {
      authorized: false,
      response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
    };
  }
  const readOnly = permission?.read_only === true;
  if (options?.requireEdit && readOnly) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: "Read-only access cannot perform this action" },
        { status: 403 },
      ),
    };
  }

  return { authorized: true, school, readOnly, permission };
}

/**
 * `authorizeSchoolAccess` with a feature, for a School tab that exists only
 * for NVS Schools: in this order, signed in (401), School exists (404), School
 * access + the feature's view (403), School is JNV (403 for every role, Admin
 * included). Run before any data read; hiding the tab is not the gate.
 */
export async function authorizeJnvSchoolAccess(udise: string, feature: Feature): Promise<AuthResult> {
  const auth = await authorizeSchoolAccess(udise, { feature });
  if (!auth.authorized || auth.school.af_school_category === "JNV") return auth;
  return {
    authorized: false,
    response: NextResponse.json({ error: "Access denied" }, { status: 403 }),
  };
}
