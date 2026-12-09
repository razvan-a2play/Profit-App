import { NextResponse } from "next/server";
import { FEE_SCHEDULES, scheduleInEffect } from "@platform/calc";
import { getCachedFeeReport } from "@/lib/feeReportCache";
import { fetchActiveSkus, fetchHazmatFlags, fetchRealMeasurements } from "@/lib/productLibrary";
import { getSippCertified, getSippReportedSkus, sippStatusOf } from "@/lib/sippCertification";
import { compareSchedules } from "@/lib/feeChange";

export const dynamic = "force-dynamic";

/**
 * Preview the next Amazon repricing: each SKU's fulfilment fee under the
 * schedule in force today against the next published one.
 *
 * Uses the fee report the audit already caches (Amazon's own measurements) and
 * the Product Library, so it makes no Amazon call of its own and answers
 * instantly.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const today = new Date();
  const from = scheduleInEffect(today);
  const day = today.toISOString().slice(0, 10);
  const next = FEE_SCHEDULES.filter((s) => s.status === "ready" && s.effectiveFrom > day).sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  )[0];
  if (!next) {
    return NextResponse.json({
      ready: false,
      message: `No published schedule after ${from.label} yet — nothing to compare against.`,
    });
  }

  const report = getCachedFeeReport();
  if (!report) {
    return NextResponse.json({
      ready: false,
      message: "Run a live fee audit first — the preview prices SKUs on Amazon's own measurements from it.",
    });
  }

  const [library, hazmat, active] = await Promise.all([
    fetchRealMeasurements(),
    fetchHazmatFlags(),
    fetchActiveSkus(),
  ]);
  const sipp = getSippCertified();
  const reported = getSippReportedSkus();
  for (const m of library.measurements) {
    const key = m.sku.trim().toLowerCase();
    m.hazmat = hazmat.flags[key] ?? false;
    m.sippCertified = sippStatusOf(key, sipp, reported);
  }

  // Monthly units from Amazon's planning report, via the cached storage month;
  // without them the change is still shown per unit, just not in dollars.
  const monthlyUnits: Record<string, number> = {};
  try {
    const costs = await fetch(`${url.origin}/api/storage-costs`, { cache: "no-store" }).then((r) => r.json());
    for (const p of costs.planning ?? []) {
      if (p.sku && p.units_shipped_t90 != null) {
        monthlyUnits[String(p.sku).trim().toLowerCase()] = Math.round(p.units_shipped_t90 / 3);
      }
    }
  } catch {
    /* per-unit figures stand without it */
  }

  const rows = report.rows.filter((r) => active.has(r.sku.trim().toLowerCase()));
  const result = compareSchedules(from, next, rows, library.measurements, monthlyUnits);
  return NextResponse.json({ ready: true, ...result, feeReportFetchedAt: report.fetchedAt });
}
