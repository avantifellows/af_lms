import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn().mockResolvedValue([]) }));
vi.mock("./comms-photos-access", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./comms-photos-access")>();
  return {
    reachesFiled: actual.reachesFiled,
    resolveCommsPhotosAccess: vi.fn(),
    resolveCommsPhotosUser: vi.fn(),
    reachablePlaces: vi.fn().mockResolvedValue([]),
    readPlace: vi.fn(),
  };
});
vi.mock("./comms-photos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./comms-photos")>();
  return {
    isPortraitVariant: actual.isPortraitVariant,
    eventPhotoConsent: actual.eventPhotoConsent,
    StalePortraitError: actual.StalePortraitError,
    listStudentsBrief: vi.fn(async (ids: number[]) => ids.map((id) => ({ id, student_id: `S${id}`, name: `N${id}` }))),
    createEvent: vi.fn().mockResolvedValue(9),
    deleteEvent: vi.fn(),
    deletePhoto: vi.fn(),
    getEvent: vi.fn(),
    getPhoto: vi.fn(),
    listEventPhotos: vi.fn().mockResolvedValue([]),
    listEvents: vi.fn().mockResolvedValue([]),
    listPlaceStudents: vi.fn().mockResolvedValue([{ id: 501, student_id: "S1", name: "A", portrait_count: 0 }]),
    listStudentPortraits: vi.fn().mockResolvedValue([]),
    recordPhoto: vi.fn().mockResolvedValue({ id: 42, replaced: null }),
    setTaggedStudents: vi.fn(async (_id: number, ids: number[], _a: unknown, canAdd?: (x: number[]) => Promise<boolean>) =>
      canAdd ? canAdd(ids) : true,
    ),
    studentCentreAt: vi.fn().mockResolvedValue(70),
    studentsWithMediaConsent: vi.fn().mockResolvedValue(new Set()),
    updateEvent: vi.fn(),
  };
});
vi.mock("./s3", () => ({
  commsPhotoKey: (id: string, ext: string) => `lms-documents/photos/${id}.${ext}`,
  commsPhotoPreviewKey: (id: string) => `lms-documents/photos/preview/${id}.jpg`,
  commsPhotoDeletedKey: (k: string) => k.replace("photos/", "photos/deleted/"),
  extensionFor: (m: string) => ({ "image/jpeg": "jpg", "image/png": "png" })[m] ?? "bin",
  headObject: vi.fn(),
  moveObject: vi.fn(),
  presignDocumentPage: vi.fn().mockResolvedValue("https://signed.example/get"),
  presignUpload: vi.fn().mockResolvedValue("https://signed.example/put"),
}));

import { readPlace, resolveCommsPhotosAccess, resolveCommsPhotosUser, type Reach } from "./comms-photos-access";
import * as data from "./comms-photos";
import * as s3 from "./s3";
import {
  addEvent,
  editEvent,
  eventDetail,
  issueUploadUrls,
  photoPlaces,
  placeOverview,
  recordUpload,
  removeEvent,
  removePhoto,
  studentPortraits,
  tagStudents,
} from "./comms-photos-service";

const session = { user: { email: "Teacher@AvantiFellows.org" } };
const FILE_ID = "0b6f3c2e-1d2a-4c3b-9e8f-112233445566";
const MD5 = "29f8b99c8f65e7455fcb6388ecfe499d";
// A teacher seated at centre 70 of School 7.
const teacherReach: Reach = { all: false, centres: new Set([70]), seatSchools: new Set([7]), managedSchools: new Set() };
const user = {
  ok: true as const,
  email: "teacher@avantifellows.org",
  permission: { email: "teacher@avantifellows.org", level: 1, role: "teacher", program_ids: [1], read_only: false, user_id: 70 },
  canEdit: true,
  reach: teacherReach,
};
const CENTRE = { kind: "centre" as const, id: 70, name: "Centre A", school_id: 7 };
const SCHOOL = { kind: "school" as const, id: 7, name: "JNV A", school_id: 7 };
const atCentre = { ...user, place: CENTRE };
const photo = (over: Record<string, unknown> = {}) =>
  ({ id: 5, kind: "event", school_id: 7, centre_id: 70, centre_school_id: 7, s3_key: "lms-documents/photos/a.jpg", preview_key: null, mime_type: "image/jpeg", ...over }) as never;
const event = (over: Record<string, unknown> = {}) =>
  ({ id: 3, school_id: 7, centre_id: 70, centre_school_id: 7, name: "D", held_on: null, description: null, photo_count: 1, ...over }) as never;

beforeEach(() => {
  vi.mocked(resolveCommsPhotosAccess).mockReset().mockResolvedValue(atCentre as never);
  vi.mocked(resolveCommsPhotosUser).mockReset().mockResolvedValue(user as never);
  vi.mocked(s3.headObject).mockReset();
  vi.mocked(s3.moveObject).mockReset();
  vi.mocked(data.recordPhoto).mockClear();
  vi.mocked(data.createEvent).mockClear();
});

describe("pages", () => {
  it("lists the user's places, refusing a user without the feature", async () => {
    expect((await photoPlaces(session)).status).toBe(200);
    vi.mocked(resolveCommsPhotosUser).mockResolvedValueOnce({ ok: false, status: 403 });
    expect((await photoPlaces(session)).status).toBe(403);
  });

  it("gives a page's students with consent and only the events the user reaches", async () => {
    vi.mocked(data.studentsWithMediaConsent).mockResolvedValueOnce(new Set([501]));
    vi.mocked(data.listEvents).mockResolvedValueOnce([event(), event({ id: 4, centre_id: 71 })]);
    const r = await placeOverview(session, "centre", "70");
    expect(r.body).toMatchObject({ canEdit: true, students: [{ id: 501, media_consent: true }], events: [{ id: 3 }] });
    expect((r.body as { events: unknown[] }).events).toHaveLength(1);
    expect((await placeOverview(session, "district", "70")).status).toBe(404);
  });

  it("passes the access refusal through", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValueOnce({ ok: false, status: 404, error: "Not found" });
    expect((await placeOverview(session, "school", "7")).status).toBe(404);
  });
});

describe("studentPortraits", () => {
  it("shows the portraits filed on this page and flags variants on file elsewhere", async () => {
    vi.mocked(data.listStudentPortraits).mockResolvedValueOnce([
      photo({ id: 1, kind: "student_portrait", variant: "colour", preview_key: "p.jpg" }),
      photo({ id: 2, kind: "student_portrait", variant: "bnw", school_id: 8, centre_id: null, centre_school_id: null }),
    ]);
    const r = await studentPortraits(session, "centre", "70", "501");
    expect(r.body).toMatchObject({ portraits: [{ id: 1, url: "https://signed.example/get" }], replaces_elsewhere: ["bnw"] });
  });

  it("never shows a School-only portrait on a centre page, even to a School's visit manager", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValueOnce({
      ...atCentre,
      reach: { all: false, centres: new Set([70]), seatSchools: new Set([7]), managedSchools: new Set([7]) },
    } as never);
    vi.mocked(data.listStudentPortraits).mockResolvedValueOnce([
      photo({ id: 3, kind: "student_portrait", variant: "colour", centre_id: null, centre_school_id: null }),
    ]);
    expect((await studentPortraits(session, "centre", "70", "501")).body).toMatchObject({
      portraits: [],
      replaces_elsewhere: ["colour"],
    });
  });

  it("is not found for a student off this page's roster", async () => {
    expect((await studentPortraits(session, "centre", "70", "999")).status).toBe(404);
  });
});

describe("upload", () => {
  it("issues URLs only to editors of the page, for photo types", async () => {
    const ok = await issueUploadUrls(session, { placeKind: "centre", placeId: 70, mimeType: "image/jpeg", byteSize: 1000 });
    expect(ok.body).toMatchObject({ uploadUrl: "https://signed.example/put" });
    expect(vi.mocked(resolveCommsPhotosAccess).mock.calls[0][1]).toEqual({ place: { kind: "centre", id: 70 }, write: true });
    expect((await issueUploadUrls(session, { placeKind: "centre", placeId: 70, mimeType: "application/pdf", byteSize: 1 })).status).toBe(422);
    expect((await issueUploadUrls(session, { placeKind: "centre", placeId: 70, mimeType: "image/jpeg", byteSize: 30e6 })).status).toBe(422);
    // HEIC keeps its location data: the browser can't strip it.
    expect((await issueUploadUrls(session, { placeKind: "centre", placeId: 70, mimeType: "image/heic", byteSize: 1000 })).status).toBe(422);
  });

  const portrait = { kind: "student_portrait", placeKind: "centre", placeId: 70, studentId: 501, variant: "colour", fileId: FILE_ID, mimeType: "image/jpeg" };

  it("files a portrait uploaded on a centre page under that centre and its School", async () => {
    vi.mocked(s3.headObject).mockResolvedValueOnce({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" }).mockResolvedValueOnce(null);
    expect((await recordUpload(session, portrait)).status).toBe(201);
    expect(vi.mocked(data.recordPhoto).mock.calls[0][0]).toMatchObject({ schoolId: 7, centreId: 70, studentId: 501, md5: MD5, previewKey: null });
  });

  it("refuses a replace when the portrait changed since the screen loaded", async () => {
    vi.mocked(s3.headObject).mockResolvedValueOnce({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" }).mockResolvedValueOnce(null);
    vi.mocked(data.recordPhoto).mockRejectedValueOnce(new data.StalePortraitError());
    expect((await recordUpload(session, { ...portrait, replacesPhotoId: 11 })).status).toBe(409);
    expect(vi.mocked(data.recordPhoto).mock.calls[0][2]).toBe(11);
  });

  it("files a School-page portrait under the student's one centre there", async () => {
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValue({ ...user, place: SCHOOL } as never);
    vi.mocked(s3.headObject).mockResolvedValueOnce({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" }).mockResolvedValueOnce(null);
    await recordUpload(session, { ...portrait, placeKind: "school", placeId: 7 });
    expect(vi.mocked(data.recordPhoto).mock.calls[0][0]).toMatchObject({ schoolId: 7, centreId: 70 });
  });

  it("files an event photo where its event is, refusing an event of another page", async () => {
    vi.mocked(data.getEvent).mockResolvedValueOnce(event()).mockResolvedValueOnce(event({ centre_id: 71 }));
    vi.mocked(s3.headObject).mockResolvedValue({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" });
    const body = { kind: "event", placeKind: "centre", placeId: 70, eventId: 3, fileId: FILE_ID, mimeType: "image/jpeg" };
    expect((await recordUpload(session, body)).status).toBe(201);
    expect(vi.mocked(data.recordPhoto).mock.calls[0][0]).toMatchObject({ kind: "event", eventId: 3, schoolId: 7, centreId: 70 });
    expect((await recordUpload(session, body)).status).toBe(404);
  });

  it("refuses a missing upload, a multipart ETag, and a bad date", async () => {
    vi.mocked(s3.headObject).mockResolvedValueOnce(null);
    expect((await recordUpload(session, portrait)).status).toBe(422);
    vi.mocked(s3.headObject).mockResolvedValueOnce({ byteSize: 10, etag: `${MD5}-2`, contentType: "image/jpeg" });
    expect((await recordUpload(session, portrait)).status).toBe(422);
    expect((await recordUpload(session, { ...portrait, takenOn: "soon" })).status).toBe(422);
    expect((await recordUpload(session, { ...portrait, fileId: "../x" })).status).toBe(422);
  });

  it("answers 409, not 500, when the photo was saved twice", async () => {
    vi.mocked(s3.headObject).mockResolvedValue({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" });
    vi.mocked(data.recordPhoto).mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "23505" }));
    expect((await recordUpload(session, portrait)).status).toBe(409);
  });

  it("answers 409 and moves the file to deleted/ when the event was deleted mid-upload", async () => {
    vi.mocked(data.getEvent).mockResolvedValueOnce(event());
    vi.mocked(s3.headObject).mockResolvedValue({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" });
    vi.mocked(data.recordPhoto).mockRejectedValueOnce(
      Object.assign(new Error("comms photo event 3 is deleted"), { code: "23514" }),
    );
    const body = { kind: "event", placeKind: "centre", placeId: 70, eventId: 3, fileId: FILE_ID, mimeType: "image/jpeg" };
    expect((await recordUpload(session, body)).status).toBe(409);
    expect(vi.mocked(s3.moveObject).mock.calls[0][1]).toContain("/photos/deleted/");
  });

  it("still fails loudly on other database check violations", async () => {
    vi.mocked(s3.headObject).mockResolvedValue({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" });
    vi.mocked(data.recordPhoto).mockRejectedValueOnce(
      Object.assign(new Error("comms photo centre 70 is not in school 7"), { code: "23514" }),
    );
    await expect(recordUpload(session, portrait)).rejects.toThrow("not in school");
  });

  it("moves a replaced portrait's files to deleted/", async () => {
    vi.mocked(s3.headObject).mockResolvedValue({ byteSize: 1000, etag: MD5, contentType: "image/jpeg" });
    vi.mocked(data.recordPhoto).mockResolvedValueOnce({ id: 43, replaced: { s3_key: "lms-documents/photos/old.jpg", preview_key: null } });
    await recordUpload(session, portrait);
    expect(s3.moveObject).toHaveBeenCalledWith("lms-documents/photos/old.jpg", "lms-documents/photos/deleted/old.jpg");
  });
});

describe("one photo or event", () => {
  it("deletes a photo the user reaches; 404 for one they don't", async () => {
    vi.mocked(data.getPhoto).mockResolvedValueOnce(photo()).mockResolvedValueOnce(photo({ centre_id: 71 }));
    vi.mocked(data.deletePhoto).mockResolvedValueOnce({ s3_key: "lms-documents/photos/a.jpg", preview_key: null });
    expect((await removePhoto(session, "5")).status).toBe(200);
    expect((await removePhoto(session, "5")).status).toBe(404);
  });

  it("refuses writes from view-only users", async () => {
    vi.mocked(resolveCommsPhotosUser).mockResolvedValueOnce({ ...user, canEdit: false } as never);
    expect((await removePhoto(session, "5")).status).toBe(403);
  });

  it("keeps a move failure from failing the delete", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(data.getPhoto).mockResolvedValueOnce(photo());
    vi.mocked(data.deletePhoto).mockResolvedValueOnce({ s3_key: "lms-documents/photos/a.jpg", preview_key: null });
    vi.mocked(s3.moveObject).mockRejectedValueOnce(new Error("s3 down"));
    expect((await removePhoto(session, "5")).status).toBe(200);
  });

  it("checks only newly added students, so a tag can stay after its student leaves", async () => {
    vi.mocked(readPlace).mockResolvedValue(CENTRE);
    vi.mocked(data.getPhoto).mockResolvedValue(photo());
    // The data layer hands the check only the added students (888 was already tagged).
    vi.mocked(data.setTaggedStudents).mockImplementationOnce(async (_id, _ids, _a, canAdd) => (canAdd ? canAdd([501]) : true));
    expect((await tagStudents(session, "5", { studentIds: [888, 501] })).status).toBe(200);
    vi.mocked(data.setTaggedStudents).mockImplementationOnce(async (_id, _ids, _a, canAdd) => (canAdd ? canAdd([888]) : true));
    expect((await tagStudents(session, "5", { studentIds: [888] })).status).toBe(422);
  });

  it("on a School-only event, lets centre staff tag only their centre's students there", async () => {
    vi.mocked(data.getPhoto).mockResolvedValue(photo({ centre_id: null }));
    vi.mocked(readPlace).mockImplementation(async (p) => (p.kind === "school" ? SCHOOL : CENTRE));
    vi.mocked(data.listPlaceStudents).mockImplementation(async (p) =>
      (p.kind === "school" ? [{ id: 501 }, { id: 502 }] : [{ id: 501 }]) as never,
    );
    expect((await tagStudents(session, "5", { studentIds: [501] })).status).toBe(200);
    expect((await tagStudents(session, "5", { studentIds: [502] })).status).toBe(422);
    vi.mocked(data.listPlaceStudents).mockReset().mockResolvedValue([{ id: 501, student_id: "S1", name: "A", portrait_count: 0 }] as never);
  });

  it("tags only students of the photo's centre, on event photos only", async () => {
    vi.mocked(readPlace).mockResolvedValue(CENTRE);
    vi.mocked(data.getPhoto).mockResolvedValue(photo());
    expect((await tagStudents(session, "5", { studentIds: [501] })).status).toBe(200);
    expect(vi.mocked(readPlace).mock.calls[0][0]).toEqual({ kind: "centre", id: 70 });
    expect((await tagStudents(session, "5", { studentIds: [999] })).status).toBe(422);
    expect((await tagStudents(session, "5", { studentIds: "501" })).status).toBe(422);
    vi.mocked(data.getPhoto).mockResolvedValueOnce(photo({ kind: "student_portrait" }));
    expect((await tagStudents(session, "5", { studentIds: [501] })).status).toBe(422);
  });

  it("files a new event where it is created", async () => {
    expect((await addEvent(session, { placeKind: "centre", placeId: 70, name: "Diwali" })).status).toBe(201);
    expect(vi.mocked(data.createEvent).mock.calls[0][0]).toMatchObject({ schoolId: 7, centreId: 70, name: "Diwali" });
    vi.mocked(resolveCommsPhotosAccess).mockResolvedValueOnce({ ...user, place: SCHOOL } as never);
    await addEvent(session, { placeKind: "school", placeId: 7, name: "Sports day" });
    expect(vi.mocked(data.createEvent).mock.calls[1][0]).toMatchObject({ schoolId: 7, centreId: null });
    expect((await addEvent(session, { placeKind: "centre", placeId: 70, name: " " })).status).toBe(422);
  });

  it("shows an event's photos with consent gaps; 404 out of reach", async () => {
    vi.mocked(data.getEvent).mockResolvedValueOnce(event()).mockResolvedValueOnce(event({ centre_id: 71 }));
    vi.mocked(data.listEventPhotos).mockResolvedValueOnce([{ ...(photo({ id: 21 }) as object), tagged_student_ids: [501, 502] } as never]);
    vi.mocked(data.studentsWithMediaConsent).mockResolvedValueOnce(new Set([501]));
    expect((await eventDetail(session, "3")).body).toMatchObject({
      photos: [{ id: 21, missing_consent_student_ids: [502], consent_status: "missing" }],
    });
    expect((await eventDetail(session, "3")).status).toBe(404);
  });

  it("marks an untagged event photo's consent unknown", async () => {
    vi.mocked(data.getEvent).mockResolvedValueOnce(event());
    vi.mocked(data.listEventPhotos).mockResolvedValueOnce([{ ...(photo({ id: 22 }) as object), tagged_student_ids: [] } as never]);
    expect((await eventDetail(session, "3")).body).toMatchObject({ photos: [{ id: 22, consent_status: "unknown" }] });
  });

  it("logs the photo id, never the S3 key, when a move fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(data.getPhoto).mockResolvedValueOnce(photo());
    vi.mocked(data.deletePhoto).mockResolvedValueOnce({ s3_key: "lms-documents/photos/secret.jpg", preview_key: null });
    vi.mocked(s3.moveObject).mockRejectedValueOnce(new Error("s3 down"));
    await removePhoto(session, "5");
    expect(JSON.stringify(log.mock.calls)).toContain('"photoId":5');
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });

  it("answers 409 when a photo lands in the event mid-delete", async () => {
    vi.mocked(data.getEvent).mockResolvedValue(event());
    vi.mocked(data.deleteEvent).mockRejectedValueOnce(Object.assign(new Error("live photos"), { code: "23514" }));
    expect((await removeEvent(session, "3")).status).toBe(409);
  });

  it("edits and deletes events, moving their photos' files", async () => {
    vi.mocked(data.getEvent).mockResolvedValue(event());
    expect((await editEvent(session, "3", { name: "Diwali 2026" })).status).toBe(200);
    expect((await editEvent(session, "3", { name: "" })).status).toBe(422);
    vi.mocked(data.deleteEvent).mockResolvedValueOnce([{ s3_key: "lms-documents/photos/a.jpg", preview_key: null }]);
    expect((await removeEvent(session, "3")).status).toBe(200);
    expect(s3.moveObject).toHaveBeenCalledWith("lms-documents/photos/a.jpg", "lms-documents/photos/deleted/a.jpg");
  });
});
