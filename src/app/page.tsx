import { cookies } from "next/headers";
import LoginForm from "./LoginForm";
import { SIGNIN_BRAND_COOKIE, signinBrandFromCookie } from "@/lib/signin-brand";

export default async function LoginPage() {
  const brand = signinBrandFromCookie((await cookies()).get(SIGNIN_BRAND_COOKIE)?.value);
  return <LoginForm brand={brand} />;
}
