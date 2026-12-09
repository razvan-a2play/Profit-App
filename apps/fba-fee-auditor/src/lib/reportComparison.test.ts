import { describe, expect, it } from "vitest";
import type { AmazonMeasuredRow } from "@platform/calc";
import { compareReports, comparisonCsv, comparisonHtml } from "./reportComparison";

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
    expect(csv[2]).toBe("B,B0B,changed,10,8,3,1.2,UsLargeStandardSize,5,10,8,3,1.4,UsLargeStandardSize,5");
  });
});
