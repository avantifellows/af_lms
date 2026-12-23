import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

describe("GET /school-lms (the Lakshya website's link)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("marks the browser for the School LMS screens and goes to the sign-in page", () => {
    const response = GET(new NextRequest("http://localhost:3000/school-lms"));

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    const cookie = response.cookies.get("lms_signin_brand");
    expect(cookie?.value).toBe("school");
    expect(cookie?.path).toBe("/");
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.maxAge).toBe(60 * 60 * 24 * 180);
  });

  it("always lands on the sign-in page, whatever the query asks for", () => {
    const response = GET(
      new NextRequest("http://localhost:3000/school-lms?callbackUrl=https://evil.example&next=//evil.example"),
    );
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
  });

  it("sends the cookie only over HTTPS in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = GET(new NextRequest("https://lms.example/school-lms"));
    expect(response.cookies.get("lms_signin_brand")?.secure).toBe(true);
  });
});
