/**
 * Create (or promote) an admin account.  Usage: npm run admin:create
 *
 * Sign-up is disabled and the Users admin page comes in Phase 6, so this is how the first real
 * admin is made. Reads ADMIN_EMAIL and ADMIN_PASSWORD from .env.local; remove ADMIN_PASSWORD
 * from the file afterwards. Never prints the password.
 */
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing ${name} in .env.local.`);
    process.exit(1);
  }
  return value;
}

async function main() {
  const email = env("ADMIN_EMAIL").toLowerCase();
  const password = env("ADMIN_PASSWORD");
  const fullName = process.env.ADMIN_NAME?.trim() || email.split("@")[0];
  if (password.length < 10) {
    console.error("ADMIN_PASSWORD must be at least 10 characters.");
    process.exit(1);
  }

  const db = createClient<Database>(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: list, error: listError } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (listError) throw new Error(`List users: ${listError.message}`);
  let user = list.users.find((u) => u.email?.toLowerCase() === email);

  if (user) {
    const { error } = await db.auth.admin.updateUserById(user.id, {
      password,
      email_confirm: true,
      app_metadata: { role: "admin" },
    });
    if (error) throw new Error(`Update user: ${error.message}`);
    console.log(`Existing account ${email}: password updated, role set to admin.`);
  } else {
    const { data, error } = await db.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: "admin" },
      user_metadata: { full_name: fullName },
    });
    if (error || !data.user) throw new Error(`Create user: ${error?.message}`);
    user = data.user;
    console.log(`Created admin account ${email}.`);
  }

  const { error: profileError } = await db
    .from("profiles")
    .update({ role: "admin", is_active: true, full_name: fullName })
    .eq("id", user.id);
  if (profileError) throw new Error(`Update profile: ${profileError.message}`);
  console.log("Profile: admin, active. Now remove ADMIN_PASSWORD from .env.local.");
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
