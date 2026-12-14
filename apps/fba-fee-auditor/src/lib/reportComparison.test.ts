import { describe, expect, it } from "vitest";
import type { AmazonMeasuredRow } from "@platform/calc";
import { compareReports, comparisonCsv, comparisonHtml, explainFeeChange } from "./reportComparison";

const row = (sku: string, o: Partial<AmazonMeasuredRow> = {}): AmazonMeasuredRow => ({
  sku,
  asin: "B0" + sku,
  longestSide: 10,
  medianSide: 8,
  shortestSide: 3,
  itemPackageWeight: 1.2,
  productSizeTier: "UsLargeStandardSize",
  expectedFulfillmentFee: 5,
  ...o,
});
const prev = { reportId: "111", createdAt: "2026-12-08T06:30:00Z" };
const cur = { reportId: "222", createdAt: "2026-12-09T06:30:00Z" };

describe("compareReports", () => {
  const cmp = compareReports(
    prev,
    [row("A"), row("B"), row("C")],
    cur,
    [row("A"), row("B", { itemPackageWeight: 1.4 }), row("C", { expectedFulfillmentFee: 5.2 })],
    ["a", "b", "c", "zzz"],
  );

  it("lists every watched product in both reports, changed first", () => {
    expect(cmp.rows.map((r) => r.sku)).toEqual(["B", "A", "C"]);
    expect(cmp.rows[0].changed).toBe(true);
  });

  it("marks a fee-only change as same measurement, fee changed", () => {
    const c = cmp.rows.find((r) => r.sku === "C")!;
    expect(c.changed).toBe(false);
    expect(c.feeChanged).toBe(true);
  });

  it("names both reports in the email table and the CSV", () => {
    expect(comparisonHtml(cmp)).toContain("111");
    expect(comparisonHtml(cmp)).toContain("2026-12-09 06:30 UTC");
    const csv = comparisonCsv(cmp).split("\r\n");
    expect(csv[0]).toContain("Previous report 111");
    expect(csv[2]).toBe("B,B0B,changed,10,8,3,1.2,UsLargeStandardSize,5,10,8,3,1.4,UsLargeStandardSize,5,");
  });
});

describe("why a fee changed with the same measurement", () => {
  const m = (fee: number, price: number | null) => ({ longest: 5.39, median: 3.62, shortest: 2.01, weightLb: 0.22, tier: "UsLargeStandardSize", fee, price });
  const dec = (d: string) => `2026-12-${d}T08:25:00Z`;

  it("price dropped under $10: the low-price rate, no action (SPBATH0034)", () => {
    const r = explainFeeChange(m(4.36, 12.99), m(3.51, 9.97), dec("12"), dec("14"));
    expect(r).toEqual({ explained: true, text: "Price went from $12.99 to $9.97. Under $10 Amazon charges a lower FBA fee. No action needed." });
  });

  it("price back to $10 or more: the normal rate again", () => {
    expect(explainFeeChange(m(3.51, 9.97), m(4.36, 10.99), dec("12"), dec("14")).text).toContain("normal FBA fee again");
  });

  it("peak season starting or ending, and a new rate schedule", () => {
    expect(explainFeeChange(m(3.2, 15), m(3.5, 15), "2026-10-14T08:00:00Z", "2026-10-15T08:00:00Z").text).toContain("peak rates started");
    expect(explainFeeChange(m(3.5, 15), m(3.2, 15), "2027-01-14T08:00:00Z", "2027-01-15T08:00:00Z")).toMatchObject({ explained: true });
  });

  it("anything else is flagged, not explained away", () => {
    const r = explainFeeChange(m(3.51, 15), m(3.9, 15), dec("12"), dec("14"));
    expect(r.explained).toBe(false);
    expect(r.text).toContain("Worth a look");
    // Old saved checks carry no price: never guess a price reason.
    expect(explainFeeChange(m(4.36, null), m(3.51, null), dec("12"), dec("14")).explained).toBe(false);
  });

  it("shows the reason in the email and the CSV", () => {
    const cmp = compareReports(prev, [row("D", { yourPrice: 12.99, expectedFulfillmentFee: 4.36 })], cur, [row("D", { yourPrice: 9.97, expectedFulfillmentFee: 3.51 })], ["d"]);
    expect(comparisonHtml(cmp)).toContain("Fee changed. Price went from $12.99 to $9.97.");
    expect(comparisonCsv(cmp)).toContain("Under $10 Amazon charges a lower FBA fee. No action needed.");
    expect(compareReports(prev, [row("E")], cur, [row("E", { itemPackageWeight: 2 })], ["e"]).rows[0].feeReason).toBeUndefined();
  });
});
