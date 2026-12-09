// What happens to each SKU's fulfilment fee when Amazon reprices.
//
// Built on Amazon's own dated schedules (@platform/calc feeSchedules), so the
// "from" and "to" figures are each one published rate card, not an estimate.
// Priced at AMAZON'S measurement, because that is what Amazon will bill on the
// day; your box is shown alongside, since a SKU Amazon has mis-measured will
// keep being billed on the wrong band after the change too.

import {
  calculateFBATierAndFee,
  type AmazonMeasuredRow,
  type FeeSchedule,
  type RealMeasurement,
} from "@platform/calc";

const IN = 2.54;
const KG_PER_LB = 0.453592;

export interface FeeChangeRow {
  sku: string;
  asin?: string;
  productName?: string;
  price: number | null;
  /** Size tier under each schedule — 2027 adds new tiers, so a SKU can move. */
  tierFrom: string;
  tierTo: string;
  tierChanged: boolean;
  /** Per-unit fee at Amazon's measurement, fuel surcharge and SIPP included. */
  feeFrom: number;
  feeTo: number;
  change: number;
  changePct: number | null;
  /** The same at your real box, when the Library has one. */
  boxFeeFrom: number | null;
  boxFeeTo: number | null;
  /** Monthly units, from Amazon's inventory planning report. */
  monthlyUnits: number | null;
  /** change × monthlyUnits. */
  monthlyImpact: number | null;
}

export interface FeeChangeReport {
  from: { id: string; label: string; effectiveFrom: string };
  to: { id: string; label: string; effectiveFrom: string };
  rows: FeeChangeRow[];
  monthlyImpact: number;
  cheaper: number;
  dearer: number;
  unchanged: number;
  tierMoves: number;
  /** SKUs Amazon's report had no measurement for, so nothing could be priced. */
  unpriced: string[];
}

function fee(
  schedule: FeeSchedule,
  lengthCm: number,
  widthCm: number,
  heightCm: number,
  weightKg: number,
  price: number,
  hazmat: boolean,
  sippCertified: boolean,
): { fee: number; tier: string } {
  const r = calculateFBATierAndFee(
    lengthCm, widthCm, heightCm, weightKg, price, hazmat,
    schedule.table ?? undefined, sippCertified,
  );
  // Non-peak on both sides: the change is a change of RATE CARD; mixing the
  // holiday premium into one side would report the season as the repricing.
  const base = r.feeNonPeak * (1 + schedule.fuelSurchargeRate) + (r.sipp?.amount ?? 0);
  return { fee: Math.round(base * 100) / 100, tier: r.tier };
}

export function compareSchedules(
  from: FeeSchedule,
  to: FeeSchedule,
  amazonRows: AmazonMeasuredRow[],
  real: RealMeasurement[],
  monthlyUnitsBySku: Record<string, number> = {},
): FeeChangeReport {
  const realBySku = new Map(real.map((m) => [m.sku.trim().toLowerCase(), m]));
  const rows: FeeChangeRow[] = [];
  const unpriced: string[] = [];

  for (const a of amazonRows) {
    const key = a.sku.trim().toLowerCase();
    const m = realBySku.get(key);
    const price = a.yourPrice ?? null;
    if (a.longestSide == null || a.medianSide == null || a.shortestSide == null || a.itemPackageWeight == null) {
      unpriced.push(a.sku);
      continue;
    }
    const dims = [a.longestSide * IN, a.medianSide * IN, a.shortestSide * IN] as const;
    const kg = a.itemPackageWeight * KG_PER_LB;
    const hazmat = m?.hazmat ?? false;
    const sipp = m?.sippCertified ?? false;

    const f = fee(from, ...dims, kg, price ?? 0, hazmat, sipp);
    const t = fee(to, ...dims, kg, price ?? 0, hazmat, sipp);
    const boxFrom = m ? fee(from, m.lengthCm, m.widthCm, m.heightCm, m.weightKg, price ?? 0, hazmat, sipp).fee : null;
    const boxTo = m ? fee(to, m.lengthCm, m.widthCm, m.heightCm, m.weightKg, price ?? 0, hazmat, sipp).fee : null;

    const change = Math.round((t.fee - f.fee) * 100) / 100;
    const units = monthlyUnitsBySku[key] ?? null;
    rows.push({
      sku: a.sku,
      asin: a.asin,
      productName: a.productName,
      price,
      tierFrom: f.tier,
      tierTo: t.tier,
      tierChanged: f.tier.toLowerCase() !== t.tier.toLowerCase(),
      feeFrom: f.fee,
      feeTo: t.fee,
      change,
      changePct: f.fee > 0 ? Math.round((change / f.fee) * 10000) / 100 : null,
      boxFeeFrom: boxFrom,
      boxFeeTo: boxTo,
      monthlyUnits: units,
      monthlyImpact: units != null ? Math.round(change * units * 100) / 100 : null,
    });
  }

  // Biggest money first, then biggest per-unit move.
  rows.sort((x, y) => Math.abs(y.monthlyImpact ?? 0) - Math.abs(x.monthlyImpact ?? 0) || Math.abs(y.change) - Math.abs(x.change));

  return {
    from: { id: from.id, label: from.label, effectiveFrom: from.effectiveFrom },
    to: { id: to.id, label: to.label, effectiveFrom: to.effectiveFrom },
    rows,
    monthlyImpact: Math.round(rows.reduce((s, r) => s + (r.monthlyImpact ?? 0), 0) * 100) / 100,
    cheaper: rows.filter((r) => r.change < -0.005).length,
    dearer: rows.filter((r) => r.change > 0.005).length,
    unchanged: rows.filter((r) => Math.abs(r.change) <= 0.005).length,
    tierMoves: rows.filter((r) => r.tierChanged).length,
    unpriced,
  };
}
