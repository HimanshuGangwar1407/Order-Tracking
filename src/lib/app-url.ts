/**
 * Public base URL of the app (tracking links, invite / reset emails, webhook URLs).
 * NEXT_PUBLIC_APP_URL wins; on Vercel the production domain (VERCEL_PROJECT_PRODUCTION_URL, set
 * automatically) is the fallback, so links work even before the variable is added.
 */
export function appUrl(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.NEXT_PUBLIC_APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const vercel = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`;
  return "http://localhost:3000";
}
