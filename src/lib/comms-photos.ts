import type { PoolClient } from "pg";

import { query, withTransaction } from "./db";

// Centre photos (lms-photos v1): student portraits and centre events. Tables
// comms_photos, comms_photo_events, comms_photo_students live in db-service's
// migration; the LMS owns and writes them directly. Every caller checks
// access first (src/lib/comms-photos-access.ts); nothing here does.
//
// A photo or event belongs to a School, a Centre, or both (a city centre has
// no School). Timestamps are written in UTC (columns have no time zone).

const NOW = "(now() AT TIME ZONE 'UTC')";

// Where a page's photos live: a School page or a Centre page.
export type Place = { kind: "school" | "centre"; id: number };

const PORTRAIT_VARIANTS = ["colour", "bnw", "cutout"] as const;
export type PortraitVariant = (typeof PORTRAIT_VARIANTS)[number];
export type PhotoKind = "student_portrait" | "event";

export function isPortraitVariant(v: unknown): v is PortraitVariant {
  return typeof v === "string" && (PORTRAIT_VARIANTS as readonly string[]).includes(v);
}

export type Actor = { email: string; userId: number | null };

export interface CommsPhoto {
  id: number;
  kind: PhotoKind;
  school_id: number | null;
  centre_id: number | null;
  /** The centre's School, for a photo filed under a centre (access and the CRM). */
  centre_school_id: number | null;
  student_id: number | null;
  variant: PortraitVariant | null;
  event_id: number | null;
  description: string | null;
  taken_on: string | null;
  s3_key: string;
  preview_key: string | null;
  md5: string;
  mime_type: string;
  byte_size: number;
  width: number | null;
  height: number | null;
  source: string;
  uploaded_by_email: string;
  inserted_at: string;
}

export interface CommsPhotoEvent {
  id: number;
  school_id: number | null;
  centre_id: number | null;
  centre_school_id: number | null;
  name: string;
  held_on: string | null;
  description: string | null;
  photo_count: number;
  // The newest photo's preview (or original), for the event's card.
  cover: Cover;
}

// A card's thumbnail: the preview (always JPEG) when there is one, else the
// original with its own type. Selected as one JSON value.
const COVER = `json_build_object('key', COALESCE(p.preview_key, p.s3_key),
  'mime', CASE WHEN p.preview_key IS NOT NULL THEN 'image/jpeg' ELSE p.mime_type END)`;
export type Cover = { key: string; mime: string } | null;

const VARIANT_ORDER = `CASE p.variant WHEN 'colour' THEN 0 WHEN 'bnw' THEN 1 ELSE 2 END`;

// Every photo query selects FROM comms_photos p LEFT JOIN centres pc.
const PHOTO_FROM = `comms_photos p LEFT JOIN centres pc ON pc.id = p.centre_id`;
const PHOTO_COLUMNS = `p.id::int AS id, p.kind, p.school_id::int AS school_id, p.centre_id::int AS centre_id,
  pc.school_id::int AS centre_school_id, p.student_id::int AS student_id, p.variant, p.event_id, p.description,
  to_char(p.taken_on, 'YYYY-MM-DD') AS taken_on, p.s3_key, p.preview_key, p.md5, p.mime_type,
  p.byte_size::int AS byte_size, p.width, p.height, p.source, p.uploaded_by_email, p.inserted_at`;

const EVENT_COLUMNS = `e.id::int AS id, e.school_id::int AS school_id, e.centre_id::int AS centre_id,
  ec.school_id::int AS centre_school_id, e.name, to_char(e.held_on, 'YYYY-MM-DD') AS held_on, e.description,
  (SELECT COUNT(*)::int FROM comms_photos p WHERE p.event_id = e.id AND p.deleted_at IS NULL) AS photo_count,
  (SELECT ${COVER} FROM comms_photos p WHERE p.event_id = e.id AND p.deleted_at IS NULL
    ORDER BY p.inserted_at DESC, p.id DESC LIMIT 1) AS cover`;
const EVENT_FROM = `comms_photo_events e LEFT JOIN centres ec ON ec.id = e.centre_id`;

// Rows belonging to a page: on a School page, everything at the School and at
// its centres; on a Centre page, the centre's own rows plus the School-only
// rows of the centre's School.
function placeFilter(alias: "p" | "e", centreAlias: "pc" | "ec", param: string, place: Place): string {
  if (place.kind === "school") return `(${alias}.school_id = ${param} OR ${centreAlias}.school_id = ${param})`;
  return `(${alias}.centre_id = ${param} OR (${alias}.centre_id IS NULL AND ${alias}.school_id =
    (SELECT school_id FROM centres WHERE id = ${param})))`;
}

// --- Consent -----------------------------------------------------------------

// Students with a live Media Consent Form on their Documents tab. No consent
// gate: callers show every photo and flag the students missing from this set.
export async function studentsWithMediaConsent(studentIds: number[]): Promise<Set<number>> {
  const ids = [...new Set(studentIds)];
  if (ids.length === 0) return new Set();
  const rows = await query<{ student_id: number }>(
    `SELECT DISTINCT student_id::int AS student_id FROM lms_student_documents
     WHERE student_id = ANY($1::bigint[]) AND document_type = 'media_consent_form' AND deleted_at IS NULL`,
    [ids],
  );
  return new Set(rows.map((r) => Number(r.student_id)));
}

// --- Students ----------------------------------------------------------------

export interface PhotoStudent {
  id: number;
  student_id: string | null;
  name: string;
  portrait_count: number;
  // Variants on file here, and the S3 key of the one to show on the card
  // (colour, else B&W, else cutout; its preview when there is one).
  variants: string[];
  cover: Cover;
}

// Portraits shown on a page. Unlike events, a centre page never shows a
// School-only portrait: a centre seat doesn't reach those (reachesFiled).
function portraitFilter(place: Place): string {
  return place.kind === "centre" ? "p.centre_id = $1" : placeFilter("p", "pc", "$1", place);
}

// The students a page lists for portraits: a School page, students on the
// School; a Centre page, the centre's students (the centre_students view, as
// the Centre page's roster). Plus anyone whose portrait is filed here.
export async function listPlaceStudents(place: Place): Promise<PhotoStudent[]> {
  const members =
    place.kind === "school"
      ? `SELECT s.id FROM student s
         JOIN group_user gu ON gu.user_id = s.user_id
         JOIN "group" g ON g.id = gu.group_id AND g.type = 'school'
         WHERE g.child_id = $1`
      : `SELECT s.id FROM centre_students cs JOIN student s ON s.user_id = cs.user_id WHERE cs.centre_id = $1`;
  return query<PhotoStudent>(
    `WITH members AS (${members}),
     filed_here AS (
       SELECT DISTINCT p.student_id AS id FROM ${PHOTO_FROM}
       WHERE ${portraitFilter(place)} AND p.kind = 'student_portrait' AND p.deleted_at IS NULL
     )
     SELECT s.id::int AS id, s.student_id,
       TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS name,
       (SELECT COUNT(*)::int FROM ${PHOTO_FROM}
         WHERE p.student_id = s.id AND ${portraitFilter(place)}
           AND p.kind = 'student_portrait' AND p.deleted_at IS NULL) AS portrait_count,
       ARRAY(SELECT p.variant FROM ${PHOTO_FROM}
         WHERE p.student_id = s.id AND ${portraitFilter(place)}
           AND p.kind = 'student_portrait' AND p.deleted_at IS NULL
         ORDER BY ${VARIANT_ORDER}) AS variants,
       (SELECT ${COVER} FROM ${PHOTO_FROM}
         WHERE p.student_id = s.id AND ${portraitFilter(place)}
           AND p.kind = 'student_portrait' AND p.deleted_at IS NULL
         ORDER BY ${VARIANT_ORDER} LIMIT 1) AS cover
     FROM student s JOIN "user" u ON u.id = s.user_id
     WHERE s.id IN (SELECT id FROM members UNION SELECT id FROM filed_here)
     ORDER BY name, s.id`,
    [place.id],
  );
}

// The one active centre at this School whose roster has the student, so a
// portrait uploaded on a School page is also filed under the student's centre
// (centre staff then see it). Null when there is none, or more than one.
export async function studentCentreAt(studentPk: number, schoolId: number): Promise<number | null> {
  const rows = await query<{ id: number }>(
    `SELECT DISTINCT cs.centre_id::int AS id FROM centre_students cs
     JOIN centres c ON c.id = cs.centre_id
     JOIN student s ON s.user_id = cs.user_id
     WHERE s.id = $1 AND c.school_id = $2 AND c.is_active`,
    [studentPk, schoolId],
  );
  return rows.length === 1 ? rows[0].id : null;
}

export interface PhotoCentre {
  id: number;
  name: string;
  school_id: number | null;
}

export async function getCentre(id: number): Promise<PhotoCentre | null> {
  const rows = await query<PhotoCentre>(
    `SELECT id::int AS id, name, school_id::int AS school_id FROM centres WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function studentExists(studentPk: number): Promise<boolean> {
  const rows = await query<{ id: number }>(`SELECT id FROM student WHERE id = $1`, [studentPk]);
  return rows.length > 0;
}

// --- Reads -------------------------------------------------------------------

export async function getPhoto(id: number): Promise<CommsPhoto | null> {
  const rows = await query<CommsPhoto>(
    `SELECT ${PHOTO_COLUMNS} FROM ${PHOTO_FROM} WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

// A student's live portraits wherever they were filed (the MCP tool; access
// is decided per photo's School by the caller).
export async function listStudentPortraits(studentPks: number[]): Promise<CommsPhoto[]> {
  if (studentPks.length === 0) return [];
  return query<CommsPhoto>(
    `SELECT ${PHOTO_COLUMNS} FROM ${PHOTO_FROM}
     WHERE p.student_id = ANY($1::bigint[]) AND p.kind = 'student_portrait' AND p.deleted_at IS NULL
     ORDER BY p.student_id, array_position(ARRAY['colour','bnw','cutout']::text[], p.variant::text)`,
    [studentPks],
  );
}

export async function listEvents(place: Place): Promise<CommsPhotoEvent[]> {
  return query<CommsPhotoEvent>(
    `SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM}
     WHERE ${placeFilter("e", "ec", "$1", place)} AND e.deleted_at IS NULL
     ORDER BY e.held_on DESC NULLS LAST, e.id DESC`,
    [place.id],
  );
}

export async function getEvent(id: number): Promise<CommsPhotoEvent | null> {
  const rows = await query<CommsPhotoEvent>(
    `SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} WHERE e.id = $1 AND e.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

export interface EventPhoto extends CommsPhoto {
  tagged_student_ids: number[];
}

// Media consent for a photo. A portrait: its student's form. An event photo:
// unknown until someone tags who is in it, then missing if any tagged student
// has no form.
export type ConsentStatus = "ok" | "missing" | "unknown";
export function eventPhotoConsent(tagged: number[], consent: Set<number>): ConsentStatus {
  if (tagged.length === 0) return "unknown";
  return tagged.every((id) => consent.has(id)) ? "ok" : "missing";
}

export interface BriefStudent {
  id: number;
  student_id: string | null;
  name: string;
}

export async function listStudentsBrief(ids: number[]): Promise<BriefStudent[]> {
  if (ids.length === 0) return [];
  return query<BriefStudent>(
    `SELECT s.id::int AS id, s.student_id, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS name
     FROM student s JOIN "user" u ON u.id = s.user_id WHERE s.id = ANY($1::bigint[]) ORDER BY name, s.id`,
    [ids],
  );
}

export async function listEventPhotos(eventId: number): Promise<EventPhoto[]> {
  return query<EventPhoto>(
    `SELECT ${PHOTO_COLUMNS},
       COALESCE((SELECT array_agg(ps.student_id::int ORDER BY ps.student_id) FROM comms_photo_students ps
                 WHERE ps.photo_id = p.id), '{}') AS tagged_student_ids
     FROM ${PHOTO_FROM} WHERE p.event_id = $1 AND p.deleted_at IS NULL
     ORDER BY p.taken_on NULLS LAST, p.id`,
    [eventId],
  );
}

// --- Writes ------------------------------------------------------------------

export interface NewPhoto {
  kind: PhotoKind;
  schoolId: number | null;
  centreId: number | null;
  studentId?: number | null;
  variant?: PortraitVariant | null;
  eventId?: number | null;
  description?: string | null;
  takenOn?: string | null;
  s3Key: string;
  previewKey: string | null;
  md5: string;
  mimeType: string;
  byteSize: number;
  width?: number | null;
  height?: number | null;
  source?: string;
  sourceRef?: string | null;
}

// Records an uploaded photo. A portrait replaces the student's live photo of
// the same variant (wherever it is filed: one current portrait per student) in
// the same transaction; the replaced row is returned so the caller moves its
// files to photos/deleted/ after the commit.
export class StalePortraitError extends Error {}

type StoredKeys = { s3_key: string; preview_key: string | null };

// Soft-deletes the student's live portrait of this variant (if any) and
// returns its keys, refusing when it isn't the one the uploader saw.
async function replaceCurrentPortrait(
  client: PoolClient,
  photo: NewPhoto,
  actor: Actor,
  expectReplacing: number | null | undefined,
): Promise<StoredKeys | null> {
  const res = await client.query<{ id: number } & StoredKeys>(
    `UPDATE comms_photos SET deleted_at = ${NOW}, deleted_by_email = $3, deleted_by_user_id = $4, updated_at = ${NOW}
     WHERE student_id = $1 AND variant = $2 AND kind = 'student_portrait' AND deleted_at IS NULL
     RETURNING id::int AS id, s3_key, preview_key`,
    [photo.studentId, photo.variant, actor.email, actor.userId],
  );
  const current = res.rows[0];
  if (expectReplacing !== undefined && (current?.id ?? null) !== expectReplacing) throw new StalePortraitError();
  return current ? { s3_key: current.s3_key, preview_key: current.preview_key } : null;
}

function photoValues(photo: NewPhoto, actor: Actor): unknown[] {
  return [
    photo.kind, photo.schoolId, photo.centreId, photo.studentId ?? null, photo.variant ?? null, photo.eventId ?? null,
    photo.description ?? null, photo.takenOn ?? null, photo.s3Key, photo.previewKey, photo.md5,
    photo.mimeType, photo.byteSize, photo.width ?? null, photo.height ?? null, photo.source ?? "upload",
    photo.sourceRef ?? null, actor.email, actor.userId,
  ];
}

// expectReplacing: the portrait the uploader saw for this student and variant
// (null: none). When given and it no longer matches, nothing is saved
// (StalePortraitError), so a stale screen can't silently replace a newer upload.
export async function recordPhoto(
  photo: NewPhoto,
  actor: Actor,
  expectReplacing?: number | null,
): Promise<{ id: number; replaced: { s3_key: string; preview_key: string | null } | null }> {
  return withTransaction(async (client) => {
    const replaced =
      photo.kind === "student_portrait" ? await replaceCurrentPortrait(client, photo, actor, expectReplacing) : null;
    const res = await client.query<{ id: number }>(
      `INSERT INTO comms_photos
         (kind, school_id, centre_id, student_id, variant, event_id, description, taken_on, s3_key, preview_key,
          md5, mime_type, byte_size, width, height, source, source_ref, uploaded_by_email, uploaded_by_user_id,
          inserted_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19, ${NOW}, ${NOW})
       RETURNING id::int AS id`,
      photoValues(photo, actor),
    );
    return { id: res.rows[0].id, replaced };
  });
}

// Soft-deletes a photo; returns its keys for the caller to move after commit.
export async function deletePhoto(
  id: number,
  actor: Actor,
): Promise<{ s3_key: string; preview_key: string | null } | null> {
  // Lock the photo's event before the photo, the order updateEvent and
  // deleteEvent use (the place trigger would otherwise lock it after the photo,
  // and an event edit at the same moment could deadlock).
  return withTransaction(async (client) => {
    await client.query(
      `SELECT 1 FROM comms_photo_events WHERE id = (SELECT event_id FROM comms_photos WHERE id = $1) FOR SHARE`,
      [id],
    );
    const res = await client.query<{ s3_key: string; preview_key: string | null }>(
      `UPDATE comms_photos SET deleted_at = ${NOW}, deleted_by_email = $2, deleted_by_user_id = $3, updated_at = ${NOW}
       WHERE id = $1 AND deleted_at IS NULL RETURNING s3_key, preview_key`,
      [id, actor.email, actor.userId],
    );
    return res.rows[0] ?? null;
  });
}

export async function createEvent(
  event: { schoolId: number | null; centreId: number | null; name: string; heldOn: string | null; description: string | null },
  actor: Actor,
): Promise<number> {
  const rows = await query<{ id: number }>(
    `INSERT INTO comms_photo_events
       (school_id, centre_id, name, held_on, description, created_by_email, created_by_user_id, inserted_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, ${NOW}, ${NOW}) RETURNING id::int AS id`,
    [event.schoolId, event.centreId, event.name, event.heldOn, event.description, actor.email, actor.userId],
  );
  return rows[0].id;
}

export async function updateEvent(
  id: number,
  event: { name: string; heldOn: string | null; description: string | null },
): Promise<boolean> {
  // Renaming an event changes what the CRM's album shows, so its photos are
  // touched too: the feed reports them changed.
  return withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE comms_photo_events SET name = $2, held_on = $3, description = $4, updated_at = ${NOW}
       WHERE id = $1 AND deleted_at IS NULL`,
      [id, event.name, event.heldOn, event.description],
    );
    if (res.rowCount === 0) return false;
    await client.query(`UPDATE comms_photos SET updated_at = ${NOW} WHERE event_id = $1 AND deleted_at IS NULL`, [id]);
    return true;
  });
}

// Deletes an event and every live photo in it; returns the photos' keys.
export async function deleteEvent(
  id: number,
  actor: Actor,
): Promise<{ s3_key: string; preview_key: string | null }[] | null> {
  // Lock the event first (see deletePhoto), then delete its photos: the
  // database refuses to delete an event that still has live photos.
  return withTransaction(async (client) => {
    await client.query(`SELECT 1 FROM comms_photo_events WHERE id = $1 FOR UPDATE`, [id]);
    const photos = await client.query<{ s3_key: string; preview_key: string | null }>(
      `UPDATE comms_photos SET deleted_at = ${NOW}, deleted_by_email = $2, deleted_by_user_id = $3, updated_at = ${NOW}
       WHERE event_id = $1 AND deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM comms_photo_events e WHERE e.id = $1 AND e.deleted_at IS NULL)
       RETURNING s3_key, preview_key`,
      [id, actor.email, actor.userId],
    );
    const res = await client.query(
      `UPDATE comms_photo_events SET deleted_at = ${NOW}, deleted_by_email = $2, deleted_by_user_id = $3, updated_at = ${NOW}
       WHERE id = $1 AND deleted_at IS NULL`,
      [id, actor.email, actor.userId],
    );
    if (res.rowCount === 0) return null;
    return photos.rows;
  });
}

// Replaces the students tagged in an event photo. Touches the photo's
// updated_at so the CRM feed reports the change.
// canAdd: checks the students being added (not already tagged), read under the
// photo's lock so a concurrent untag can't let one through unchecked. Returns
// false, writing nothing, when it refuses.
export async function setTaggedStudents(
  photoId: number,
  studentPks: number[],
  actor: Actor,
  canAdd: (added: number[]) => Promise<boolean> = async () => true,
): Promise<boolean> {
  const ids = [...new Set(studentPks)];
  return withTransaction(async (client: PoolClient) => {
    // One save at a time per photo, so two saves can't merge their lists.
    await client.query(`SELECT 1 FROM comms_photos WHERE id = $1 FOR UPDATE`, [photoId]);
    const current = await client.query<{ student_id: number }>(
      `SELECT student_id::int AS student_id FROM comms_photo_students WHERE photo_id = $1`,
      [photoId],
    );
    const had = new Set((current.rows ?? []).map((r) => r.student_id));
    const added = ids.filter((id) => !had.has(id));
    if (added.length > 0 && !(await canAdd(added))) return false;
    await client.query(
      `DELETE FROM comms_photo_students WHERE photo_id = $1 AND NOT (student_id = ANY($2::bigint[]))`,
      [photoId, ids],
    );
    if (ids.length > 0) {
      await client.query(
        `INSERT INTO comms_photo_students (photo_id, student_id, added_by_email, added_by_user_id, inserted_at)
         SELECT $1, sid, $3, $4, ${NOW} FROM unnest($2::bigint[]) AS sid
         ON CONFLICT (photo_id, student_id) DO NOTHING`,
        [photoId, ids, actor.email, actor.userId],
      );
    }
    await client.query(`UPDATE comms_photos SET updated_at = ${NOW} WHERE id = $1`, [photoId]);
    return true;
  });
}
