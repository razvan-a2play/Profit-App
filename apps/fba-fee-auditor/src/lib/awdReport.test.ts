import { describe, expect, it } from "vitest";
import type { SkuAgeing } from "./awdAgeing";
import { awdBuckets, awdChargeDate, awdReportCsv, awdReportHtml, awdReportSubject, awdSkuLine } from "./awdReport";

const sku = (name: string, layers: SkuAgeing["layers"], cuft: number | null = 0.05): SkuAgeing => ({
  sku: name,
  onHand: layers.reduce((t, l) => t + l.units, 0),
  layers,
  oldestDate: layers[layers.length - 1]?.receivedDate ?? null,
  beyondHistory: 0,
  cuftPerUnit: cuft,
  dailyOutflow: 0,
  outflowSource: "none",
  forecast2027: null,
  checkpoints: [],
});

const skus = [
  sku("OLD", [{ receivedDate: "2025-05-30", units: 1000, region: "westCoast" }]),
  sku("MIX", [
    { receivedDate: "2026-09-04", units: 500, region: "westCoast" },
    { receivedDate: "2026-01-28", units: 300, region: "otherRegions" },
  ]),
  sku("NEW", [{ receivedDate: "2026-11-17", units: 200, region: "westCoast" }]),
];
const now = new Date("2027-01-01T08:30:00Z");
const input = { asOf: "2027-01-01", skus, historyFrom: "2025-01-05", receiptsComplete: true, origin: "http://localhost:3002", now };

describe("AWD monthly report", () => {
  it("measures at the tier start until it begins, then the 1st of each month", () => {
    expect(awdChargeDate(new Date("2027-01-01T08:30:00Z"))).toBe("2027-03-01");
    expect(awdChargeDate(new Date("2027-04-01T08:30:00Z"))).toBe("2027-04-01");
    expect(awdChargeDate(new Date("2027-04-09T08:30:00Z"))).toBe("2027-05-01");
  });

  it("counts units over 365 days on the date if none leave, priced at the aged-over-standard difference", () => {
    const l = awdSkuLine(skus[1], "2027-03-01", "2027-01-01");
    expect(l.agedOnDate).toBe(300); // received 2026-01-28: 397 days by Mar 1
    // 300 x 0.05 x (1.20 - 0.48) other regions
    expect(l.extraMonthly).toBe(10.8);
    expect(awdSkuLine(skus[2], "2027-03-01", "2027-01-01").agedOnDate).toBe(0);
  });

  it("buckets today's AWD stock by age", () => {
    expect(awdBuckets(skus, "2027-01-01")).toEqual({ upTo180: 700, d181to365: 300, over365: 1000 });
  });

  it("names the units and the extra in the subject, and lists only aged SKUs", () => {
    // OLD 1000 x 0.05 x 0.86 = 43 ; MIX 10.80
    expect(awdReportSubject(input)).toBe("AWD ageing, Jan 2027: 1,300 units over 365 days on Mar 1, 2027 · +$53.80/month");
    const html = awdReportHtml(input);
    expect(html).toContain("OLD");
    expect(html).not.toContain(">NEW<");
    expect(html).toContain("?view=awd-ageing");
    expect(awdReportCsv(input).trim().split("\r\n")).toHaveLength(4);
  });
});
