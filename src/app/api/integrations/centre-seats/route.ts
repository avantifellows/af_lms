import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkIntegrationToken } from "@/lib/integration-token";

/**
 * GET /api/integrations/centre-seats — every Staff Management seat (centre_positions) with its
 * centre, occupant and change history, for the FY28 budgeting app (budget-fy28), which shows each
 * centre's seats next to its budget and will cost people to centres from them.
 *
 * Auth: `Authorization: Bearer $INTEGRATION_CENTRE_SEATS_TOKEN` (no user session; 503 when the
 * secret isn't set). Read-only. No emails leave this route: occupants come with name and AF code, and
 * the admins who made changes (`updated_by`, history `by`) are dropped. History `reason` is a fixed
 * label set by the LMS ("exit", "user removed in Admin → Users"), not typed text, so it is sent.
 * Seat `notes` may be shown to the caller's users.
 *
 * By default only live seats at active centres. `include_deleted=1` (or `true`) is the historical
 * view: deleted seats (with `deleted_at`) and seats at inactive centres too, marked by
 * `centre.is_active`, whose history still says who sat where and when.
 *
 * Timestamps are `timestamp without time zone` written with now() on a UTC database, so they are
 * labelled UTC ("Z").
 */

interface SeatRow {
  id: string;
  role: string;
  centre_id: string;
  centre_name: string;
  centre_is_active: boolean | null;
  program_id: string | null;
  program_name: string | null;
  user_id: string | null;
  first_name: string | null;
  last_name: string | null;
  teacher_code: string | null;
  staff_code: string | null;
  subject: string | null;
  hr_code: string | null;
  notes: string | null;
  inserted_at: string;
  updated_at: string;
  deleted_at: string | null;
  history: unknown[];
}

const SEATS_SQL = `
SELECT cp.id::text, cp.role, c.id::text AS centre_id, c.name AS centre_name, c.is_active AS centre_is_active,
       pr.id::text AS program_id, pr.name AS program_name,
       cp.user_id::text, u.first_name, u.last_name,
       t.teacher_id AS teacher_code, s.employee_code AS staff_code,
       (SELECT e->>'subject' FROM jsonb_array_elements(sub.name) e WHERE e->>'lang_code' = 'en' LIMIT 1) AS subject,
       cp.hr_code, cp.notes,
       to_char(cp.inserted_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS inserted_at,
       to_char(cp.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
       to_char(cp.deleted_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS deleted_at,
       cp.history
  FROM centre_positions cp
  JOIN centres c        ON c.id = cp.centre_id
  LEFT JOIN program pr  ON pr.id = c.program_id
  LEFT JOIN "user" u    ON u.id = cp.user_id
  -- teacher.user_id isn't unique: take one row per person (a row with an AF code first, then the AF teacher row),
  -- so a seat is never returned twice.
  LEFT JOIN LATERAL (
       SELECT tt.teacher_id, tt.subject_id FROM teacher tt
        WHERE tt.user_id = cp.user_id
        ORDER BY (tt.teacher_id IS NULL), tt.is_af_teacher DESC NULLS LAST, tt.id
        LIMIT 1) t ON true
  LEFT JOIN staff s     ON s.user_id = cp.user_id
  LEFT JOIN subject sub ON sub.id = t.subject_id
 WHERE ($1::boolean OR (cp.deleted_at IS NULL AND c.is_active IS TRUE))
 ORDER BY c.name, cp.role, cp.id`;

// History entries carry the acting admin's email in `by`; the caller gets the change, not who made it.
function withoutActor(entry: unknown): unknown {
  if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return entry;
  const rest: Record<string, unknown> = { ...(entry as Record<string, unknown>) };
  delete rest.by;
  return rest;
}

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const auth = checkIntegrationToken(
    request.headers.get("authorization"),
    process.env.INTEGRATION_CENTRE_SEATS_TOKEN
  );
  if (auth === "disabled") {
    return NextResponse.json({ error: "Not configured" }, { status: 503, headers: NO_STORE });
  }
  if (auth === "denied") {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { ...NO_STORE, "WWW-Authenticate": "Bearer" } }
    );
  }

  const flag = request.nextUrl.searchParams.get("include_deleted")?.trim().toLowerCase();
  if (flag !== undefined && !["", "0", "1", "true", "false"].includes(flag)) {
    return NextResponse.json(
      { error: "include_deleted must be 1, true, 0 or false" },
      { status: 400, headers: NO_STORE }
    );
  }
  const includeDeleted = flag === "1" || flag === "true";

  let rows: SeatRow[];
  try {
    rows = await query<SeatRow>(SEATS_SQL, [includeDeleted]);
  } catch (error) {
    console.error("[integrations/centre-seats]", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500, headers: NO_STORE });
  }

  const seats = rows.map((r) => {
    const name = [r.first_name, r.last_name].map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
    return {
      id: Number(r.id),
      role: r.role,
      centre: {
        id: Number(r.centre_id),
        name: r.centre_name,
        is_active: r.centre_is_active === true,
        program: r.program_id ? { id: Number(r.program_id), name: r.program_name } : null,
      },
      occupant: r.user_id
        ? {
            user_id: Number(r.user_id),
            name,
            // AF code: teachers carry it on `teacher`, non-teaching staff on `staff`.
            af_code: r.teacher_code ?? r.staff_code ?? null,
            subject: r.subject ?? null,
          }
        : null,
      hr_code: r.hr_code,
      notes: r.notes,
      inserted_at: r.inserted_at,
      updated_at: r.updated_at,
      deleted_at: r.deleted_at,
      history: (r.history ?? []).map(withoutActor),
    };
  });

  return NextResponse.json(
    { generated_at: new Date().toISOString(), seats },
    { headers: NO_STORE }
  );
}
