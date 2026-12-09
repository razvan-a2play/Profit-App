// Aged inventory: what each bucket is costing, and what it will cost next.
//
// Amazon's aged-inventory surcharge starts at 181 days and steps up sharply —
// a unit that crosses 365 days costs many times what it did at 181. So the
// number that matters is rarely today's bill; it is what the 91-180 bucket
// turns into if nothing sells before it ages over.
//
// THE SURCHARGE IS PRICED PER CUBIC FOOT, NOT PER UNIT. The rates below are
// dollars per cubic foot per month, confirmed against Amazon's own per-SKU
// estimate: $0.51 / $1.00 / $1.50 / ~$5.90 / $7.90 implied across the tiers.
// Applying them per unit overstated this catalogue's bill by 10x ($548 against
// Amazon's own $52), because these are small toys — a tenth of a cubic foot
// each. So the charge is taken from Amazon's figure and never re-derived; the
// rate is used only to project the bucket that is not being charged yet.

import type { AgedRow } from "./amazonInventory";

/**
 * Amazon's published US aged-inventory surcharge, $ per cubic foot per month,
 * by step. Used only to say what a step-up WILL cost; what is charged today is
 * always Amazon's own figure. The jump that matters: 241-270 -> 271-300 is
 * $1.50 -> $5.45, about 3.6x.
 */
export const AIS_RATE_PER_CUFT: Record<string, number> = {
  "181-210": 0.5,
  "211-240": 1.0,
  "241-270": 1.5,
  "271-300": 5.45,
  "301-330": 5.7,
  "331-365": 5.9,
  "366-455": 6.9,
  "456-plus": 7.9,
};
/** Steps oldest first, as stock is sold (oldest units leave first). */
export const AIS_STEPS_OLDEST_FIRST = ["456-plus", "366-455", "331-365", "301-330", "271-300", "241-270", "211-240", "181-210"];
const NEXT_STEP: Record<string, string> = {
  "181-210": "211-240",
  "211-240": "241-270",
  "241-270": "271-300",
  "271-300": "301-330",
  "301-330": "331-365",
  "331-365": "366-455",
  "366-455": "456-plus",
};
/** The tier a unit lands in the month it crosses 181 days. */
export const AIS_ENTRY_RATE_PER_CUFT = 0.5;

export interface AgedSku {
  sku: string;
  asin: string | null;
  productName: string | null;
  yourPrice: number | null;
  age0_90: number;
  age91_180: number;
  age181_270: number;
  age271_330: number;
  age331_365: number;
  age365Plus: number;
  totalUnits: number;
  /** Units already past 181 days. */
  activeUnits: number;
  /** Units aged 91-180 — nothing owed yet, but next in line. */
  riskUnits: number;
  /** Amazon's own estimate of next month's surcharge for this SKU. */
  monthlyLtsf: number;
  /** Units Amazon will charge at the next charge date. */
  chargedUnits: number;
  /**
   * Units under 181 days today that Amazon says will be charged next time —
   * i.e. the ones actually tipping into a threshold. Amazon's forecast, not
   * ours: chargedUnits minus what is already aged.
   */
  crossingUnits: number;
  /** Units sold in the last 30 / 90 days, to judge whether they clear first. */
  unitsShippedT30: number;
  unitsShippedT90: number;
  daysOfSupply: number | null;
  /**
   * Days to sell the crossing units at the faster of the two recent rates.
   * Null when nothing is crossing or the SKU has no sales to measure.
   */
  daysToClearCrossing: number | null;
  /** Cubic feet per unit. */
  itemVolumeCuFt: number | null;
  /**
   * What the 91-180 bucket starts costing once it crosses 181 days:
   * units x cubic feet x the entry rate. Null when Amazon gives no volume,
   * because a per-unit guess would be wrong by an order of magnitude.
   */
  projectedMonthlyLtsf: number | null;
  /** Retail value of the aged units — what removal or liquidation gives up. */
  agedRetailValue: number;
  /** Units a day, the faster of the 30- and 90-day rates. */
  salesPerDay: number;
  /**
   * Units aged 91-180 expected to reach 181 days unsold, selling oldest first
   * at `salesPerDay`. What `projectedMonthlyLtsf` is priced on.
   */
  agingUnits: number;
  /** Days to sell every unit already past 181 days. Null with no sales. */
  daysToSellAged: number | null;
  /** Amazon's per-step split, oldest first. */
  steps: { tier: string; units: number; cost: number }[];
  /**
   * Units sitting in 241-270 that are still there in 30 days after sales -
   * they move to 271-300, where the rate is ~3.6x.
   */
  cliffUnits: number;
  /**
   * What next month's bill grows by as unsold units move up a step, at
   * published rates. 0 when nothing moves up.
   */
  stepUpNextMonth: number | null;
  /** Units on hand with no sale in 90 days. */
  noSales90: boolean;
  /** Last 30 days sold under a quarter of the 90-day pace (listing problem?). */
  salesDropped: boolean;
  /** One thing to do, plain words. Null when nothing is needed. */
  action: AgedAction | null;
  /** The oldest bucket carrying units, for sorting and display. */
  oldestBucket: string | null;
}

/** Days to shift `units` at `perDay`, or null when the question is moot. */
function daysToClear(units: number, perDay: number): number | null {
  if (units <= 0 || perDay <= 0) return null;
  return Math.round((units / perDay) * 10) / 10;
}

export type AgedActionKind = "no_sales" | "sales_dropped" | "cliff" | "slow_aged" | "aging_soon" | "clears";

export interface AgedAction {
  kind: AgedActionKind;
  /** Needs a person (false: informational, e.g. it sells out of it). */
  urgent: boolean;
  text: string;
}

/**
 * Of `aging` units aged 91-180 (ages spread evenly), how many reach 181 days
 * before they sell, when `aged` older units sell first at `perDay`.
 *
 * Unit r (0 = oldest of the 91-180 bucket) crosses 181 in about 90*r/N days
 * and sells at (aged + r)/perDay days. It is charged when it sells later than
 * it crosses, which holds for every r once perDay*90 <= N, and otherwise for
 * r < aged*N / (90*perDay - N).
 */
export function unsoldBeforeAgeing(aged: number, aging: number, perDay: number): number {
  if (aging <= 0) return 0;
  if (perDay <= 0) return aging;
  const capacity = perDay * 90;
  if (capacity <= aging) return aging;
  return Math.min(aging, Math.ceil((aged * aging) / (capacity - aging)));
}

/**
 * Steps after 30 days of selling oldest-first: what is left in each step, and
 * what the bill grows by as those units move up one step. Needs volume.
 */
function stepUp(
  steps: { tier: string; units: number }[],
  perDay: number,
  vol: number | null,
): { cliffUnits: number; increase: number | null } {
  let toSell = perDay * 30;
  let cliffUnits = 0;
  let increase = 0;
  for (const tier of AIS_STEPS_OLDEST_FIRST) {
    const units = steps.find((s) => s.tier === tier)?.units ?? 0;
    const sold = Math.min(units, toSell);
    toSell -= sold;
    const left = units - sold;
    if (left <= 0) continue;
    if (tier === "241-270") cliffUnits = Math.round(left);
    const next = NEXT_STEP[tier];
    if (next && vol) increase += left * vol * (AIS_RATE_PER_CUFT[next] - AIS_RATE_PER_CUFT[tier]);
  }
  return { cliffUnits, increase: vol ? round2(increase) : null };
}

const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
const money = (n: number) => `$${n.toFixed(2)}`;

/** Below this a month, an aged-stock cost is noted but needs no action. */
export const SMALL_MONTHLY_USD = 5;

/** The one thing to do about a SKU, most pressing first. */
export function agedActionOf(s: Omit<AgedSku, "action">): AgedAction | null {
  if (s.noSales90) {
    return {
      kind: "no_sales",
      urgent: true,
      text: `No sales in 90 days with ${fmt(s.totalUnits)} units in stock. Check the listing is active and buyable.`,
    };
  }
  if (s.salesDropped) {
    return {
      kind: "sales_dropped",
      urgent: true,
      text: `Sales dropped: ${fmt(s.unitsShippedT30)} in the last 30 days against ${fmt(s.unitsShippedT90)} in 90. Check stock, price and Buy Box.`,
    };
  }
  if (s.cliffUnits > 0) {
    return {
      kind: "cliff",
      urgent: true,
      text: `${fmt(s.cliffUnits)} units pass 270 days next month, where the fee is ~3.6x${
        s.stepUpNextMonth ? ` (about +${money(s.stepUpNextMonth)}/month)` : ""
      }. Discount or remove them first.`,
    };
  }
  if (s.monthlyLtsf > 0) {
    if (s.daysToSellAged != null && s.daysToSellAged <= 30) {
      return {
        kind: "clears",
        urgent: false,
        text: `Paying ${money(s.monthlyLtsf)}/month, but sales clear the aged units in about ${Math.ceil(s.daysToSellAged)} days. No action needed.`,
      };
    }
    const pace =
      s.daysToSellAged == null ? "Nothing is selling" : `Selling the aged units takes about ${Math.ceil(s.daysToSellAged)} days`;
    const total = s.monthlyLtsf + (s.stepUpNextMonth ?? 0);
    if (total < SMALL_MONTHLY_USD) {
      return { kind: "slow_aged", urgent: false, text: `Small: ${money(s.monthlyLtsf)}/month. ${pace}. Let it sell.` };
    }
    return {
      kind: "slow_aged",
      urgent: true,
      text: `Paying ${money(s.monthlyLtsf)}/month${
        s.stepUpNextMonth && s.stepUpNextMonth >= 0.5 ? `, rising to about ${money(total)} next month` : ""
      }. ${pace}. Discount, or remove them.`,
    };
  }
  if (s.agingUnits > 0) {
    return {
      kind: "aging_soon",
      // Unknown volume can't be priced, so it stays a question for a person.
      urgent: s.projectedMonthlyLtsf == null || s.projectedMonthlyLtsf >= SMALL_MONTHLY_USD,
      text: `${fmt(s.agingUnits)} units reach 181 days before they sell${
        s.projectedMonthlyLtsf ? `, about ${money(s.projectedMonthlyLtsf)}/month` : ""
      }. Sell faster, and don't send more for now.`,
    };
  }
  return null;
}

export interface AgedTotals {
  skus: number;
  age0_90: number;
  age91_180: number;
  age181_270: number;
  age271_330: number;
  age331_365: number;
  age365Plus: number;
  totalUnits: number;
  activeUnits: number;
  riskUnits: number;
  monthlyLtsf: number;
  annualLtsf: number;
  projectedMonthlyLtsf: number;
  chargedUnits: number;
  crossingUnits: number;
  agedRetailValue: number;
  /** Units aged 91-180 that will reach 181 days unsold. */
  agingUnits: number;
  /** Units moving past 270 days a month from now. */
  cliffUnits: number;
  /** What the bill grows by next month as unsold units move up a step. */
  stepUpNextMonth: number;
  /** SKUs with something to do. */
  needAction: number;
}

const BUCKETS: [keyof AgedRow, string][] = [
  ["age365Plus", "365+ days"],
  ["age331_365", "331-365 days"],
  ["age271_330", "271-330 days"],
  ["age181_270", "181-270 days"],
  ["age91_180", "91-180 days"],
  ["age0_90", "0-90 days"],
];

export function toAgedSku(r: AgedRow): AgedSku {
  const activeUnits = r.age181_270 + r.age271_330 + r.age331_365 + r.age365Plus;
  const price = r.yourPrice ?? 0;
  const vol = r.itemVolumeCuFt ?? null;
  // Take the better of the two windows: a SKU that has picked up recently
  // should not be judged on a quarter of slow weeks, or the reverse.
  const perDay = Math.max(r.unitsShippedT30 / 30, r.unitsShippedT90 / 90);
  const agingUnits = unsoldBeforeAgeing(activeUnits, r.age91_180, perDay);
  const steps = AIS_STEPS_OLDEST_FIRST.map((tier) => {
    const t = (r.aisTiers ?? []).find((x) => x.tier === tier);
    return t ? { tier, units: t.units, cost: t.cost } : null;
  }).filter((t): t is { tier: string; units: number; cost: number } => t != null);
  const up = stepUp(steps, perDay, vol);
  const base: Omit<AgedSku, "action"> = {
    sku: r.sku,
    asin: r.asin,
    productName: r.productName,
    yourPrice: r.yourPrice,
    age0_90: r.age0_90,
    age91_180: r.age91_180,
    age181_270: r.age181_270,
    age271_330: r.age271_330,
    age331_365: r.age331_365,
    age365Plus: r.age365Plus,
    totalUnits: r.totalUnits,
    activeUnits,
    riskUnits: r.age91_180,
    // Amazon's own number. Never recomputed — see the note at the top.
    monthlyLtsf: round2(r.aisMonthly),
    chargedUnits: r.aisUnits,
    crossingUnits: Math.max(0, r.aisUnits - activeUnits),
    unitsShippedT30: r.unitsShippedT30,
    unitsShippedT90: r.unitsShippedT90,
    daysOfSupply: r.daysOfSupply,
    // Take the better of the two windows: a SKU that has picked up recently
    // should not be judged on a quarter of slow weeks, or the reverse.
    daysToClearCrossing: daysToClear(
      Math.max(0, r.aisUnits - activeUnits),
      Math.max(r.unitsShippedT30 / 30, r.unitsShippedT90 / 90),
    ),
    itemVolumeCuFt: vol,
    // The 91-180 bucket lands in the 181-210 tier first, so that is the rate
    // it starts at — applied to its VOLUME, which is how Amazon charges.
    // Only the units that will NOT sell first: a fast seller's 91-180 bucket
    // is gone long before it ages, and pricing all of it overstated the bill.
    projectedMonthlyLtsf: vol != null && vol > 0 ? round2(agingUnits * vol * AIS_ENTRY_RATE_PER_CUFT) : null,
    agedRetailValue: round2(activeUnits * price),
    oldestBucket: BUCKETS.find(([k]) => (r[k] as number) > 0)?.[1] ?? null,
    salesPerDay: round2(perDay),
    agingUnits,
    daysToSellAged: activeUnits > 0 && perDay > 0 ? Math.round((activeUnits / perDay) * 10) / 10 : null,
    steps,
    cliffUnits: up.cliffUnits,
    stepUpNextMonth: up.increase,
    noSales90: r.totalUnits >= 10 && r.unitsShippedT30 === 0 && r.unitsShippedT90 === 0,
    // A quarter of the 90-day pace or less, on a SKU that sold properly and
    // still has stock (a stock-out explains a drop with nothing on the shelf).
    salesDropped:
      r.totalUnits >= 20 && r.unitsShippedT90 >= 30 && r.unitsShippedT30 * 3 < r.unitsShippedT90 * 0.25,
  };
  return { ...base, action: agedActionOf(base) };
}

/** Aged first, then by what it costs. A SKU paying nothing sorts last. */
export function rankAged(rows: AgedSku[]): AgedSku[] {
  return [...rows].sort(
    (a, b) =>
      b.monthlyLtsf - a.monthlyLtsf ||
      (b.projectedMonthlyLtsf ?? 0) - (a.projectedMonthlyLtsf ?? 0) ||
      b.totalUnits - a.totalUnits,
  );
}

export function totalAged(rows: AgedSku[]): AgedTotals {
  const sum = (f: (r: AgedSku) => number) => rows.reduce((t, r) => t + f(r), 0);
  const monthly = round2(sum((r) => r.monthlyLtsf));
  return {
    skus: rows.length,
    age0_90: sum((r) => r.age0_90),
    age91_180: sum((r) => r.age91_180),
    age181_270: sum((r) => r.age181_270),
    age271_330: sum((r) => r.age271_330),
    age331_365: sum((r) => r.age331_365),
    age365Plus: sum((r) => r.age365Plus),
    totalUnits: sum((r) => r.totalUnits),
    activeUnits: sum((r) => r.activeUnits),
    riskUnits: sum((r) => r.riskUnits),
    monthlyLtsf: monthly,
    annualLtsf: round2(monthly * 12),
    projectedMonthlyLtsf: round2(sum((r) => r.projectedMonthlyLtsf ?? 0)),
    chargedUnits: sum((r) => r.chargedUnits),
    crossingUnits: sum((r) => r.crossingUnits),
    agedRetailValue: round2(sum((r) => r.agedRetailValue)),
    agingUnits: sum((r) => r.agingUnits),
    cliffUnits: sum((r) => r.cliffUnits),
    stepUpNextMonth: round2(sum((r) => r.stepUpNextMonth ?? 0)),
    needAction: rows.filter((r) => r.action?.urgent).length,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
