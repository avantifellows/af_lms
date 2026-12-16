import { afterEach, describe, expect, it, vi } from "vitest";

import { canShareFiles, sharePhotos, uploadPhoto } from "./upload";

afterEach(() => {
  vi.unstubAllGlobals();
});

function fetchSequence(responses: Array<[number, unknown]>) {
  const fetchMock = vi.fn();
  for (const [status, body] of responses) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  }
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("uploadPhoto", () => {
  const file = new File(["photo"], "a.heic", { type: "image/heic" });

  it("gets URLs, PUTs the original, and records it (no preview when the browser can't decode)", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("no heic")));
    const fetchMock = fetchSequence([
      [200, { fileId: "f1", uploadUrl: "https://put/o", previewUploadUrl: "https://put/p" }],
      [200, {}],
      [201, { id: 42 }],
    ]);
    const id = await uploadPhoto(file, { kind: "event", place: { kind: "centre", id: 70 }, eventId: 3 });
    expect(id).toBe(42);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(["/api/comms-photos/upload-url", "https://put/o", "/api/comms-photos"]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ placeKind: "centre", placeId: 70 });
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      kind: "event",
      eventId: 3,
      placeKind: "centre",
      placeId: 70,
      fileId: "f1",
      mimeType: "image/heic",
      width: null,
      height: null,
    });
  });

  it("surfaces the server's error", async () => {
    fetchSequence([[422, { error: "A photo must be 25 MB or smaller." }]]);
    await expect(uploadPhoto(file, { kind: "event", place: { kind: "centre", id: 70 }, eventId: 3 })).rejects.toThrow("25 MB");
  });

  it("fails when S3 refuses the PUT", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("x")));
    fetchSequence([
      [200, { fileId: "f1", uploadUrl: "https://put/o", previewUploadUrl: "https://put/p" }],
      [403, {}],
    ]);
    await expect(uploadPhoto(file, { kind: "event", place: { kind: "centre", id: 70 }, eventId: 3 })).rejects.toThrow("didn't finish");
  });
});

describe("sharing", () => {
  const files = [new File(["a"], "a.jpg", { type: "image/jpeg" })];

  it("needs a browser that can share files", () => {
    vi.stubGlobal("navigator", {});
    expect(canShareFiles(files)).toBe(false);
    vi.stubGlobal("navigator", { canShare: () => true });
    expect(canShareFiles([])).toBe(false);
    expect(canShareFiles(files)).toBe(true);
  });

  it("ignores the user cancelling the share sheet", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(abort) });
    await expect(sharePhotos(files, "Diwali")).resolves.toBeUndefined();
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(new Error("boom")) });
    await expect(sharePhotos(files, "Diwali")).rejects.toThrow("boom");
  });
});
