import { publicOrigin } from "@/lib/publicOrigin";
import { NextResponse } from "next/server";
import { runMeasurementCheck } from "@/lib/measurementAlerts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Compare the newest fee report with the last one alerted on. Called daily by
 * the gateway's scheduler after it requests a fresh report; `?force=1` from the
 * UI re-checks even a report already seen.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const result = await runMeasurementCheck({ force: url.searchParams.get("force") === "1", origin: publicOrigin(req) });
  return NextResponse.json(result);
}
