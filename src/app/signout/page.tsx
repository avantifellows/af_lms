import { cookies } from "next/headers";
import SignOutCard from "./SignOutCard";
import { SIGNIN_BRAND_COOKIE, signinBrandFromCookie } from "@/lib/signin-brand";

export default async function SignOutPage() {
  const brand = signinBrandFromCookie((await cookies()).get(SIGNIN_BRAND_COOKIE)?.value);
  return <SignOutCard brand={brand} />;
}
