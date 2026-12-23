import { describe, it, expect, vi, afterEach } from "vitest";
import { GET } from "./route";

describe("GET /school-lms (the Lakshya website's link)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("marks the browser for the School LMS screens and goes to the sign-in page", () => {
    const response = GET();

    expect(response.status).toBe(307);
    const cookie = response.cookies.get("lms_signin_brand");
    expect(cookie?.value).toBe("school");
    expect(cookie?.path).toBe("/");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.maxAge).toBe(60 * 60 * 24 * 180);
  });

  // Behind Amplify a route handler's request URL carries an internal host, so
  // the redirect must not name any host: the browser stays on the one it used.
  // It takes no input either, so no query can point it elsewhere.
  it("redirects to the relative path /, naming no host", () => {
    expect(GET().headers.get("location")).toBe("/");
  });

  it("is never cached, so each visit renews the cookie", () => {
    expect(GET().headers.get("cache-control")).toBe("no-store");
  });

  it("sends the cookie only over HTTPS in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(GET().cookies.get("lms_signin_brand")?.secure).toBe(true);
  });

  it("does not mark the cookie secure outside production, where sign-in runs on http://localhost", () => {
    expect(GET().cookies.get("lms_signin_brand")?.secure).toBe(false);
  });
});
