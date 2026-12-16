import { createHash, timingSafeEqual } from "crypto";

/**
 * Machine-to-machine access for read-only integration routes (`/api/integrations/*`), which
 * other Avanti services call with no user session. The caller sends
 * `Authorization: Bearer <token>`; the token is a shared secret held in this app's env.
 *
 * Returns "disabled" when the env var is unset (the route then answers 503, so an
 * environment without the secret never serves the data), "ok" on a match, else "denied".
 */
export function checkIntegrationToken(
  authorization: string | null,
  expected: string | undefined
): "ok" | "denied" | "disabled" {
  const want = expected?.trim();
  if (!want) return "disabled";
  const got = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  if (!got) return "denied";
  // Hash both sides so the comparison is constant-time whatever their lengths.
  const a = createHash("sha256").update(got).digest();
  const b = createHash("sha256").update(want).digest();
  return timingSafeEqual(a, b) ? "ok" : "denied";
}
