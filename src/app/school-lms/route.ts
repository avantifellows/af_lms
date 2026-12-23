import { NextResponse } from "next/server";
import {
  SCHOOL_BRAND_VALUE,
  SIGNIN_BRAND_COOKIE,
  SIGNIN_BRAND_MAX_AGE_SECONDS,
} from "@/lib/signin-brand";

export const dynamic = "force-dynamic";

// The link the Lakshya website's "Access LMS" button opens. It marks the
// browser so the sign-in and sign-out screens read "School LMS" (see
// src/lib/signin-brand.ts), then goes to the usual sign-in page. Public: it
// reads and returns no data.
//
// The redirect is the relative path "/", never built from the request URL: a
// route handler's request URL carries the server's own host (behind Amplify an
// internal one), so an absolute redirect would send the browser off the site.
export function GET() {
  const response = new NextResponse(null, {
    status: 307,
    headers: { Location: "/", "Cache-Control": "no-store" },
  });
  response.cookies.set(SIGNIN_BRAND_COOKIE, SCHOOL_BRAND_VALUE, {
    path: "/",
    maxAge: SIGNIN_BRAND_MAX_AGE_SECONDS,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return response;
}
