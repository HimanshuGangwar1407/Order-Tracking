import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Header pg_cron (via pg_net) and `npm run cron:*` send. */
export const CRON_SECRET_HEADER = "x-cron-secret";

/** Constant-time check of the cron secret. False when CRON_SECRET isn't set (fail closed). */
export function isCronRequest(headers: Headers, secret: string | undefined = process.env.CRON_SECRET): boolean {
  const given = headers.get(CRON_SECRET_HEADER);
  if (!secret || secret.length < 16 || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
