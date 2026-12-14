import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/comms-photos-feed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/comms-photos-feed")>();
  return { ...actual, readFeed: vi.fn().mockResolvedValue({ next_cursor: null, has_more: false, photos: [] }) };
});

import { readFeed } from "@/lib/comms-photos-feed";
import { GET } from "./route";

const req = (auth?: string, cursor?: string) =>
  new Request(`http://x/api/comms-photos/feed${cursor ? `?cursor=${cursor}` : ""}`, {
    headers: auth ? { authorization: auth } : {},
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/comms-photos/feed", () => {
  it("is 401 without the service token", async () => {
    vi.stubEnv("COMMS_PHOTOS_FEED_TOKEN", "tok");
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer nope"))).status).toBe(401);
  });

  it("returns a page for the right token, and 400 for a bad cursor", async () => {
    vi.stubEnv("COMMS_PHOTOS_FEED_TOKEN", "tok");
    const ok = await GET(req("Bearer tok"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect((await GET(req("Bearer tok", "junk"))).status).toBe(400);
  });

  it("is 500 when the read fails", async () => {
    vi.stubEnv("COMMS_PHOTOS_FEED_TOKEN", "tok");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readFeed).mockRejectedValueOnce(new Error("db"));
    expect((await GET(req("Bearer tok"))).status).toBe(500);
  });
});
