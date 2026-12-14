import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("./auth", () => ({ authOptions: {} }));

import { getServerSession } from "next-auth";
import { jsonBody, respond, withId, withIdAndBody } from "./comms-photos-route";

const session = { user: { email: "t@avantifellows.org" }, expires: "" };

beforeEach(() => {
  vi.mocked(getServerSession).mockResolvedValue(session);
});

describe("comms photos route plumbing", () => {
  it("returns the Result uncached", async () => {
    const res = await respond(async () => ({ status: 201, body: { id: 1 } }));
    expect(res.status).toBe(201);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ id: 1 });
  });

  it("turns a thrown error into a 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await respond(async () => {
      throw new Error("db down");
    });
    expect(res.status).toBe(500);
  });

  it("reads only JSON objects", async () => {
    const req = (body: string) => new Request("http://x", { method: "POST", body });
    expect(await jsonBody(req('{"a":1}'))).toEqual({ a: 1 });
    expect(await jsonBody(req("[1]"))).toBeNull();
    expect(await jsonBody(req("nope"))).toBeNull();
  });

  it("passes the id and body through", async () => {
    const run = vi.fn().mockResolvedValue({ status: 200, body: {} });
    const ctx = { params: Promise.resolve({ id: "5" }) };
    await withIdAndBody(run)(new Request("http://x", { method: "PATCH", body: '{"a":1}' }), ctx);
    expect(run).toHaveBeenCalledWith(session, "5", { a: 1 });
    const bad = await withIdAndBody(run)(new Request("http://x", { method: "PATCH", body: "x" }), ctx);
    expect(bad.status).toBe(400);
    await withId(run)(new Request("http://x"), ctx);
    expect(run).toHaveBeenLastCalledWith(session, "5");
  });
});
