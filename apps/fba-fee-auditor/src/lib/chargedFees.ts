// What Amazon actually charged to fulfil each unit, against what the real box
// should have cost.
//
// The fee report the main audit reads is Amazon's ESTIMATE for today. This
// reads the money: every order's FBAPerUnitFulfillmentFee from the Finances
// API (the gateway's monthly scan, per SKU and marketplace), divided by the
// units shipped. Compared with the correct fee for the Product Library's box
// at that month's rates, the gap is money already paid, not a forecast.
//
// It never gives Amazon less benefit of the doubt than the evidence allows:
//  - a month that straddles a rate change (Oct and Jan peak edges, the 15 Jan
//    schedule) is judged against the dearer of the rates in force that month;
//  - an average selling price near $10 is judged against the dearer of the
//    under-$10 and $10-$50 columns, since some orders may sit either side;
//  - only US orders, in US dollars.

import {
  auditPricingAt,
  correctFulfilmentFee,
  type AuditPricing,
  type RealMeasurement,
} from "@platform/calc";

/** One SKU's totals for a month, as the gateway's service-fee scan returns them. */
export interface SkuMonthTotals {
  units_sold: number;
  units_refunded: number;
  sales: number;
  refunds: number;
  /** Fee type -> cost (positive = paid). */
  fees: Record<string, number>;
}

export interface ChargedMonth {
  /** "YYYY-MM" */
  month: string;
  /** US marketplace, per SKU (as the gateway keys it). */
  bySku: Record<string, SkuMonthTotals>;
}

export interface ChargedRow {
  sku: string;
  month: string;
  units: number;
  avgPrice: number | null;
  /** Average FBA fulfilment fee Amazon took per unit. */
  chargedPerUnit: number;
  /** The correct fee range for the real box that month (low..high across the rates and price bands in play). */
  correctLow: number;
  correctHigh: number;
  /** Charged above the top of the correct range, per unit (0 when within it). */
  overPerUnit: number;
  /** overPerUnit x units: money paid. */
  overTotal: number;
  /** Charged below the bottom of the range - Amazon took less; nothing owed. */
  underPerUnit: number;
  correctTier: string;
  /**
   * spike: charged well above the correct fee for a month - worth a case.
   * drift: a few cents over - a handful of orders billed high.
   * match: within a couple of cents. under: Amazon took less.
   */
  kind: "spike" | "drift" | "match" | "under";
}

export interface ChargedSku {
  sku: string;
  units: number;
  charged: number;
  overTotal: number;
  /** Money in spike months only - the part worth raising with Amazon. */
  spikeTotal: number;
  months: ChargedRow[];
}

export interface ChargedFeesResult {
  months: string[];
  skus: ChargedSku[];
  totalOver: number;
  /** Spike months across all SKUs. */
  totalSpikes: number;
  totalCharged: number;
  /** SKUs with FBA fees but no box in the Library - can't be checked. */
  unmeasured: string[];
}

/** Per-unit gap below which a difference is rounding, not money. */
const CENT_TOLERANCE = 0.02;
/** A month is a spike at this much per unit over the correct fee, and this much money. */
export const SPIKE_PER_UNIT = 0.1;
export const SPIKE_MIN_TOTAL = 25;
/** Average prices this close to $10 may mix both price columns. */
const PRICE_BAND_MARGIN = 1.5;

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d, 12));

/** Every pricing in force at some point in the month. */
export function pricingsInMonth(month: string): AuditPricing[] {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const out: AuditPricing[] = [];
  for (const d of [1, 14, 15, last]) {
    const p = auditPricingAt(iso(y, m, Math.min(d, last)));
    if (!out.some((q) => q.scheduleId === p.scheduleId && q.peakSeason === p.peakSeason)) out.push(p);
  }
  return out;
}

export function auditChargedFees(
  months: ChargedMonth[],
  measurements: RealMeasurement[],
  inScope: (sku: string) => boolean,
  /** Lowercased SKU -> ISO date SIPP certification started, from Amazon's SIPP report. */
  sippFrom: Record<string, string> = {},
): ChargedFeesResult {
  const real = new Map(measurements.map((m) => [m.sku.trim().toLowerCase(), m]));
  const bySku = new Map<string, ChargedSku>();
  const unmeasured = new Set<string>();

  for (const { month, bySku: rows } of months) {
    const pricings = pricingsInMonth(month);
    for (const [skuRaw, t] of Object.entries(rows)) {
      const sku = skuRaw.trim();
      if (!inScope(sku)) continue;
      const fee = t.fees?.FBAPerUnitFulfillmentFee ?? 0;
      if (!(t.units_sold > 0) || !(fee > 0)) continue;
      const box = real.get(sku.toLowerCase());
      if (!box) {
        unmeasured.add(sku);
        continue;
      }
      // SIPP applies from its certification date: before it the full rate was
      // right, and in the month it started either could be.
      const boxes = sippBoxes(box, month, sippFrom[sku.toLowerCase()]);

      const avgPrice = t.sales > 0 ? t.sales / t.units_sold : null;
      const prices =
        avgPrice == null
          ? [9.99, 10.0]
          : Math.abs(avgPrice - 10) <= PRICE_BAND_MARGIN
            ? [avgPrice, 9.99, 10.0]
            : [avgPrice];
      let low = Infinity;
      let high = -Infinity;
      let tier = "";
      for (const p of pricings) {
        for (const price of prices) for (const b of boxes) {
          const c = correctFulfilmentFee(b, price, p);
          if (c.fee < low) low = c.fee;
          if (c.fee > high) {
            high = c.fee;
            tier = c.tier;
          }
        }
      }

      const chargedPerUnit = fee / t.units_sold;
      const over = chargedPerUnit - high > CENT_TOLERANCE ? chargedPerUnit - high : 0;
      const under = low - chargedPerUnit > CENT_TOLERANCE ? low - chargedPerUnit : 0;
      const row: ChargedRow = {
        sku,
        month,
        units: t.units_sold,
        avgPrice: avgPrice == null ? null : r2(avgPrice),
        chargedPerUnit: r2(chargedPerUnit),
        correctLow: r2(low),
        correctHigh: r2(high),
        overPerUnit: r2(over),
        overTotal: r2(over * t.units_sold),
        underPerUnit: r2(under),
        correctTier: tier,
        kind:
          over >= SPIKE_PER_UNIT && over * t.units_sold >= SPIKE_MIN_TOTAL
            ? "spike"
            : over > 0
              ? "drift"
              : under > 0
                ? "under"
                : "match",
      };
      const agg = bySku.get(sku.toLowerCase()) ?? { sku, units: 0, charged: 0, overTotal: 0, spikeTotal: 0, months: [] };
      if (row.kind === "spike") agg.spikeTotal = r2(agg.spikeTotal + row.overTotal);
      agg.units += t.units_sold;
      agg.charged = r2(agg.charged + fee);
      agg.overTotal = r2(agg.overTotal + row.overTotal);
      agg.months.push(row);
      bySku.set(sku.toLowerCase(), agg);
    }
  }

  const skus = [...bySku.values()]
    .map((s) => ({ ...s, months: s.months.sort((a, b) => b.month.localeCompare(a.month)) }))
    .sort((a, b) => b.spikeTotal - a.spikeTotal || b.overTotal - a.overTotal || b.charged - a.charged);
  return {
    months: months.map((m) => m.month).sort(),
    skus,
    totalOver: r2(skus.reduce((t, s) => t + s.overTotal, 0)),
    totalSpikes: r2(skus.reduce((t, s) => t + s.spikeTotal, 0)),
    totalCharged: r2(skus.reduce((t, s) => t + s.charged, 0)),
    unmeasured: [...unmeasured].sort(),
  };
}

function sippBoxes(box: RealMeasurement, month: string, from: string | undefined): RealMeasurement[] {
  if (box.sippCertified !== true || !from) return [box];
  const fromMonth = from.slice(0, 7);
  if (month < fromMonth) return [{ ...box, sippCertified: undefined }];
  if (month === fromMonth) return [box, { ...box, sippCertified: undefined }];
  return [box];
}

function r2(n: number) {
  return Math.round(n * 100) / 100;
}
