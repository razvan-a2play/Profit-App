import { describe, expect, it } from "vitest";
import { toAgedSku, totalAged } from "./agedInventory";
import type { AgedRow } from "./amazonInventory";
import { agedReason, agedReportCsv, agedReportHtml, agedReportSubject, nextChargeDate, widgetBuckets } from "./agedReport";

const row = (p: Partial<AgedRow>): AgedRow => ({
  sku: "SKU", asin: "B0X", productName: null, yourPrice: null,
  age0_90: 0, age91_180: 0, age181_270: 0, age271_330: 0, age331_365: 0, age365Plus: 0,
  totalUnits: 0, ltsfActiveUnits: 0, ltsfRiskUnits: 0, aisMonthly: 0, aisUnits: 0, aisTiers: [],
  itemVolumeCuFt: null, unitsShippedT30: 0, unitsShippedT90: 0, daysOfSupply: null, ...p,
});

const rows = [
  toAgedSku(row({ sku: "PAY", age181_270: 100, totalUnits: 150, age0_90: 50, aisMonthly: 20, aisUnits: 100, unitsShippedT30: 3, unitsShippedT90: 9 })),
  toAgedSku(row({ sku: "DEAD", age0_90: 40, age91_180: 60, totalUnits: 100 })),
  toAgedSku(row({ sku: "FINE", age0_90: 500, totalUnits: 500, unitsShippedT30: 300, unitsShippedT90: 900 })),
];
const input = { reportId: "R1", dataAsOf: "2026-12-01T07:00:00+00:00", rows, totals: totalAged(rows), origin: "http://localhost:3002", now: new Date("2026-12-01T08:00:00Z") };

describe("monthly aged report", () => {
  it("names the next 15th as the charge date", () => {
    expect(nextChargeDate(new Date("2026-12-01T00:00:00Z")).toISOString().slice(0, 10)).toBe("2026-12-15");
    expect(nextChargeDate(new Date("2026-12-20T00:00:00Z")).toISOString().slice(0, 10)).toBe("2027-01-15");
  });

  it("uses Amazon's widget buckets", () => {
    expect(widgetBuckets(input.totals).map((b) => b.units)).toEqual([650, 100, 0, 0]);
  });

  it("puts the charge and the count in the subject", () => {
    expect(agedReportSubject(input)).toBe("FBA aged inventory, Dec 2026: $20.00 surcharge on Dec 15 · 2 SKUs need attention");
  });

  it("lists only SKUs needing attention, with facts and no advice", () => {
    const html = agedReportHtml(input);
    expect(html).toContain("PAY");
    expect(html).toContain("DEAD");
    expect(html).not.toContain(">FINE<");
    expect(agedReason(rows[1])).toBe("No sales in 90 days · 100 in stock");
    expect(html).not.toMatch(/Discount|remove them|Check the listing/);
    expect(html).toContain("http://localhost:3002/?view=aged");
  });

  it("puts every SKU in the CSV", () => {
    const csv = agedReportCsv(input).trim().split("\r\n");
    expect(csv).toHaveLength(4);
    expect(csv[0].startsWith("sku,asin,total_units")).toBe(true);
  });
});
