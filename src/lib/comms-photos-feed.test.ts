import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ query: vi.fn() }));
vi.mock("./comms-photos", async (importOriginal) => ({
  eventPhotoConsent: (await importOriginal<typeof import("./comms-photos")>()).eventPhotoConsent,
  studentsWithMediaConsent: vi.fn().mockResolvedValue(new Set([501])),
}));

import { query } from "./db";
import { decodeCursor, encodeCursor, feedTokenMatches, readFeed, FEED_PAGE_SIZE } from "./comms-photos-feed";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("feedTokenMatches", () => {
  it("is off while the token is blank", () => {
    vi.stubEnv("COMMS_PHOTOS_FEED_TOKEN", "  ");
    expect(feedTokenMatches("Bearer ")).toBe(false);
    expect(feedTokenMatches(null)).toBe(false);
  });

  it("matches only the exact bearer token", () => {
    vi.stubEnv("COMMS_PHOTOS_FEED_TOKEN", "s3cret-token");
    expect(feedTokenMatches("Bearer s3cret-token")).toBe(true);
    expect(feedTokenMatches("Bearer s3cret-tokeN")).toBe(false);
    expect(feedTokenMatches("s3cret-token")).toBe(false);
  });
});

describe("cursor", () => {
  it("round-trips and rejects junk", () => {
    const c = { at: "2026-12-14T10:00:00.123456Z", id: 42 };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor("not-a-cursor")).toBe(false);
  });
});

describe("readFeed", () => {
  it("returns live photos with consent gaps, and tombstones for deleted ones", async () => {
    const base = {
      updated_at: "2026-12-14T10:00:00Z",
      school_id: 7,
      school_code: "70705",
      school_name: "JNV",
      student_programme_id: null,
      variant: null,
      description: null,
      taken_on: null,
      preview_key: null,
      md5: "29f8b99c8f65e7455fcb6388ecfe499d",
      mime_type: "image/jpeg",
      width: null,
      height: null,
      centres: [{ id: 3, name: "CoE" }],
    };
    vi.mocked(query).mockResolvedValueOnce([
      { ...base, id: 1, kind: "event", deleted_at: null, updated_at_cursor: "2026-12-14T10:00:00.000000Z", student_id: null,
        event_id: 4, event_name: "Diwali", event_held_on: "2026-11-14", s3_key: "lms-documents/photos/a.jpg", tagged_student_ids: [501, 502], tagged_programme_ids: ["P501", "P502"] },
      { ...base, id: 2, kind: "event", deleted_at: "2026-12-14T09:00:00Z", updated_at_cursor: "2026-12-14T10:00:01.000000Z", student_id: null,
        event_id: 4, event_name: "Diwali", event_held_on: null, s3_key: "lms-documents/photos/b.jpg", tagged_student_ids: [], tagged_programme_ids: [] },
    ]);
    const feed = await readFeed(null);
    expect(feed.has_more).toBe(false);
    expect(decodeCursor(feed.next_cursor)).toEqual({ at: "2026-12-14T10:00:01.000000Z", id: 2 });
    expect(feed.photos[0]).toMatchObject({
      id: 1,
      deleted: false,
      event: { id: 4, name: "Diwali", held_on: "2026-11-14" },
      missing_consent_student_ids: [502],
      consent_status: "missing",
      tagged_students: [
        { id: 501, student_programme_id: "P501" },
        { id: 502, student_programme_id: "P502" },
      ],
      s3_key: "lms-documents/photos/a.jpg",
    });
    expect(feed.photos[1]).toEqual({ id: 2, deleted: true, deleted_at: "2026-12-14T09:00:00Z", updated_at: "2026-12-14T10:00:00Z" });
    expect(vi.mocked(query).mock.calls[0][1]).toEqual([null, 0, FEED_PAGE_SIZE]);
  });

  it("hands back the given cursor on an empty page, so a consumer never restarts", async () => {
    vi.mocked(query).mockResolvedValueOnce([]);
    const cursor = { at: "2026-12-14T10:00:01.000000Z", id: 2 };
    expect(decodeCursor((await readFeed(cursor)).next_cursor)).toEqual(cursor);
    vi.mocked(query).mockResolvedValueOnce([]);
    expect((await readFeed(null)).next_cursor).toBeNull();
  });
});
