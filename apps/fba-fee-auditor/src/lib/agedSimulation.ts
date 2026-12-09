// Month-by-month simulation of one SKU's aged stock: at each monthly charge
// date, how many units are past 181 days, what Amazon charges, and when it is
// clear. Plus: what daily sales would clear it by a given charge date.
//
// Model, stated so it can be checked:
// - Start at the next charge date from Amazon's own per-step counts (units in
//   181-210, 211-240 ...), which are exact 30-day age bands.
// - Younger units are spread evenly: what is left of 91-180 over 91-180, and
//   0-90 over 0-90.
// - Each month every unit ages 30 days, and a month of sales leaves, oldest
//   first (Amazon mostly ships the oldest stock).
// - Charge = units x cubic feet x Amazon's published rate for their age.
// - No new stock arrives. Sales stay at today's pace.

import { AIS_RATE_PER_CUFT, type AgedSku } from "./agedInventory";

interface Cohort {
  /** Youngest age in the band, in days, at the current charge date. */
  age: number;
  units: number;
}

export interface SimMonth {
  /** Charge date, ISO yyyy-mm-dd. */
  date: string;
  /** Units past 181 days at that charge. */
  agedUnits: number;
  /** Of which past 270 days (the ~3.6x rate). */
  over270: number;
  /** What Amazon charges that month. Null without volume. */
  charge: number | null;
  /** Units expected to sell in the month after. */
  soldAfter: number;
}

export interface AgedSimulation {
  salesPerDay: number;
  months: SimMonth[];
  /** First charge date with nothing aged, or null if not within the horizon. */
  clearBy: string | null;
  /** Sum of the charges until clear (or the horizon). */
  totalCharge: number | null;
  /** Daily sales needed to be clear (no charge) by each of the next charge dates. */
  targets: { date: string; perDay: number }[];
}

const HORIZON_MONTHS = 12;

/** Amazon's step for a unit of this age. */
function stepOf(age: number): string | null {
  if (age < 181) return null;
  if (age < 211) return "181-210";
  if (age < 241) return "211-240";
  if (age < 271) return "241-270";
  if (age < 301) return "271-300";
  if (age < 331) return "301-330";
  if (age < 366) return "331-365";
  if (age < 456) return "366-455";
  return "456-plus";
}

const STEP_START: Record<string, number> = {
  "181-210": 181,
  "211-240": 211,
  "241-270": 241,
  "271-300": 271,
  "301-330": 301,
  "331-365": 331,
  "366-455": 366,
  "456-plus": 456,
};

/** Stock at the next charge date, oldest first. */
export function startingCohorts(r: AgedSku): Cohort[] {
  const out: Cohort[] = [];
  if (r.steps.length > 0) {
    for (const s of r.steps) out.push({ age: STEP_START[s.tier] ?? 181, units: s.units });
  } else if (r.chargedUnits > 0) {
    // No per-step split from the gateway: treat everything charged as entering.
    out.push({ age: 181, units: r.chargedUnits });
  }
  const young91 = Math.max(0, r.age91_180 - r.crossingUnits);
  for (const age of [151, 121, 91]) out.push({ age, units: young91 / 3 });
  for (const age of [61, 31, 1]) out.push({ age, units: r.age0_90 / 3 });
  return out.filter((c) => c.units > 0).sort((a, b) => b.age - a.age);
}

function addMonths(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 15)).toISOString().slice(0, 10);
}

function run(start: Cohort[], perDay: number, vol: number | null, firstDate: string, months: number): SimMonth[] {
  let cohorts = start.map((c) => ({ ...c }));
  const out: SimMonth[] = [];
  for (let m = 0; m < months; m++) {
    let aged = 0;
    let over270 = 0;
    let charge = 0;
    for (const c of cohorts) {
      const step = stepOf(c.age);
      if (!step) continue;
      aged += c.units;
      if (c.age >= 271) over270 += c.units;
      if (vol) charge += c.units * vol * AIS_RATE_PER_CUFT[step];
    }
    // A month of sales, oldest first, then everything ages 30 days.
    let toSell = perDay * 30;
    let sold = 0;
    for (const c of cohorts) {
      const take = Math.min(c.units, toSell);
      c.units -= take;
      toSell -= take;
      sold += take;
    }
    out.push({
      date: addMonths(firstDate, m),
      agedUnits: Math.round(aged),
      over270: Math.round(over270),
      charge: vol ? Math.round(charge * 100) / 100 : null,
      soldAfter: Math.round(sold),
    });
    cohorts = cohorts.filter((c) => c.units > 0.5).map((c) => ({ ...c, age: c.age + 30 }));
  }
  return out;
}

/** Lowest daily sales at which nothing is aged at charge `month` (0 = the next one). */
function perDayToClear(start: Cohort[], vol: number | null, firstDate: string, month: number): number {
  const total = start.reduce((t, c) => t + c.units, 0);
  const clear = (s: number) => run(start, s, vol, firstDate, month + 1)[month].agedUnits === 0;
  if (clear(0)) return 0;
  let lo = 0;
  let hi = Math.max(1, total / 30);
  if (!clear(hi)) return Math.ceil(hi);
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (clear(mid)) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi * 10) / 10;
}

/**
 * Simulate a SKU from its next charge date (`firstChargeDate`, yyyy-mm-dd).
 * Months are listed until the first clear one, or the 12-month horizon.
 */
export function simulateAged(r: AgedSku, firstChargeDate: string, perDay = r.salesPerDay): AgedSimulation {
  const start = startingCohorts(r);
  const vol = r.itemVolumeCuFt && r.itemVolumeCuFt > 0 ? r.itemVolumeCuFt : null;
  const all = run(start, perDay, vol, firstChargeDate, HORIZON_MONTHS);
  const clearIdx = all.findIndex((m) => m.agedUnits === 0);
  const months = clearIdx === -1 ? all : all.slice(0, clearIdx + 1);
  const charged = months.filter((m) => m.agedUnits > 0);
  return {
    salesPerDay: perDay,
    months,
    clearBy: clearIdx === -1 ? null : all[clearIdx].date,
    totalCharge: vol ? Math.round(charged.reduce((t, m) => t + (m.charge ?? 0), 0) * 100) / 100 : null,
    // The next charge is already set by today's stock; the ones after it can still be avoided.
    targets: [1, 2, 3].map((m) => ({ date: addMonths(firstChargeDate, m), perDay: perDayToClear(start, vol, firstChargeDate, m) })),
  };
}
