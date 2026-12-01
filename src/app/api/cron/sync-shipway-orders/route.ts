import type { NextRequest } from "next/server";
import { POST as importShipments } from "../import-shipments/route";

/**
 * Old name of the import job, kept so the pg_cron job scheduled before migration
 * ..._import_cron keeps working until that migration replaces it with "import-shipments".
 */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return importShipments(request);
}
