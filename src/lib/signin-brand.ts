// Which name the sign-in and sign-out screens carry.
//
// JNV Schools reach the LMS from the Lakshya website, and their product owner
// asked that those two screens not show the Avanti Fellows name or logo
// (23 Dec 2026). The LMS cannot tell who someone is before they sign in, so
// the Lakshya website links to /school-lms, which marks the browser with this
// cookie. Everyone else keeps the Avanti Fellows screens.
//
// The cookie says nothing about the person and grants nothing: it only picks
// the wording of two screens.

export const SIGNIN_BRAND_COOKIE = "lms_signin_brand";
export const SCHOOL_BRAND_VALUE = "school";

/** 180 days; every visit through /school-lms starts it again. */
export const SIGNIN_BRAND_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

export type SigninBrand = "avanti" | "school";

export function signinBrandFromCookie(value: string | undefined): SigninBrand {
  return value === SCHOOL_BRAND_VALUE ? "school" : "avanti";
}
