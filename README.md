# Shipment Tracking

One dashboard for every shipment, from dispatch to delivery and returns, across all couriers
(Delhivery, Ekart and Shipway are integrated). There's no need to log in to each courier's portal.
Built with Next.js on Vercel and Supabase.

- Conventions, commands and status: [CLAUDE.md](CLAUDE.md)
- Architecture, schema and data flows: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Adding a courier: [docs/ADDING_A_COURIER.md](docs/ADDING_A_COURIER.md); per-courier notes are in `docs/couriers/`

## What it does

| Area | Highlights |
|---|---|
| **Dashboard** | KPIs for today, 7, 30 or 90 days or a custom range: total, in transit, out for delivery, delivered, delayed, open exceptions, RTO, COD pending. Charts and recent lists. Live updates through Supabase Realtime. |
| **Shipments** | Search by AWB, order, invoice, customer, phone, SKU, product or batch. Filters, sorting, column choice and bulk refresh/export/cancel. Create a shipment by booking it with the courier (AWB and label) or by tracking an existing AWB. Import CSV/Excel with a template, preview and error report. Add AWBs in bulk with automatic courier detection. |
| **Shipment page** | EDD vs actual, timeline (raw courier status on hover), route map, products and batches, customer, COD, POD (signature/photo/receiver/OTP), label, share link, notes, exceptions and activity log. |
| **Track** | Look up many AWBs or order numbers at once. Customers get a public branded page at `/track/<token or AWB>`. |
| **Exceptions** | Raised automatically every 30 minutes: SLA breach, no scan for X hours, failed delivery, address issue, RTO, lost/damaged, unknown courier status. Queue with assignee, priority, notes, follow-up and resolution. |
| **Product trace** | Search by SKU, product or batch, see every recipient, then export for a recall. |
| **Couriers** | Connected / Not configured / Error, Sync now, webhook URL, sync history, booking settings and performance (on-time %, transit days, RTO %, NDR %, by region). |
| **Reports** | SLA breach, courier, region, customer, product, COD reconciliation, RTO. Export to Excel/CSV/PDF, or schedule daily/weekly email. |
| **Notifications** | Email/SMS/WhatsApp templates and rules (customer or team) with a log. Email goes through Resend. SMS and WhatsApp are ready for a provider. |
| **COD & Returns** | COD collected / remitted / pending per shipment and per courier. RTO tracking with reason codes. |
| **Settings / Users / Audit** | Company profile and logo, SLA rules, no-scan threshold, polling interval, time zone, demo-data removal. Invites, roles and deactivation. Full audit log. |

Roles: **Admin** (everything), **Dispatch** (shipments, COD, returns), **Sales** (view, refresh,
exceptions, notes) and **Management** (read-only). These are enforced in the UI, in server actions and API routes, and in Postgres RLS.

## Quick start (development)

Requirements: Node.js 22+ and a Supabase project. Docker is not needed.

1. Run `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the Supabase keys, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `CRON_SECRET` and the courier variables you have (see the comments in the file).
3. In Supabase → Authentication → Sign In / Providers, turn **off** "Allow new users to sign up". Admins invite users. Also add `<app URL>/auth/accept` to Authentication → URL Configuration → Redirect URLs.
4. Run `npm run db:link`, then `npm run db:migrate`, then `npm run db:types`.
5. Create the first admin: set `ADMIN_EMAIL` and `ADMIN_PASSWORD`, run `npm run admin:create`, then remove the password from `.env.local`.
6. Run `npm run dev` and open http://localhost:3000.

### Demo data
```bash
npm run seed:demo              # ~300 realistic shipments (is_demo = true), with timelines, PODs, COD, RTO, exceptions
npm run seed:demo -- --reset   # remove the demo rows and load them again
```
Demo rows are marked `is_demo` and are never sent to a courier's API. Remove them in
**Settings → Remove demo data**, which deletes only demo rows and never your real data.

## Checks

```bash
npm run check        # lint + typecheck + unit tests + PGlite database/RLS tests
npm run build        # production build
npm run e2e          # browser click-through (Playwright) against a running app (BASE_URL)
npm run check:pages  # every page as Admin and Management, plus downloads and the public page
npm run smoke        # end-to-end check against the real Supabase project and couriers (read-only calls)
```
