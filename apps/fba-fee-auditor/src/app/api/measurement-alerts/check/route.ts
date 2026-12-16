import { publicOrigin } from "@/lib/publicOrigin";
import { NextResponse } from "next/server";
import { oncePerDay } from "@/lib/dailyOnce";
import { runMeasurementCheck } from "@/lib/measurementAlerts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Compare the newest fee report with the last one alerted on. Called daily by
 * the gateway's scheduler after it requests a fresh report; `?force=1` from the
 * UI re-checks even a report already seen. Schedulers pass `?auto=1`, which
 * sends at most one report a day.
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const run = () => runMeasurementCheck({ force: url.searchParams.get("force") === "1", origin: publicOrigin(req) });
  const result = url.searchParams.get("auto") === "1" ? await oncePerDay(run) : await run();
  return NextResponse.json(result);
}
