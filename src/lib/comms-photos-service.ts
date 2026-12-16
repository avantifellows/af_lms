import { randomUUID } from "node:crypto";

import {
  readPlace,
  reachablePlaces,
  reachesFiled,
  resolveCommsPhotosAccess,
  resolveCommsPhotosUser,
  type CommsPhotosPlace,
  type Filed,
  type Reach,
} from "./comms-photos-access";
import {
  createEvent,
  deleteEvent,
  deletePhoto,
  getEvent,
  getPhoto,
  isPortraitVariant,
  listEventPhotos,
  listEvents,
  listPlaceStudents,
  eventPhotoConsent,
  listStudentsBrief,
  StalePortraitError,
  type Cover,
  listStudentPortraits,
  recordPhoto,
  setTaggedStudents,
  studentCentreAt,
  studentsWithMediaConsent,
  updateEvent,
  type Actor,
  type CommsPhoto,
  type NewPhoto,
  type Place,
} from "./comms-photos";
import {
  commsPhotoDeletedKey,
  commsPhotoKey,
  commsPhotoPreviewKey,
  extensionFor,
  headObject,
  moveObject,
  presignDocumentPage,
  presignUpload,
} from "./s3";
import type { UserPermission } from "./permissions";

// Centre photo use cases (lms-photos v1): access check, then data, then S3.
// Routes stay thin and return { status, body } as given.

type Session = { user?: { email?: string | null } | null } | null;
export type Result = { status: number; body: unknown };

const ok = (body: unknown): Result => ({ status: 200, body });
const fail = (status: number, error: string): Result => ({ status, body: { error } });

const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 1024 * 1024;
const UPLOAD_URL_TTL_SECONDS = 15 * 60;
const VIEW_URL_TTL_SECONDS = 10 * 60;
// No HEIC: its location data can't be stripped in the browser (see PHOTO_ACCEPT).
const PHOTO_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 2000;

function actorOf(email: string, permission: UserPermission): Actor {
  return { email: email.trim().toLowerCase(), userId: permission.user_id ?? null };
}

const positiveInt = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
};

function optionalText(v: unknown, max = MAX_TEXT): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

function optionalDate(v: unknown): string | null | undefined | false {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  return typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : false;
}

// Files move to photos/deleted/ after the DB commit. A failed move leaves the
// file in place but the row is already deleted, so it is never served again.
// Logs the photo id (never the S3 key) when a move fails.
async function moveToDeleted(photos: { id?: number; s3_key: string; preview_key: string | null }[]): Promise<void> {
  for (const k of photos) {
    for (const key of [k.s3_key, k.preview_key]) {
      if (!key) continue;
      try {
        await moveObject(key, commsPhotoDeletedKey(key));
      } catch (err) {
        console.error("comms photo move to deleted/ failed:", { photoId: k.id ?? null, error: (err as Error)?.name });
      }
    }
  }
}


async function withUrls(photos: CommsPhoto[]) {
  return Promise.all(
    photos.map(async (p) => ({
      id: p.id,
      kind: p.kind,
      school_id: p.school_id,
      centre_id: p.centre_id,
      student_id: p.student_id,
      variant: p.variant,
      event_id: p.event_id,
      description: p.description,
      taken_on: p.taken_on,
      mime_type: p.mime_type,
      byte_size: p.byte_size,
      width: p.width,
      height: p.height,
      source: p.source,
      uploaded_by: p.uploaded_by_email,
      uploaded_at: p.inserted_at,
      url: await presignDocumentPage({ s3Key: p.s3_key, ttlSeconds: VIEW_URL_TTL_SECONDS, responseContentType: p.mime_type }),
      preview_url: p.preview_key
        ? await presignDocumentPage({ s3Key: p.preview_key, ttlSeconds: VIEW_URL_TTL_SECONDS, responseContentType: "image/jpeg" })
        : null,
    })),
  );
}

// --- Places -------------------------------------------------------------------

function parsePlace(kind: unknown, id: unknown): Place | null {
  const n = positiveInt(id);
  return n && (kind === "school" || kind === "centre") ? { kind, id: n } : null;
}

// Is this photo or event filed on this page? (The page's lists use the same
// rule in SQL: comms-photos.ts placeFilter.)
// Matches the page lists (placeFilter / portraitFilter): a centre page shows
// its School's School-only events and event photos, never School-only portraits.
function filedAt(filed: Filed, place: CommsPhotosPlace): boolean {
  if (place.kind === "school") return filed.school_id === place.id || filed.centre_school_id === place.id;
  if (filed.centre_id === place.id) return true;
  return filed.kind !== "student_portrait" && filed.centre_id === null && filed.school_id === place.school_id;
}

async function placeAccess(session: Session, kind: unknown, id: unknown, write = false) {
  const place = parsePlace(kind, id);
  if (!place) return { ok: false as const, result: fail(404, "Not found") };
  const access = await resolveCommsPhotosAccess(session, { place, write });
  if (!access.ok) return { ok: false as const, result: fail(access.status, access.error) };
  return { ok: true as const, access };
}

// The pages the user can open: /photos.
export async function photoPlaces(session: Session): Promise<Result> {
  const user = await resolveCommsPhotosUser(session);
  if (!user.ok) return fail(user.status, user.status === 401 ? "Unauthorized" : "Forbidden");
  return ok({ places: await reachablePlaces(user.reach), canEdit: user.canEdit });
}

// A card's thumbnail: a short-lived link, never the S3 key itself.
function coverUrl(cover: Cover): Promise<string | null> {
  if (!cover) return Promise.resolve(null);
  return presignDocumentPage({ s3Key: cover.key, ttlSeconds: VIEW_URL_TTL_SECONDS, responseContentType: cover.mime });
}

export async function placeOverview(session: Session, kind: unknown, id: unknown): Promise<Result> {
  const found = await placeAccess(session, kind, id);
  if (!found.ok) return found.result;
  const place = found.access.place;
  const [students, allEvents] = await Promise.all([listPlaceStudents(place), listEvents(place)]);
  const events = allEvents.filter((e) => reachesFiled(found.access.reach, e));
  const consent = await studentsWithMediaConsent(students.map((s) => s.id));
  return ok({
    place,
    canEdit: found.access.canEdit,
    students: await Promise.all(
      students.map(async ({ cover, ...s }) => ({ ...s, media_consent: consent.has(s.id), cover_url: await coverUrl(cover) })),
    ),
    events: await Promise.all(events.map(async ({ cover, ...e }) => ({ ...e, cover_url: await coverUrl(cover) }))),
  });
}

// --- Portraits ----------------------------------------------------------------

async function onPlaceRoster(place: CommsPhotosPlace, studentId: number): Promise<boolean> {
  return (await listPlaceStudents(place)).some((s) => s.id === studentId);
}

export async function studentPortraits(session: Session, kind: unknown, id: unknown, studentIdRaw: unknown): Promise<Result> {
  const studentId = positiveInt(studentIdRaw);
  const found = await placeAccess(session, kind, id);
  if (!found.ok) return found.result;
  if (!studentId || !(await onPlaceRoster(found.access.place, studentId))) return fail(404, "Not found");
  const [all, consent] = await Promise.all([listStudentPortraits([studentId]), studentsWithMediaConsent([studentId])]);
  const here = all.filter((p) => filedAt(p, found.access.place) && reachesFiled(found.access.reach, p));
  return ok({
    student_id: studentId,
    media_consent: consent.has(studentId),
    portraits: await withUrls(here),
    // One current portrait per student: uploading one of these variants here
    // replaces the portrait filed elsewhere (the uploader may not see it).
    replaces_elsewhere: [...new Set(all.filter((p) => !here.includes(p)).map((p) => p.variant))],
  });
}

// --- Upload -------------------------------------------------------------------

// Step 1: presigned PUT URLs for the original and its ~400px JPEG preview
// (the browser makes the preview). Keys are random; the record step checks
// they exist before writing the row.
export async function issueUploadUrls(session: Session, body: Record<string, unknown>): Promise<Result> {
  const found = await placeAccess(session, body.placeKind, body.placeId, true);
  if (!found.ok) return found.result;
  const mimeType = body.mimeType;
  if (typeof mimeType !== "string" || !PHOTO_TYPES.has(mimeType)) {
    return fail(422, "Choose a JPEG, PNG, WebP or HEIC image.");
  }
  const size = positiveInt(body.byteSize);
  if (!size || size > MAX_PHOTO_BYTES) return fail(422, "A photo must be 25 MB or smaller.");
  const fileId = randomUUID();
  const s3Key = commsPhotoKey(fileId, extensionFor(mimeType));
  const previewKey = commsPhotoPreviewKey(fileId);
  const [uploadUrl, previewUploadUrl] = await Promise.all([
    presignUpload({ s3Key, contentType: mimeType, ttlSeconds: UPLOAD_URL_TTL_SECONDS }),
    presignUpload({ s3Key: previewKey, contentType: "image/jpeg", ttlSeconds: UPLOAD_URL_TTL_SECONDS }),
  ]);
  return ok({ fileId, uploadUrl, previewUploadUrl, contentType: mimeType });
}

type Target = Pick<NewPhoto, "kind" | "studentId" | "variant" | "eventId" | "schoolId" | "centreId">;

// What the photo is of, and where it is filed: a portrait of a student on this
// page's roster (filed under the page; on a School page also under the
// student's one centre there), or a photo in an event on this page (filed
// where the event is).
async function photoTarget(
  body: Record<string, unknown>,
  place: CommsPhotosPlace,
): Promise<{ ok: true; target: Target } | { ok: false; result: Result }> {
  if (body.kind === "student_portrait") {
    const studentId = positiveInt(body.studentId);
    if (!studentId) return { ok: false, result: fail(422, "Choose a student.") };
    if (!isPortraitVariant(body.variant)) return { ok: false, result: fail(422, "Choose colour, black and white or cutout.") };
    if (!(await onPlaceRoster(place, studentId))) return { ok: false, result: fail(404, "Student not found") };
    const filed =
      place.kind === "centre"
        ? { schoolId: place.school_id, centreId: place.id }
        : { schoolId: place.id, centreId: await studentCentreAt(studentId, place.id) };
    return { ok: true, target: { kind: "student_portrait", studentId, variant: body.variant, ...filed } };
  }
  if (body.kind === "event") {
    const eventId = positiveInt(body.eventId);
    const event = eventId ? await getEvent(eventId) : null;
    if (!event || !filedAt(event, place)) return { ok: false, result: fail(404, "Event not found") };
    return {
      ok: true,
      target: { kind: "event", eventId: event.id, schoolId: event.school_id, centreId: event.centre_id },
    };
  }
  return { ok: false, result: fail(422, "Unknown photo kind.") };
}

// The uploaded original (and preview, if the browser made one) as S3 has them.
async function storedUpload(fileId: unknown, mimeType: unknown) {
  if (typeof fileId !== "string" || !FILE_ID.test(fileId)) return { ok: false as const, result: fail(422, "Upload the photo first.") };
  if (typeof mimeType !== "string" || !PHOTO_TYPES.has(mimeType)) {
    return { ok: false as const, result: fail(422, "Choose a JPEG, PNG, WebP or HEIC image.") };
  }
  const s3Key = commsPhotoKey(fileId, extensionFor(mimeType));
  const stored = await headObject(s3Key);
  if (!stored || stored.byteSize < 1) return { ok: false as const, result: fail(422, "Upload the photo first.") };
  if (stored.byteSize > MAX_PHOTO_BYTES) return { ok: false as const, result: fail(422, "A photo must be 25 MB or smaller.") };
  // Single-part PUT into an SSE-S3 bucket: the ETag is the MD5.
  const md5 = stored.etag && /^[0-9a-f]{32}$/.test(stored.etag) ? stored.etag : null;
  if (!md5) return { ok: false as const, result: fail(422, "The upload didn't finish. Try again.") };
  const previewKey = commsPhotoPreviewKey(fileId);
  const preview = await headObject(previewKey);
  const hasPreview = !!preview && preview.byteSize > 0 && preview.byteSize <= MAX_PREVIEW_BYTES;
  return { ok: true as const, s3Key, md5, mimeType, byteSize: stored.byteSize, previewKey: hasPreview ? previewKey : null };
}

const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === "23505";

// The database refuses a photo whose event was deleted meanwhile (trigger, 23514).
const isDeletedEvent = (err: unknown) => {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === "23514" && /event \d+ is deleted/.test(e.message ?? "");
};

// Step 2: record the uploaded photo.
export async function recordUpload(session: Session, body: Record<string, unknown>): Promise<Result> {
  const found = await placeAccess(session, body.placeKind, body.placeId, true);
  if (!found.ok) return found.result;
  const description = optionalText(body.description);
  const takenOn = optionalDate(body.takenOn);
  if (takenOn === false) return fail(422, "Date taken must be a date.");
  const target = await photoTarget(body, found.access.place);
  if (!target.ok) return target.result;
  const upload = await storedUpload(body.fileId, body.mimeType);
  if (!upload.ok) return upload.result;
  // The portrait the uploader's screen showed for this variant (null: none).
  const expectReplacing = body.replacesPhotoId === undefined ? undefined : positiveInt(body.replacesPhotoId);

  try {
    const { id, replaced } = await recordPhoto(
      {
        ...target.target,
        description: description ?? null,
        takenOn: takenOn ?? null,
        s3Key: upload.s3Key,
        previewKey: upload.previewKey,
        md5: upload.md5,
        mimeType: upload.mimeType,
        byteSize: upload.byteSize,
        width: positiveInt(body.width),
        height: positiveInt(body.height),
      },
      actorOf(found.access.email, found.access.permission),
      target.target.kind === "student_portrait" ? expectReplacing : undefined,
    );
    if (replaced) await moveToDeleted([replaced]);
    return { status: 201, body: { id } };
  } catch (err) {
    const conflict = await uploadConflict(err, upload);
    if (conflict) return conflict;
    throw err;
  }
}

// The 409s a save can hit; null for anything else.
async function uploadConflict(err: unknown, upload: { s3Key: string; previewKey: string | null }): Promise<Result | null> {
  if (err instanceof StalePortraitError) {
    return fail(409, "This portrait changed since you opened it. Reload to see the current one.");
  }
  // Saved twice, or two people replacing the same portrait at once.
  if (isUniqueViolation(err)) return fail(409, "This photo was just saved by another request. Reload to see it.");
  if (!isDeletedEvent(err)) return null;
  // No row points at the uploaded file: send it where the S3 rule expires it.
  await moveToDeleted([{ s3_key: upload.s3Key, preview_key: upload.previewKey }]);
  return fail(409, "This event was just deleted. Reload to see the current events.");
}

// --- One photo or event --------------------------------------------------------

// Loads a photo or event and checks the user reaches where it is filed. One
// out of reach is a 404, so ids don't leak what exists.
async function scoped<T extends Filed>(
  session: Session,
  idRaw: unknown,
  write: boolean,
  load: (id: number) => Promise<T | null>,
  missing: string,
) {
  const user = await resolveCommsPhotosUser(session);
  if (!user.ok) return { ok: false as const, result: fail(user.status, user.status === 401 ? "Unauthorized" : "Forbidden") };
  if (write && !user.canEdit) return { ok: false as const, result: fail(403, "Forbidden") };
  const id = positiveInt(idRaw);
  const item = id ? await load(id) : null;
  if (!item || !reachesFiled(user.reach, item)) return { ok: false as const, result: fail(404, missing) };
  return { ok: true as const, item, user };
}

export async function removePhoto(session: Session, idRaw: unknown): Promise<Result> {
  const found = await scoped(session, idRaw, true, getPhoto, "Photo not found");
  if (!found.ok) return found.result;
  const keys = await deletePhoto(found.item.id, actorOf(found.user.email, found.user.permission));
  if (keys) await moveToDeleted([{ id: found.item.id, ...keys }]);
  return ok({ deleted: true });
}

async function studentsAt(placeRef: Place): Promise<Set<number>> {
  const place = await readPlace(placeRef);
  return new Set(place ? (await listPlaceStudents(place)).map((s) => s.id) : []);
}

// Who a user may tag in an event photo: the students where the event is filed
// (its centre, else its School). On a School-only event, centre staff tag only
// their own centres' students there (Pritam, 16 Dec 2026). A city centre has
// no student roster in the LMS, so nobody can be tagged there.
async function taggableStudents(filed: Filed, reach: Reach): Promise<Set<number>> {
  if (filed.centre_id !== null) return studentsAt({ kind: "centre", id: filed.centre_id });
  if (filed.school_id === null) return new Set();
  const roster = await studentsAt({ kind: "school", id: filed.school_id });
  if (reach.all || reach.managedSchools.has(filed.school_id)) return roster;
  const mine = new Set<number>();
  for (const centreId of reach.centres) {
    const place = await readPlace({ kind: "centre", id: centreId });
    if (place?.school_id !== filed.school_id) continue;
    for (const s of await listPlaceStudents(place)) if (roster.has(s.id)) mine.add(s.id);
  }
  return mine;
}

export async function tagStudents(session: Session, idRaw: unknown, body: Record<string, unknown>): Promise<Result> {
  const found = await scoped(session, idRaw, true, getPhoto, "Photo not found");
  if (!found.ok) return found.result;
  if (found.item.kind !== "event") return fail(422, "Only event photos have tagged students.");
  const raw = body.studentIds;
  if (!Array.isArray(raw) || raw.length > 200) return fail(422, "studentIds must be a list.");
  const ids = raw.map(positiveInt);
  if (ids.some((v) => v === null)) return fail(422, "studentIds must be student ids.");
  // Only students being added are checked: an existing tag can stay or go even
  // after the student leaves the roster.
  const item = found.item;
  const saved = await setTaggedStudents(item.id, ids as number[], actorOf(found.user.email, found.user.permission), async (added) => {
    const taggable = await taggableStudents(item, found.user.reach);
    return added.every((v) => taggable.has(v));
  });
  if (!saved) return fail(422, "Tag only students of this centre or School.");
  return ok({ updated: true });
}

// --- Events -------------------------------------------------------------------

function eventFields(body: Record<string, unknown>) {
  const name = optionalText(body.name, 255);
  const heldOn = optionalDate(body.heldOn);
  const description = optionalText(body.description);
  if (!name) return { ok: false as const, result: fail(422, "Give the event a name.") };
  if (heldOn === false) return { ok: false as const, result: fail(422, "Event date must be a date.") };
  return { ok: true as const, name, heldOn: heldOn ?? null, description: description ?? null };
}

// An event is filed where it is created: a Centre page files it under the
// centre (and its School), a School page under the School only.
export async function addEvent(session: Session, body: Record<string, unknown>): Promise<Result> {
  const found = await placeAccess(session, body.placeKind, body.placeId, true);
  if (!found.ok) return found.result;
  const fields = eventFields(body);
  if (!fields.ok) return fields.result;
  const place = found.access.place;
  const filed =
    place.kind === "centre" ? { schoolId: place.school_id, centreId: place.id } : { schoolId: place.id, centreId: null };
  const id = await createEvent(
    { ...filed, name: fields.name, heldOn: fields.heldOn, description: fields.description },
    actorOf(found.access.email, found.access.permission),
  );
  return { status: 201, body: { id } };
}

export async function eventDetail(session: Session, idRaw: unknown): Promise<Result> {
  const found = await scoped(session, idRaw, false, getEvent, "Event not found");
  if (!found.ok) return found.result;
  const photos = await listEventPhotos(found.item.id);
  const tagged = [...new Set(photos.flatMap((p) => p.tagged_student_ids))];
  // The tag picker: who this user may tag here, plus anyone already tagged
  // (shown even if they have since left the roster, so they can be untagged).
  const taggable = found.user.canEdit ? await taggableStudents(found.item, found.user.reach) : new Set<number>();
  const people = await listStudentsBrief([...new Set([...taggable, ...tagged])]);
  const consent = await studentsWithMediaConsent(people.map((s) => s.id));
  const urls = await withUrls(photos);
  return ok({
    event: { ...found.item, cover: undefined },
    canEdit: found.user.canEdit,
    students: people.map((s) => ({ ...s, media_consent: consent.has(s.id), taggable: taggable.has(s.id) })),
    photos: urls.map((p, i) => ({
      ...p,
      tagged_student_ids: photos[i].tagged_student_ids,
      missing_consent_student_ids: photos[i].tagged_student_ids.filter((s) => !consent.has(s)),
      consent_status: eventPhotoConsent(photos[i].tagged_student_ids, consent),
    })),
  });
}

export async function editEvent(session: Session, idRaw: unknown, body: Record<string, unknown>): Promise<Result> {
  const found = await scoped(session, idRaw, true, getEvent, "Event not found");
  if (!found.ok) return found.result;
  const fields = eventFields(body);
  if (!fields.ok) return fields.result;
  await updateEvent(found.item.id, fields);
  return ok({ updated: true });
}

export async function removeEvent(session: Session, idRaw: unknown): Promise<Result> {
  const found = await scoped(session, idRaw, true, getEvent, "Event not found");
  if (!found.ok) return found.result;
  let keys;
  try {
    keys = await deleteEvent(found.item.id, actorOf(found.user.email, found.user.permission));
  } catch (err) {
    // A photo uploaded into the event mid-delete: the database refuses (23514).
    if ((err as { code?: string } | null)?.code === "23514") {
      return fail(409, "A photo was just added to this event. Reload and try again.");
    }
    throw err;
  }
  if (keys) await moveToDeleted(keys);
  return ok({ deleted: true });
}
