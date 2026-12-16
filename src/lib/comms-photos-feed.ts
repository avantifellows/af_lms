import { timingSafeEqual } from "node:crypto";

import { query } from "./db";
import { eventPhotoConsent, studentsWithMediaConsent } from "./comms-photos";

// The CRM's change feed of centre photos (lms-photos v1). Read-only, called
// with a service token (COMMS_PHOTOS_FEED_TOKEN), nightly. A photo's change
// time is the later of its updated_at (upload, tagging, event rename, delete
// all bump it) and the last change to a Media Consent Form of a student in it,
// so paging by (change time, id) from a cursor sees every change, consent
// included; deleted photos come back as tombstones the CRM must erase.
// Timestamps have no time zone and are UTC; the query never converts them. No download links: the CRM reads
// s3_key / preview_key with its own read-only key, which is denied photos/deleted/.

export const FEED_PAGE_SIZE = 500;

export function feedTokenMatches(header: string | null): boolean {
  const expected = (process.env.COMMS_PHOTOS_FEED_TOKEN ?? "").trim();
  if (!expected || !header?.startsWith("Bearer ")) return false; // blank token: feed off
  const given = Buffer.from(header.slice("Bearer ".length).trim());
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

type Cursor = { at: string; id: number };

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.at}|${c.id}`).toString("base64url");
}

export function decodeCursor(raw: string | null): Cursor | null | false {
  if (!raw) return null;
  const [at, id] = Buffer.from(raw, "base64url").toString().split("|");
  const n = Number(id);
  if (!at || Number.isNaN(Date.parse(at)) || !Number.isSafeInteger(n)) return false;
  return { at, id: n };
}

interface FeedRow {
  id: number;
  kind: string;
  deleted_at: string | null;
  updated_at: string;
  updated_at_cursor: string;
  school_id: number | null;
  school_code: string | null;
  school_name: string | null;
  centre_id: number | null;
  centre_name: string | null;
  student_id: number | null;
  student_programme_id: string | null;
  variant: string | null;
  event_id: number | null;
  event_name: string | null;
  event_held_on: string | null;
  description: string | null;
  taken_on: string | null;
  s3_key: string;
  preview_key: string | null;
  md5: string;
  mime_type: string;
  width: number | null;
  height: number | null;
  tagged_student_ids: number[];
  tagged_programme_ids: (string | null)[];
}

export async function readFeed(cursor: Cursor | null) {
  const rows = await query<FeedRow>(
    `WITH changes AS (
       SELECT p.id, GREATEST(p.updated_at, (
         SELECT max(COALESCE(d.deleted_at, d.updated_at)) FROM lms_student_documents d
         WHERE d.document_type = 'media_consent_form'
           AND (d.student_id = p.student_id
                OR d.student_id IN (SELECT ps.student_id FROM comms_photo_students ps WHERE ps.photo_id = p.id))
       )) AS changed_at
       FROM comms_photos p
     )
     SELECT p.id::int AS id, p.kind, p.deleted_at, ch.changed_at AS updated_at,
       to_char(ch.changed_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS updated_at_cursor,
       p.school_id::int AS school_id, sch.code AS school_code, sch.name AS school_name,
       p.centre_id::int AS centre_id, c.name AS centre_name,
       p.student_id::int AS student_id, st.student_id AS student_programme_id, p.variant,
       p.event_id::int AS event_id, e.name AS event_name, to_char(e.held_on, 'YYYY-MM-DD') AS event_held_on,
       p.description, to_char(p.taken_on, 'YYYY-MM-DD') AS taken_on,
       p.s3_key, p.preview_key, p.md5, p.mime_type, p.width, p.height,
       COALESCE((SELECT array_agg(ps.student_id::int ORDER BY ps.student_id)
                 FROM comms_photo_students ps WHERE ps.photo_id = p.id), '{}') AS tagged_student_ids,
       COALESCE((SELECT array_agg(ts.student_id ORDER BY ps.student_id)
                 FROM comms_photo_students ps JOIN student ts ON ts.id = ps.student_id
                 WHERE ps.photo_id = p.id), '{}') AS tagged_programme_ids
     FROM changes ch
     JOIN comms_photos p ON p.id = ch.id
     LEFT JOIN school sch ON sch.id = COALESCE(p.school_id, (SELECT school_id FROM centres WHERE id = p.centre_id))
     LEFT JOIN centres c ON c.id = p.centre_id
     LEFT JOIN student st ON st.id = p.student_id
     LEFT JOIN comms_photo_events e ON e.id = p.event_id
     -- Rows changed in the last two minutes wait for the next page, so a slow
     -- transaction that commits an older change time is not skipped by the cursor.
     WHERE ch.changed_at < (now() AT TIME ZONE 'UTC') - interval '2 minutes'
       AND ($1::timestamp IS NULL OR (ch.changed_at, p.id) > ($1::timestamp, $2::bigint))
     ORDER BY ch.changed_at, p.id
     LIMIT $3`,
    [cursor?.at ?? null, cursor?.id ?? 0, FEED_PAGE_SIZE],
  );
  const people = rows.flatMap((r) => [...(r.student_id ? [r.student_id] : []), ...r.tagged_student_ids]);
  const consent = await studentsWithMediaConsent(people);
  const last = rows[rows.length - 1];
  return {
    // An empty page hands back the cursor it was given, so a consumer that
    // stores next_cursor never restarts from the beginning.
    next_cursor: last ? encodeCursor({ at: last.updated_at_cursor, id: last.id }) : cursor ? encodeCursor(cursor) : null,
    has_more: rows.length === FEED_PAGE_SIZE,
    photos: rows.map((r) =>
      r.deleted_at
        ? { id: r.id, deleted: true, deleted_at: r.deleted_at, updated_at: r.updated_at }
        : {
            id: r.id,
            deleted: false,
            kind: r.kind,
            updated_at: r.updated_at,
            // Where it is filed: a School, a centre, or both. For a centre-only
            // photo the School is the centre's (null for a city centre).
            school: r.school_id || r.school_code ? { id: r.school_id, code: r.school_code, name: r.school_name } : null,
            centre: r.centre_id ? { id: r.centre_id, name: r.centre_name } : null,
            event: r.event_id ? { id: r.event_id, name: r.event_name, held_on: r.event_held_on } : null,
            student_id: r.student_id,
            student_programme_id: r.student_programme_id,
            variant: r.variant,
            description: r.description,
            taken_on: r.taken_on,
            tagged_student_ids: r.tagged_student_ids,
            // Same students as tagged_student_ids, with their programme Student IDs.
            tagged_students: r.tagged_student_ids.map((id, i) => ({ id, student_programme_id: r.tagged_programme_ids[i] ?? null })),
            // ok | missing | unknown (an event photo nobody has tagged yet).
            consent_status: r.student_id
              ? consent.has(r.student_id)
                ? "ok"
                : "missing"
              : eventPhotoConsent(r.tagged_student_ids, consent),
            // Students in the photo with no Media Consent Form on record.
            missing_consent_student_ids: [...(r.student_id ? [r.student_id] : []), ...r.tagged_student_ids].filter(
              (id) => !consent.has(id),
            ),
            s3_key: r.s3_key,
            preview_key: r.preview_key,
            md5: r.md5,
            mime_type: r.mime_type,
            width: r.width,
            height: r.height,
          },
    ),
  };
}
