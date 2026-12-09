// Which rates a fee report should be audited against.
//
// Amazon's estimated-fees report states the fee in force when Amazon last
// refreshed it - which it does "at least once every 72 hours" - not the fee on
// the day the audit happens to run. Auditing a report from 14 January against
// 15 January's rates (non-peak, or a new year's schedule with new size tiers)
// reports the whole rate change as an overcharge. So the reference comes from
// the REPORT's date, and a report close enough to a change that Amazon may not
// have caught up is audited against both sides: only a gap that is an
// overcharge either way is reported as one.

import { scheduleInEffect } from "./feeSchedules";
import { calculateFBATierAndFee } from "./fbaFees";
import {
  auditCatalog,
  isPeakSeason,
  rankAndSummarize,
  type AmazonMeasuredRow,
  type AuditFinding,
  type AuditOptions,
  type AuditResult,
  type RealMeasurement,
} from "./feeAudit";

/** How far behind the report's creation time Amazon's fee figures can be. */
export const FEE_REPORT_LAG_DAYS = 3;

export interface AuditPricing {
  /** ISO day the pricing applies to. */
  date: string;
  scheduleId: string;
  scheduleLabel: string;
  effectiveFrom: string;
  peakSeason: boolean;
  /** Peak rates for this schedule are estimates until Amazon publishes them. */
  peakEstimated: boolean;
  options: AuditOptions;
}

/** Schedules whose peak rates are our estimate, not Amazon's published figure. */
const ESTIMATED_PEAK = new Set(["us-2027"]);

export function auditPricingAt(date: Date): AuditPricing {
  const schedule = scheduleInEffect(date);
  const peakSeason = isPeakSeason(date);
  return {
    date: date.toISOString().slice(0, 10),
    scheduleId: schedule.id,
    scheduleLabel: schedule.label,
    effectiveFrom: schedule.effectiveFrom,
    peakSeason,
    peakEstimated: peakSeason && ESTIMATED_PEAK.has(schedule.id),
    options: {
      peakSeason,
      ...(schedule.table ? { feeTable: schedule.table } : {}),
      fuelSurchargeRate: schedule.fuelSurchargeRate,
    },
  };
}

const samePricing = (a: AuditPricing, b: AuditPricing) =>
  a.scheduleId === b.scheduleId && a.peakSeason === b.peakSeason;

/**
 * The pricings a report could reflect: the one at its creation time, and - if
 * the rates changed within the lag window before it - the one before.
 */
export function auditPricingsForReport(reportCreated: Date, lagDays = FEE_REPORT_LAG_DAYS): AuditPricing[] {
  const now = auditPricingAt(reportCreated);
  const before = auditPricingAt(new Date(reportCreated.getTime() - lagDays * 86_400_000));
  return samePricing(now, before) ? [now] : [now, before];
}

const SEVERITY: Record<AuditFinding["status"], number> = {
  ok: 0,
  undercharge: 0,
  missing_measurement: 0,
  missing_amazon: 0,
  measurement_variance: 1,
  overcharge: 2,
};

const describe = (p: AuditPricing) => `${p.scheduleLabel}, ${p.peakSeason ? "peak" : "non-peak"}`;

export interface ReportAudit extends AuditResult {
  /** The pricing in force at the report's creation time. */
  pricing: AuditPricing;
  /** Set when the report sits within the lag window of a rate change. */
  alsoChecked: AuditPricing | null;
}

/**
 * Audit a fee report against the rates in force when Amazon produced it. When
 * that is ambiguous, each SKU keeps the LEAST severe finding of the two, so a
 * rate change can never be reported as an overcharge.
 */
export function auditFeeReport(
  rows: AmazonMeasuredRow[],
  real: RealMeasurement[],
  reportCreated: Date,
  extra: Omit<AuditOptions, "peakSeason" | "feeTable" | "fuelSurchargeRate"> = {},
): ReportAudit {
  const [primary, other] = auditPricingsForReport(reportCreated);
  const a = auditCatalog(rows, real, { ...extra, ...primary.options });
  if (!other) return { ...a, pricing: primary, alsoChecked: null };

  const b = auditCatalog(rows, real, { ...extra, ...other.options });
  const bBySku = new Map(b.findings.map((f) => [f.sku.trim().toLowerCase(), f]));
  const merged = a.findings.map((fa) => {
    const fb = bBySku.get(fa.sku.trim().toLowerCase());
    if (!fb) return fa;
    const sa = SEVERITY[fa.status];
    const sb = SEVERITY[fb.status];
    const pick =
      sb < sa || (sb === sa && fb.recoverablePerUnit < fa.recoverablePerUnit) ? fb : fa;
    const used = pick === fa ? primary : other;
    if (sa !== sb || Math.abs(fa.feeDeltaPerUnit - fb.feeDeltaPerUnit) > 0.005) {
      return {
        ...pick,
        notes: [
          ...pick.notes,
          `Amazon's report was produced within ${FEE_REPORT_LAG_DAYS} days of a rate change, so its fee may ` +
            `still be on ${describe(other)} or already on ${describe(primary)}. Judged on ${describe(used)}, ` +
            `whichever is kinder to Amazon, so the change itself isn't counted as an overcharge.`,
        ],
      };
    }
    return pick;
  });
  return { ...rankAndSummarize(merged), pricing: primary, alsoChecked: other };
}

/**
 * What one unit of the real box should cost to fulfil, at a pricing and a
 * selling price: base fee for the season, plus the fuel surcharge, then the
 * SIPP discount or packaging fee - the same arithmetic the audit uses, so the
 * two can't disagree. Hazmat follows the Library's flag.
 */
export function correctFulfilmentFee(
  real: RealMeasurement,
  sellingPrice: number,
  pricing: AuditPricing,
): { fee: number; tier: string } {
  const o = pricing.options;
  const r = calculateFBATierAndFee(
    real.lengthCm,
    real.widthCm,
    real.heightCm,
    real.weightKg,
    sellingPrice,
    real.hazmat ?? false,
    o.feeTable,
    real.sippCertified,
  );
  const base = o.peakSeason ? r.feePeak : r.feeNonPeak;
  const fee = base * (1 + (o.fuelSurchargeRate ?? 0)) + (r.sipp?.amount ?? 0);
  return { fee: Math.round(fee * 100) / 100, tier: r.tier };
}
