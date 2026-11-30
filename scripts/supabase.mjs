#!/usr/bin/env node
// Thin wrapper around the Supabase CLI for our hosted-project workflow (no Docker/local stack).
// Reads SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF and SUPABASE_DB_PASSWORD from .env.local
// (loaded by `node --env-file-if-exists`). The CLI reads the token and password from the
// environment, so they never appear on the command line.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const [command, ...extra] = process.argv.slice(2);
const need = (name) => {
  if (!process.env[name]) {
    console.error(`Missing ${name}. Add it to .env.local (see .env.example).`);
    process.exit(1);
  }
  return process.env[name];
};

const cli = (args, opts = {}) => {
  const res = spawnSync("npx", ["supabase", ...args], { stdio: opts.capture ? ["inherit", "pipe", "inherit"] : "inherit", shell: process.platform === "win32", encoding: "utf8" });
  if (res.status !== 0) process.exit(res.status ?? 1);
  return res.stdout;
};

// Auth: either `npx supabase login` (stored by the CLI) or SUPABASE_ACCESS_TOKEN in .env.local.
// SUPABASE_DB_PASSWORD is optional; the CLI reads it from the environment when it needs it.

switch (command) {
  case "link":
    cli(["link", "--project-ref", need("SUPABASE_PROJECT_REF")]);
    break;
  case "push":
    cli(["db", "push", "--remote", ...extra]);
    break;
  case "types": {
    const out = cli(["gen", "types", "--remote", "--lang", "typescript", "--schema", "public"], { capture: true });
    writeFileSync("src/lib/supabase/database.types.ts", out);
    console.log("Wrote src/lib/supabase/database.types.ts");
    break;
  }
  default:
    console.error("Usage: node scripts/supabase.mjs <link|push|types>");
    process.exit(1);
}
