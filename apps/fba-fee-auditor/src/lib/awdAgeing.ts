// AWD inventory ageing, and what the new aged-inventory tier will cost.
//
// From 1 March 2027 Amazon charges AWD inventory older than 365 days at 2.5x
// the standard storage rate (Seller Central, "Amazon Warehousing and
// Distribution fees", GAYG62Q3MPE6STFS). Amazon shows each FNSKU's age only on
// the Seller Central AWD Inventory dashboard; no API or report carries it.
//
// So age is rebuilt here from the API's receipt history: every AWD inbound
// shipment's date and units received per SKU. Stock leaves AWD oldest first
// (FIFO), so the units still on hand are the NEWEST receipts, and anything
// beyond them is older. That is an estimate of Amazon's figure, and the report
// says so; Amazon's dashboard is the check.

import type { MonthlyForecast } from "./salesForecast";

/** One AWD receipt line, as the gateway's /awd/receipts returns it. */
export interface AwdReceipt {
  shipment_id: string;
  /** ISO date. The shipment's last update - for a received shipment, its receive date. */
  received_date: string;
  warehouse: string;
  /** Destination state, which decides the rate region. */
  state: string;
  sku: string;
  units: number;
}

/** AWD storage rates per cubic foot per month, base tier (no Smart Storage or AMS discount). */
export const AWD_RATES = {
  westCoast: { standard: 0.57, aged: 1.43 },
  otherRegions: { standard: 0.48, aged: 1.2 },
} as const;

/** The aged tier's start date and threshold. */
export const AGED_TIER_FROM = "2027-03-01";
export const AGED_AFTER_DAYS = 365;

/**
 * States billed at the West Coast rate. Amazon names the region "West Coast
 * (including the West Coast Palletizable region)" without listing states;
 * these are the West Coast and the adjacent Arizona/Nevada facilities.
 */
const WEST_COAST = new Set(["CA", "OR", "WA", "NV", "AZ"]);

export function regionOf(state: string): "westCoast" | "otherRegions" {
  return WEST_COAST.has(state.trim().toUpperCase()) ? "westCoast" : "otherRegions";
}

/** A slice of one SKU's on-hand stock that shares a receive date. */
export interface AgeLayer {
  receivedDate: string | null; // null = older than the receipt history
  units: number;
  region: "westCoast" | "otherRegions";
}

export interface SkuAgeing {
  sku: string;
  onHand: number;
  /** Layers newest first, as FIFO leaves them. */
  layers: AgeLayer[];
  oldestDate: string | null;
  /** Units older than the receipt history - certainly old, of unknown age. */
  beyondHistory: number;
  cuftPerUnit: number | null;
  /** Units per day leaving AWD by recent FBA sales - the fallback when there is no forecast. */
  dailyOutflow: number;
  /** Where the outflow comes from: the sales forecast, recent FBA pace, or nothing. */
  outflowSource: "forecast" | "fbaPace" | "none";
  /** Forecast units for calendar 2027, when forecast. */
  forecast2027: number | null;
  /** One entry per checkpoint date. */
  checkpoints: Array<{
    date: string;
    /** Aged units if nothing leaves AWD before that date. */
    agedIfStill: number;
    /** Aged units if stock keeps leaving at the current pace, oldest first. */
    agedAtPace: number;
    /** Monthly cost of the aged units at the aged rate, at current pace. */
    agedMonthlyCost: number | null;
    /** What those units would cost a month at the standard rate - the difference is the new charge. */
    extraMonthlyCost: number | null;
    /** Months to sell the aged units from this date, oldest first. null = over 10 years or never. */
    clearsInMonths: number | null;
    /** Extra over standard paid from this date until the aged units have sold. */
    extraUntilCleared: number | null;
  }>;
}

export interface AwdAgeingReport {
  asOf: string;
  agedTierFrom: string;
  skus: SkuAgeing[];
  /** Totals at each checkpoint, at current pace. */
  totals: Array<{ date: string; agedUnits: number; agedMonthlyCost: number; extraMonthlyCost: number }>;
  /** SKUs on hand at AWD with no carton spec - their cost can't be priced. */
  unpriced: string[];
  /** Earliest receipt seen; stock older than this is "beyond history". */
  historyFrom: string | null;
}

const DAY = 24 * 3600 * 1000;
const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / DAY);

/**
 * Date the units on hand, newest receipts first. Whatever the receipts can't
 * account for is older than the history and reported as such, never dropped.
 */
export function layersFor(sku: string, onHand: number, receipts: AwdReceipt[]): AgeLayer[] {
  const mine = receipts
    .filter((r) => r.sku.trim().toLowerCase() === sku.trim().toLowerCase() && r.units > 0)
    .sort((a, b) => b.received_date.localeCompare(a.received_date)); // newest first
  const layers: AgeLayer[] = [];
  let left = onHand;
  for (const r of mine) {
    if (left <= 0) break;
    const take = Math.min(left, r.units);
    layers.push({ receivedDate: r.received_date, units: take, region: regionOf(r.state) });
    left -= take;
  }
  if (left > 0) {
    // On hand but not explained by any receipt in the window: older than it.
    const region = mine.length ? regionOf(mine[mine.length - 1].state) : "westCoast";
    layers.push({ receivedDate: null, units: left, region });
  }
  return layers;
}

/** Aged units on `date`, after `leaving` units have left oldest-first. */
function agedOn(layers: AgeLayer[], date: string, leaving: number) {
  // Walk oldest first: those leave first, and those are the ones that age.
  const oldestFirst = [...layers].reverse();
  let toLeave = leaving;
  let aged = 0;
  const agedByRegion = { westCoast: 0, otherRegions: 0 };
  for (const l of oldestFirst) {
    const gone = Math.min(toLeave, l.units);
    toLeave -= gone;
    const remain = l.units - gone;
    if (remain <= 0) continue;
    const isAged = l.receivedDate == null || daysBetween(l.receivedDate, date) > AGED_AFTER_DAYS;
    if (isAged) {
      aged += remain;
      agedByRegion[l.region] += remain;
    }
  }
  return { aged, agedByRegion };
}

const MONTH_CAP = 120;

function addMonths(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * Units leaving AWD between two dates. With a forecast, each month's units
 * spread evenly over its days; a month past the forecast uses the forecast's
 * average month. Without one, the flat daily pace.
 */
export function unitsBetween(
  forecast: Record<string, number> | undefined,
  daily: number,
  from: string,
  to: string,
): number {
  if (to <= from) return 0;
  if (!forecast) return daily * daysBetween(from, to);
  const vals = Object.values(forecast);
  const avgMonth = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  let total = 0;
  let cur = from;
  while (cur < to) {
    const monthStart = cur.slice(0, 7) + "-01";
    const next = addMonths(monthStart, 1);
    const end = next < to ? next : to;
    const daysInMonth = daysBetween(monthStart, next);
    const units = forecast[cur.slice(0, 7)] ?? avgMonth;
    total += (units * daysBetween(cur, end)) / daysInMonth;
    cur = end;
  }
  return total;
}

export function assessAwdAgeing(input: {
  asOf: string;
  /** Checkpoint dates to project to, e.g. the tier start and the months after. */
  checkpoints: string[];
  onHand: Record<string, number>;
  receipts: AwdReceipt[];
  /** Lowercased SKU -> cubic feet per unit as AWD stores it (carton share). */
  cuftPerUnit: Record<string, number>;
  /** Lowercased SKU -> units per day leaving AWD. Fallback when the SKU has no forecast. */
  dailyOutflow: Record<string, number>;
  /** Lowercased SKU -> month -> units sold. Preferred over dailyOutflow. */
  forecast?: MonthlyForecast;
}): AwdAgeingReport {
  const skus: SkuAgeing[] = [];
  const unpriced: string[] = [];

  for (const [sku, onHand] of Object.entries(input.onHand)) {
    if (onHand <= 0) continue;
    const key = sku.trim().toLowerCase();
    const layers = layersFor(sku, onHand, input.receipts);
    const cuft = input.cuftPerUnit[key] ?? null;
    if (cuft == null) unpriced.push(sku);
    const outflow = Math.max(0, input.dailyOutflow[key] ?? 0);
    const fc = input.forecast?.[key];
    const leaving = (from: string, to: string) => unitsBetween(fc, outflow, from, to);

    const checkpoints = input.checkpoints.map((date) => {
      const still = agedOn(layers, date, 0);
      const pace = agedOn(layers, date, Math.round(leaving(input.asOf, date)));
      const price = (rate: "standard" | "aged") =>
        cuft == null
          ? null
          : round(
              (pace.agedByRegion.westCoast * AWD_RATES.westCoast[rate] +
                pace.agedByRegion.otherRegions * AWD_RATES.otherRegions[rate]) *
                cuft,
            );
      const agedCost = price("aged");
      const stdCost = price("standard");
      const extra = agedCost != null && stdCost != null ? round(agedCost - stdCost) : null;

      // Sell the aged units down month by month: how long, and what the
      // aged premium costs on the units still there each month.
      let clearsInMonths: number | null = 0;
      let extraUntilCleared: number | null = extra == null ? null : 0;
      if (pace.aged > 0) {
        const perUnit = extra != null ? extra / pace.aged : null;
        let left = pace.aged;
        clearsInMonths = null;
        for (let m = 0; m < MONTH_CAP; m++) {
          const sold = leaving(addMonths(date, m), addMonths(date, m + 1));
          const end = Math.max(0, left - sold);
          if (perUnit != null && extraUntilCleared != null) extraUntilCleared += ((left + end) / 2) * perUnit;
          if (end <= 0) {
            clearsInMonths = m + (sold > 0 ? left / sold : 1);
            break;
          }
          left = end;
        }
        if (clearsInMonths == null) extraUntilCleared = null;
        else if (extraUntilCleared != null) extraUntilCleared = round(extraUntilCleared);
      }

      return {
        date,
        agedIfStill: still.aged,
        agedAtPace: pace.aged,
        agedMonthlyCost: agedCost,
        extraMonthlyCost: extra,
        clearsInMonths: clearsInMonths == null ? null : Math.round(clearsInMonths * 10) / 10,
        extraUntilCleared,
      };
    });

    const dated = layers.filter((l) => l.receivedDate != null);
    skus.push({
      sku,
      onHand,
      layers,
      oldestDate: layers.some((l) => l.receivedDate == null)
        ? null
        : dated.length
          ? dated[dated.length - 1].receivedDate
          : null,
      beyondHistory: layers.filter((l) => l.receivedDate == null).reduce((s, l) => s + l.units, 0),
      cuftPerUnit: cuft,
      dailyOutflow: outflow,
      outflowSource: fc ? "forecast" : outflow > 0 ? "fbaPace" : "none",
      forecast2027: fc
        ? Object.entries(fc).filter(([m]) => m.startsWith("2027-")).reduce((a, [, v]) => a + v, 0)
        : null,
      checkpoints,
    });
  }

  // Biggest new charge at the tier start first.
  const at0 = (s: SkuAgeing) => s.checkpoints[0]?.extraMonthlyCost ?? 0;
  skus.sort((a, b) => at0(b) - at0(a) || (b.checkpoints[0]?.agedAtPace ?? 0) - (a.checkpoints[0]?.agedAtPace ?? 0));

  const totals = input.checkpoints.map((date, i) => ({
    date,
    agedUnits: skus.reduce((s, k) => s + (k.checkpoints[i]?.agedAtPace ?? 0), 0),
    agedMonthlyCost: round(skus.reduce((s, k) => s + (k.checkpoints[i]?.agedMonthlyCost ?? 0), 0)),
    extraMonthlyCost: round(skus.reduce((s, k) => s + (k.checkpoints[i]?.extraMonthlyCost ?? 0), 0)),
  }));

  const dates = input.receipts.map((r) => r.received_date).sort();
  return {
    asOf: input.asOf,
    agedTierFrom: AGED_TIER_FROM,
    skus,
    totals,
    unpriced,
    historyFrom: dates[0] ?? null,
  };
}

function round(n: number, dp = 2): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
