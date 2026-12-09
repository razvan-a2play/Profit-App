import { NextResponse } from "next/server";
import { getGateway } from "@/lib/gateway";
import { fetchRealMeasurements, fetchActiveSkus, fetchHazmatFlags } from "@/lib/productLibrary";
import { getSippCertified, getSippReportedSkus, sippStatusOf } from "@/lib/sippCertification";
import { getSippPortfolio } from "@/lib/sippPortfolio";
import { auditChargedFees, pricingsInMonth, type ChargedMonth } from "@/lib/chargedFees";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** The last `n` complete months, newest last, as "YYYY-MM". */
function lastMonths(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = n; i >= 1; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

const window = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1)).toISOString(),
    end: new Date(Date.UTC(y, m, 1)).toISOString(),
  };
};

/**
 * GET /api/charged-fees?months=12 - the FBA fulfilment fee Amazon actually
 * took per unit each month (Finances API, US orders), against what the real
 * box should cost at that month's rates. Months still being scanned by the
 * gateway are listed as pending; ask again in a few minutes.
 */
export async function GET(req: Request) {
  const want = Math.min(24, Math.max(1, Number(new URL(req.url).searchParams.get("months")) || 12));
  try {
    const gw = getGateway();
    const candidate = lastMonths(want);
    // A month needs Amazon's published rates for every day of it. Before the
    // first dated schedule (15 Jan 2026) there is nothing to judge against -
    // pricing 2025 orders on 2026 rates would invent gaps either way.
    const unsupported = candidate.filter((m) => pricingsInMonth(m).some((p) => p.effectiveFrom > p.date));
    const months = candidate.filter((m) => !unsupported.includes(m));

    const [library, active, hazmat] = await Promise.all([
      fetchRealMeasurements(),
      fetchActiveSkus(),
      fetchHazmatFlags(),
    ]);
    const certified = getSippCertified();
    const reported = getSippReportedSkus();
    for (const m of library.measurements) {
      const key = m.sku.trim().toLowerCase();
      m.hazmat = hazmat.flags[key] ?? false;
      m.sippCertified = sippStatusOf(key, certified, reported);
    }
    const sippFrom: Record<string, string> = {};
    for (const [sku, s] of Object.entries(getSippPortfolio()?.bySku ?? {})) {
      if (s.certificationDate) sippFrom[sku] = s.certificationDate;
    }

    // One month at a time: cached months answer instantly; an uncached one
    // starts the gateway's background scan and comes back "scanning".
    const loaded: ChargedMonth[] = [];
    const pending: string[] = [];
    for (const month of months) {
      const { start, end } = window(month);
      const out = await gw(
        `/finances/service-fees?posted_after=${encodeURIComponent(start)}&posted_before=${encodeURIComponent(end)}`,
      );
      const us = out?.by_market?.US?.by_sku;
      if (out?.ready === false || !us) pending.push(month);
      else loaded.push({ month, bySku: us });
    }

    const inScope = (sku: string) => active.has(sku.trim().toLowerCase());
    const result = auditChargedFees(loaded, library.measurements, inScope, sippFrom);
    return NextResponse.json({ ...result, pending, unsupported });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Couldn't read charged fees." },
      { status: 502 },
    );
  }
}
