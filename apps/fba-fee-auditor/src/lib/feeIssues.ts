// What counts as an issue worth a ClickUp task, and the words the task carries.
// Pure, so it can be tested; clickupTasks.ts does the talking to ClickUp.
//
// The task has to stand on its own: the fee auditor runs on one PC, so its
// links don't open for whoever the task is assigned to.

import type { Sides } from "@platform/calc";
import type { FeeCheck, FeeCheckRow } from "./feeCheck";
import type { MeasurementChange, Verdict } from "./measurementChanges";

export type IssueKind = "overcharge" | "measurement_variance" | "remeasured" | "remeasured_no_box";

export interface FeeIssue {
  sku: string;
  asin: string | null;
  kind: IssueKind;
  amazonSides: Sides | null;
  amazonWeightLb: number | null;
  amazonTier: string | null;
  boxSides: Sides | null;
  boxWeightLb: number | null;
  boxTier: string | null;
  amazonFee: number | null;
  boxFee: number | null;
  deltaPerUnit: number;
  perYear: number | null;
  /** Amazon's measurement before a re-measure; absent when the fee alone is the issue. */
  before: { sides: Sides | null; weightLb: number | null; tier: string | null; fee: number | null } | null;
  reportId: string;
  reportCreatedAt: string | null;
}

/** Re-measures that cost nothing (now matches the box, or is billed less) stay in the email only. */
const HARMLESS: Verdict[] = ["now_matches", "now_smaller"];

const keyOf = (sku: string) => sku.trim().toLowerCase();

/**
 * One issue per SKU: a fee above the Library box, or a re-measure that isn't
 * harmless. A fee below the box is not an issue - raising it with Amazon could
 * only put the fee up - and a SKU with no box has nothing to compare until
 * Amazon re-measures it.
 */
export function buildIssues(fc: FeeCheck | null, changes: MeasurementChange[]): FeeIssue[] {
  const changeBySku = new Map(changes.map((c) => [keyOf(c.sku), c]));
  const out = new Map<string, FeeIssue>();

  const fromRow = (r: FeeCheckRow, c: MeasurementChange | undefined, kind: IssueKind): FeeIssue => ({
    sku: r.sku,
    asin: r.asin,
    kind,
    amazonSides: r.amazonSides ?? null,
    amazonWeightLb: r.amazonWeightLb ?? null,
    amazonTier: r.amazonTier ?? null,
    boxSides: r.boxSides ?? null,
    boxWeightLb: r.boxWeightLb ?? null,
    boxTier: r.boxTier ?? null,
    amazonFee: r.amazonFee,
    boxFee: r.boxFee,
    deltaPerUnit: r.deltaPerUnit,
    perYear: r.perYear,
    before: c ? { sides: c.before.sides, weightLb: c.before.weightLb, tier: c.before.tier, fee: c.before.fee } : null,
    reportId: fc!.reportId,
    reportCreatedAt: fc!.reportCreatedAt,
  });

  for (const r of fc?.rows ?? []) {
    const c = changeBySku.get(keyOf(r.sku));
    if (r.status === "overcharge" || r.status === "measurement_variance") {
      out.set(keyOf(r.sku), fromRow(r, c, r.status));
    } else if (c && !HARMLESS.includes(c.verdict)) {
      out.set(keyOf(r.sku), fromRow(r, c, c.verdict === "no_box" ? "remeasured_no_box" : "remeasured"));
    }
  }
  return [...out.values()];
}

/** What is remembered about an issue, to tell "the same one again" from a new one. */
export interface IssueSnapshot {
  kind: IssueKind;
  amazonSides: Sides | null;
  amazonWeightLb: number | null;
  boxSides: Sides | null;
  boxWeightLb: number | null;
}

export const snapshotOf = (i: FeeIssue): IssueSnapshot => ({
  kind: i.kind,
  amazonSides: i.amazonSides,
  amazonWeightLb: i.amazonWeightLb,
  boxSides: i.boxSides,
  boxWeightLb: i.boxWeightLb,
});

const isFee = (k: IssueKind) => k === "overcharge" || k === "measurement_variance";
const near = (a: number | null, b: number | null, tol: number) =>
  a == null || b == null ? a === b : Math.abs(a - b) <= tol + 1e-9;
const sameSides = (a: Sides | null, b: Sides | null) =>
  !a || !b
    ? a === b
    : near(a.longest, b.longest, 0.05) && near(a.median, b.median, 0.05) && near(a.shortest, b.shortest, 0.05);

/**
 * Same measurements, same box, same sort of problem. Fees are left out on
 * purpose: Amazon's rates change on dates, and that alone isn't a new issue.
 */
export function sameIssue(a: IssueSnapshot, b: IssueSnapshot): boolean {
  return (
    isFee(a.kind) === isFee(b.kind) &&
    sameSides(a.amazonSides, b.amazonSides) &&
    near(a.amazonWeightLb, b.amazonWeightLb, 0.01) &&
    sameSides(a.boxSides, b.boxSides) &&
    near(a.boxWeightLb, b.boxWeightLb, 0.01)
  );
}

// --- Words --------------------------------------------------------------------

const usd = (n: number | null) => (n == null ? "—" : `$${n.toFixed(2)}`);
const inch = (s: Sides | null) =>
  s ? `${s.longest.toFixed(2)} × ${s.median.toFixed(2)} × ${s.shortest.toFixed(2)} in` : "—";
const cm = (s: Sides | null) =>
  s ? `${(s.longest * 2.54).toFixed(1)} × ${(s.median * 2.54).toFixed(1)} × ${(s.shortest * 2.54).toFixed(1)} cm` : "—";
const lb = (w: number | null) => (w == null ? "—" : `${w.toFixed(2)} lb`);
const grams = (w: number | null) => (w == null ? "—" : `${Math.round(w * 453.592)} g`);
/** "UsLargeStandardSize" → "Large standard", as the Library side is worded. */
const tier = (t: string | null) => {
  if (!t) return "—";
  const s = t.replace(/^Us/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[- ]size$/i, "");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
};
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "date unknown");

/** Put in every description, so a task can be recognised if local records are lost. */
export const markerOf = (sku: string) => `Fee auditor ref: ${sku.trim().toUpperCase()}`;

export function taskName(i: FeeIssue): string {
  const id = i.asin ? `${i.sku} (${i.asin})` : i.sku;
  if (i.kind === "remeasured" || i.kind === "remeasured_no_box") return `Amazon remeasured ${id}`;
  return `Open Amazon reimbursement case: FBA fee ${usd(i.deltaPerUnit)} too high – ${id}`;
}

const table = (i: FeeIssue) => {
  const cols = i.before ? ["Amazon before", "Amazon now", "Our box"] : ["Amazon", "Our box"];
  const row = (label: string, before: string, now: string, box: string) =>
    `| ${[label, ...(i.before ? [before] : []), now, box].join(" | ")} |`;
  const b = i.before;
  return [
    `| | ${cols.join(" | ")} |`,
    `|${" --- |".repeat(cols.length + 1)}`,
    row("Size (in)", inch(b?.sides ?? null), inch(i.amazonSides), inch(i.boxSides)),
    row("Size (cm)", cm(b?.sides ?? null), cm(i.amazonSides), cm(i.boxSides)),
    row(
      "Weight",
      `${lb(b?.weightLb ?? null)} / ${grams(b?.weightLb ?? null)}`,
      `${lb(i.amazonWeightLb)} / ${grams(i.amazonWeightLb)}`,
      i.boxWeightLb == null ? "—" : `${lb(i.boxWeightLb)} / ${grams(i.boxWeightLb)}`,
    ),
    // Only when it says something: same tier everywhere is noise.
    ...(new Set([b?.tier, i.amazonTier, i.boxTier].filter(Boolean).map((t) => tier(t!))).size > 1
      ? [row("Size tier", tier(b?.tier ?? null), tier(i.amazonTier), tier(i.boxTier))]
      : []),
    row("FBA fee", usd(b?.fee ?? null), usd(i.amazonFee), usd(i.boxFee)),
  ].join("\n");
};

const summary = (i: FeeIssue) =>
  isFee(i.kind)
    ? `${i.before ? "Amazon remeasured this product and now charges" : "Amazon charges"} ${usd(i.amazonFee)} per unit. Our box should cost ${usd(i.boxFee)}: ${usd(i.deltaPerUnit)} too much${
        i.perYear ? `, about $${i.perYear.toLocaleString("en-US")} a year` : ""
      }.`
    : i.kind === "remeasured_no_box"
      ? "Amazon remeasured this product. It has no approved box in the Product Library to compare with."
      : "Amazon remeasured this product. The fee is still right for our box.";

/** The one thing to do, in one line. */
const action = (i: FeeIssue) =>
  isFee(i.kind)
    ? `Open a case with Amazon: ask them to remeasure this product and reimburse the ${usd(i.deltaPerUnit)} per unit we were overcharged.`
    : i.kind === "remeasured_no_box"
      ? "Measure one packed unit and add the box to the Product Library."
      : "Check Amazon's new measurement. If it's wrong, open a case and ask them to remeasure. No reimbursement needed, the fee is still right.";

/** Short on purpose: what to do, the problem, the numbers, and where the box lives. */
export function taskDescription(i: FeeIssue, libraryUrl: string | null): string {
  return [
    `**Action: ${action(i)}**`,
    summary(i),
    table(i),
    ...(libraryUrl ? [`[Open ${i.sku} in the Product Library](${libraryUrl})`] : []),
    markerOf(i.sku),
  ].join("\n\n");
}

/** Comment for an open task when the numbers behind it changed. */
export function changedComment(i: FeeIssue): string {
  return [
    `The numbers changed in Amazon's fee report of ${day(i.reportCreatedAt)}.`,
    summary(i),
    `Amazon now: ${cm(i.amazonSides)} (${inch(i.amazonSides)}), ${lb(i.amazonWeightLb)}`,
    `Our box: ${cm(i.boxSides)} (${inch(i.boxSides)}), ${lb(i.boxWeightLb)}`,
  ].join("\n");
}

export const resolvedComment = (r: FeeCheckRow, reportCreatedAt: string | null) =>
  `Amazon's fee now matches our box: ${usd(r.amazonFee)} per unit in the fee report of ${day(reportCreatedAt)}. This task can be closed.`;
