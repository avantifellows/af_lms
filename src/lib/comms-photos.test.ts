import { beforeEach, describe, expect, it, vi } from "vitest";

const client = { query: vi.fn() };
vi.mock("./db", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(async (fn: (c: typeof client) => unknown) => fn(client)),
}));

import { query } from "./db";
import {
  createEvent,
  deleteEvent,
  deletePhoto,
  getCentre,
  getEvent,
  getPhoto,
  isPortraitVariant,
  listEventPhotos,
  listEvents,
  listPlaceStudents,
  listStudentPortraits,
  recordPhoto,
  setTaggedStudents,
  studentCentreAt,
  studentExists,
  studentsWithMediaConsent,
  updateEvent,
} from "./comms-photos";

const mockQuery = vi.mocked(query);
const actor = { email: "t@avantifellows.org", userId: 70 };

beforeEach(() => {
  mockQuery.mockReset().mockResolvedValue([]);
  client.query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

describe("reads", () => {
  it("knows the portrait variants", () => {
    expect(["colour", "bnw", "cutout"].every(isPortraitVariant)).toBe(true);
    expect(isPortraitVariant("sepia")).toBe(false);
  });

  it("reads consent from live Media Consent Forms, skipping the query for nobody", async () => {
    expect(await studentsWithMediaConsent([])).toEqual(new Set());
    expect(mockQuery).not.toHaveBeenCalled();
    mockQuery.mockResolvedValueOnce([{ student_id: 5 }]);
    expect(await studentsWithMediaConsent([5, 5, 6])).toEqual(new Set([5]));
    expect(mockQuery.mock.calls[0][0]).toContain("document_type = 'media_consent_form' AND deleted_at IS NULL");
    expect(mockQuery.mock.calls[0][1]).toEqual([[5, 6]]);
  });

  it("lists a School page's students from the School, a centre page's from the centre roster", async () => {
    await listPlaceStudents({ kind: "school", id: 7 });
    expect(mockQuery.mock.calls[0][0]).toContain(`JOIN "group" g ON g.id = gu.group_id AND g.type = 'school'`);
    await listPlaceStudents({ kind: "centre", id: 70 });
    expect(mockQuery.mock.calls[1][0]).toContain("FROM centre_students cs");
    expect(mockQuery.mock.calls[1][1]).toEqual([70]);
    // A centre page lists only portraits filed under the centre, never School-only ones.
    expect(mockQuery.mock.calls[1][0]).toContain("p.centre_id = $1 AND p.kind = 'student_portrait'");
    expect(mockQuery.mock.calls[1][0]).not.toContain("p.centre_id IS NULL");
  });

  it("files a portrait under the student's centre only when there is exactly one", async () => {
    mockQuery.mockResolvedValueOnce([{ id: 70 }]);
    expect(await studentCentreAt(501, 7)).toBe(70);
    mockQuery.mockResolvedValueOnce([{ id: 70 }, { id: 71 }]);
    expect(await studentCentreAt(501, 7)).toBeNull();
  });

  it("returns null or false when nothing is found", async () => {
    expect(await getCentre(1)).toBeNull();
    expect(await studentExists(1)).toBe(false);
    expect(await getPhoto(1)).toBeNull();
    expect(await getEvent(1)).toBeNull();
    expect(await listStudentPortraits([])).toEqual([]);
  });

  it("passes ids through to the list queries", async () => {
    await listStudentPortraits([501]);
    await listEvents({ kind: "centre", id: 70 });
    await listEventPhotos(3);
    expect(mockQuery.mock.calls.map((c) => c[1])).toEqual([[[501]], [70], [3]]);
    // A centre page also lists the School-only events of the centre's School.
    expect(mockQuery.mock.calls[1][0]).toContain("e.centre_id IS NULL AND e.school_id");
  });
});

describe("writes", () => {
  it("replaces a student's live portrait of the same variant in one transaction", async () => {
    client.query
      .mockResolvedValueOnce({ rows: [{ s3_key: "old.jpg", preview_key: null }] })
      .mockResolvedValueOnce({ rows: [{ id: 42 }] });
    const result = await recordPhoto(
      { kind: "student_portrait", schoolId: 7, centreId: 70, studentId: 501, variant: "colour", s3Key: "k", previewKey: null, md5: "m", mimeType: "image/jpeg", byteSize: 9 },
      actor,
    );
    expect(result).toEqual({ id: 42, replaced: { s3_key: "old.jpg", preview_key: null } });
    expect(client.query.mock.calls[0][0]).toContain("UPDATE comms_photos SET deleted_at = (now() AT TIME ZONE 'UTC')");
    expect(client.query.mock.calls[1][1].slice(0, 5)).toEqual(["student_portrait", 7, 70, 501, "colour"]);
    expect(client.query.mock.calls[1][1].slice(15)).toEqual(["upload", null, "t@avantifellows.org", 70]);
  });

  it("records an event photo without touching portraits", async () => {
    client.query.mockResolvedValueOnce({ rows: [{ id: 43 }] });
    const result = await recordPhoto(
      { kind: "event", schoolId: 7, centreId: null, eventId: 3, s3Key: "k", previewKey: "p", md5: "m", mimeType: "image/jpeg", byteSize: 9 },
      actor,
    );
    expect(result).toEqual({ id: 43, replaced: null });
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("soft-deletes a photo and reports its keys, locking its event first", async () => {
    client.query.mockReset().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ s3_key: "a", preview_key: null }] });
    expect(await deletePhoto(5, actor)).toEqual({ s3_key: "a", preview_key: null });
    // Same lock order as an event edit or delete (event, then photo), so they can't deadlock.
    expect(client.query.mock.calls[0][0]).toContain("FROM comms_photo_events");
    expect(client.query.mock.calls[0][0]).toContain("FOR SHARE");
    client.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect(await deletePhoto(5, actor)).toBeNull();
  });

  it("creates, renames and deletes events", async () => {
    mockQuery.mockResolvedValueOnce([{ id: 9 }]);
    expect(await createEvent({ schoolId: null, centreId: 90, name: "Diwali", heldOn: null, description: null }, actor)).toBe(9);
    expect(mockQuery.mock.calls[0][1]?.slice(0, 3)).toEqual([null, 90, "Diwali"]);

    client.query.mockResolvedValueOnce({ rowCount: 0 });
    expect(await updateEvent(9, { name: "x", heldOn: null, description: null })).toBe(false);
    client.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 2 });
    expect(await updateEvent(9, { name: "x", heldOn: null, description: null })).toBe(true);
    // A rename touches the event's photos so the CRM feed reports them.
    expect(client.query.mock.calls[2][0]).toContain("UPDATE comms_photos SET updated_at = (now() AT TIME ZONE 'UTC') WHERE event_id = $1");

    client.query.mockReset().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rowCount: 0 });
    expect(await deleteEvent(9, actor)).toBeNull();
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ s3_key: "a", preview_key: "b" }] })
      .mockResolvedValueOnce({ rowCount: 1 });
    expect(await deleteEvent(9, actor)).toEqual([{ s3_key: "a", preview_key: "b" }]);
    // Event locked first, then its photos, then the event: the database refuses
    // to delete an event with live photos.
    expect(client.query.mock.calls[3][0]).toContain("FOR UPDATE");
    expect(client.query.mock.calls[4][0]).toContain("UPDATE comms_photos SET deleted_at");
    expect(client.query.mock.calls[5][0]).toContain("UPDATE comms_photo_events SET deleted_at");
  });

  it("replaces tagged students and touches the photo", async () => {
    client.query.mockReset().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ student_id: 501 }] }).mockResolvedValue({ rows: [] });
    const canAdd = vi.fn().mockResolvedValue(true);
    expect(await setTaggedStudents(5, [501, 501, 502], actor, canAdd)).toBe(true);
    // The photo row is locked first, so two saves can't merge their lists, and
    // only the student not already tagged is checked, under that lock.
    expect(client.query.mock.calls[0][0]).toContain("FOR UPDATE");
    expect(canAdd).toHaveBeenCalledWith([502]);
    expect(client.query.mock.calls.slice(2).map((c) => c[1])).toEqual([[5, [501, 502]], [5, [501, 502], "t@avantifellows.org", 70], [5]]);
    client.query.mockReset().mockResolvedValue({ rows: [] });
    expect(await setTaggedStudents(5, [9], actor, async () => false)).toBe(false);
    expect(client.query).toHaveBeenCalledTimes(2);
  });
});
