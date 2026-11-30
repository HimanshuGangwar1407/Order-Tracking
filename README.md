# Shipment Tracking

One dashboard for every shipment, from dispatch to delivery (and returns), across all courier
partners. Built with Next.js on Vercel and Supabase.

- Project conventions and phase plan: [CLAUDE.md](CLAUDE.md)
- Architecture, schema and data flows: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## Quick start (development)

Requirements: Node.js 22+ and a Supabase project for development. Docker is not needed.

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`
     (Supabase Dashboard → Project Settings → API Keys)
   - `SUPABASE_ACCESS_TOKEN` (Account → Access Tokens), `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`
   - `SEED_USER_PASSWORD`: a password of your choice for the demo users
3. In the Supabase dashboard, under Authentication → Sign In / Providers, turn **off** "Allow new users to sign up".
   Accounts are created by admins.
4. `npm run db:link`, then `npm run db:migrate`, then `npm run db:types`
5. Create the first admin: set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env.local`, run
   `npm run admin:create`, then remove `ADMIN_PASSWORD` from the file.
6. `npm run dev` and open http://localhost:3000

Optional, for a separate *development* project only: `npm run db:seed` adds sample data and demo
logins (`admin@example.com`, `dispatch@example.com`, `sales@example.com`,
`management@example.com`, password = `SEED_USER_PASSWORD`). Never run it against the live database.

## Checks

```bash
npm run check   # lint + typecheck + tests (unit tests and PGlite database/RLS tests)
npm run build
```
