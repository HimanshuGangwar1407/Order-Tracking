#!/usr/bin/env node
// Call a cron route locally (pg_cron in the hosted database can't reach localhost).
//   npm run cron:poll                 → POST http://localhost:3000/api/cron/poll-tracking
//   BASE_URL=https://… npm run cron:poll
// Sends CRON_SECRET (from .env.local) in the x-cron-secret header; never prints it.
const job = process.argv[2];
if (!job || !/^[a-z0-9-]+$/.test(job)) {
  console.error("Usage: node scripts/cron.mjs <job>   e.g. poll-tracking");
  process.exit(1);
}
const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error("Missing CRON_SECRET in .env.local");
  process.exit(1);
}
const base = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const res = await fetch(`${base}/api/cron/${job}`, {
  method: "POST",
  headers: { "x-cron-secret": secret, "content-type": "application/json" },
  body: "{}",
  signal: AbortSignal.timeout(90_000),
});
const text = await res.text();
console.log(`HTTP ${res.status}`);
try {
  console.log(JSON.stringify(JSON.parse(text), null, 2));
} catch {
  console.log(text.slice(0, 500));
}
process.exit(res.ok ? 0 : 1);
