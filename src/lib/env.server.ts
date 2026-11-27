import "server-only";
import { z } from "zod";
import { parse } from "./env";

const serverSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(20),
  APP_ENV: z.enum(["development", "production"]).default("development"),
});

let cached: z.infer<typeof serverSchema> | undefined;

/** Server-only secrets. Importing this from a Client Component fails the build. */
export function serverEnv() {
  cached ??= parse(serverSchema, {
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
    APP_ENV: process.env.APP_ENV || undefined,
  });
  return cached;
}
