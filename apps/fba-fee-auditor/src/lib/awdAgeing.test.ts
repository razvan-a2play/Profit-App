import { describe, expect, it } from "vitest";
import { assessAwdAgeing, layersFor, regionOf, unitsBetween, AWD_RATES, type AwdReceipt } from "./awdAgeing";
import { SALES_FORECAST, SHEET_TOTALS_2027 } from "./salesForecast";

const r = (sku: string, date: string, units: number, state = "CA"): AwdReceipt => ({
  shipment_id: `STAR-${date}`,
  received_date: date,
  warehouse: "IUSP",
  state,
  sku,
  units,
});

describe("layersFor - FIFO dating of what is on hand", () => {
  const receipts = [r("A", "2025-04-03", 1000), r("A", "2026-05-01", 500), r("A", "2026-09-14", 300)];

  it("assigns the units on hand to the newest receipts first", () => {
    // 600 on hand: the 300 from Sept, then 300 of the 500 from May.
    const l = layersFor("A", 600, receipts);
    expect(l).toEqual([
      { receivedDate: "2026-09-14", units: 300, region: "westCoast" },
      { receivedDate: "2026-05-01", units: 300, region: "westCoast" },
    ]);
  });

  it("reaches back to old receipts only when the newer ones can't explain the stock", () => {
    const l = layersFor("A", 1200, receipts);
    expect(l[l.length - 1]).toEqual({ receivedDate: "2025-04-03", units: 400, region: "westCoast" });
  });

  it("reports stock beyond the receipt history instead of dropping it", () => {
    const l = layersFor("A", 2000, receipts);
    expect(l[l.length - 1]).toEqual({ receivedDate: null, units: 200, region: "westCoast" });
  });
});

describe("regionOf", () => {
  it("prices California at the West Coast rate and South Carolina at the rest", () => {
    expect(regionOf("CA")).toBe("westCoast");
    expect(regionOf("sc")).toBe("otherRegions");
    expect(regionOf("TX")).toBe("otherRegions");
  });
});

describe("assessAwdAgeing", () => {
  const base = {
    asOf: "2026-11-24",
    checkpoints: ["2027-03-01", "2027-06-01"],
    receipts: [r("OLD", "2025-04-03", 1000), r("NEW", "2026-09-14", 1000, "SC")],
    cuftPerUnit: { old: 0.1, new: 0.1 },
  };

  it("ages stock received more than 365 days before the checkpoint", () => {
    const rep = assessAwdAgeing({ ...base, onHand: { OLD: 1000, NEW: 1000 }, dailyOutflow: {} });
    const old = rep.skus.find((s) => s.sku === "OLD")!;
    const fresh = rep.skus.find((s) => s.sku === "NEW")!;
    // April 2025 stock is ~697 days old on 1 March 2027.
    expect(old.checkpoints[0].agedIfStill).toBe(1000);
    // September 2026 stock is not.
    expect(fresh.checkpoints[0].agedIfStill).toBe(0);
  });

  it("prices aged stock at the aged rate and reports the extra over standard", () => {
    const rep = assessAwdAgeing({ ...base, onHand: { OLD: 1000 }, dailyOutflow: {} });
    const c = rep.skus[0].checkpoints[0];
    // 1000 units x 0.1 cuft = 100 cuft, West Coast: $1.43 aged, $0.57 standard.
    expect(c.agedMonthlyCost).toBeCloseTo(100 * AWD_RATES.westCoast.aged, 2);
    expect(c.extraMonthlyCost).toBeCloseTo(100 * (AWD_RATES.westCoast.aged - AWD_RATES.westCoast.standard), 2);
  });

  it("lets stock that keeps moving out escape the aged tier", () => {
    // 10/day for 97 days to 1 March = 970 of the 1000 oldest units gone.
    const rep = assessAwdAgeing({ ...base, onHand: { OLD: 1000 }, dailyOutflow: { old: 10 } });
    const c = rep.skus[0].checkpoints[0];
    expect(c.agedIfStill).toBe(1000);
    expect(c.agedAtPace).toBe(30);
  });

  it("ages stock received just inside the window later, at the right checkpoint", () => {
    // Received 2026-05-01: under 365 days on 1 March 2027, over on 1 June 2027.
    const rep = assessAwdAgeing({
      ...base,
      receipts: [r("MID", "2026-05-01", 500)],
      onHand: { MID: 500 },
      cuftPerUnit: { mid: 0.1 },
      dailyOutflow: {},
    });
    const [mar, jun] = rep.skus[0].checkpoints;
    expect(mar.agedIfStill).toBe(0);
    expect(jun.agedIfStill).toBe(500);
  });

  it("names SKUs it can't price rather than pricing them at zero", () => {
    const rep = assessAwdAgeing({ ...base, onHand: { OLD: 10 }, cuftPerUnit: {}, dailyOutflow: {} });
    expect(rep.unpriced).toEqual(["OLD"]);
    expect(rep.skus[0].checkpoints[0].agedMonthlyCost).toBeNull();
  });
});

describe("sales forecast", () => {
  it("matches the planning sheet's 2027 Total for every SKU", () => {
    for (const [sku, total] of Object.entries(SHEET_TOTALS_2027)) {
      const fc = SALES_FORECAST[sku.toLowerCase()];
      const sum = Object.entries(fc).filter(([m]) => m.startsWith("2027-")).reduce((a, [, v]) => a + v, 0);
      expect(sum, sku).toBe(total);
    }
  });

  it("spreads a month's units over its days", () => {
    const fc = { "2026-11": 300, "2026-12": 310 };
    // 24 Nov -> 1 Dec is 7 of November's 30 days; all of December is 310.
    expect(unitsBetween(fc, 0, "2026-11-24", "2026-12-01")).toBeCloseTo(70, 5);
    expect(unitsBetween(fc, 0, "2026-11-24", "2027-01-01")).toBeCloseTo(380, 5);
  });

  it("drains AWD by the forecast instead of the flat pace, and says how long the aged units take", () => {
    const rep = assessAwdAgeing({
      asOf: "2026-11-24",
      checkpoints: ["2027-03-01"],
      receipts: [r("OLD", "2025-04-03", 1000)],
      onHand: { OLD: 1000 },
      cuftPerUnit: { old: 0.1 },
      dailyOutflow: { old: 100 }, // ignored: the forecast wins
      forecast: { old: { "2026-11": 0, "2026-12": 0, "2027-01": 0, "2027-02": 0, "2027-03": 500, "2027-04": 500 } },
    });
    const s = rep.skus[0];
    expect(s.outflowSource).toBe("forecast");
    const c = s.checkpoints[0];
    expect(c.agedAtPace).toBe(1000); // nothing forecast to sell before March
    expect(c.clearsInMonths).toBe(2);
    // Month 1: avg 750 aged left, month 2: avg 250 -> 1000 unit-months x extra per unit.
    const perUnit = (100 * (AWD_RATES.westCoast.aged - AWD_RATES.westCoast.standard)) / 1000;
    expect(c.extraUntilCleared).toBeCloseTo(1000 * perUnit, 2);
  });

  it("reports never-clears as null rather than a made-up date", () => {
    const rep = assessAwdAgeing({
      asOf: "2026-11-24",
      checkpoints: ["2027-03-01"],
      receipts: [r("OLD", "2025-04-03", 1000)],
      onHand: { OLD: 1000 },
      cuftPerUnit: { old: 0.1 },
      dailyOutflow: {},
    });
    expect(rep.skus[0].checkpoints[0].clearsInMonths).toBeNull();
    expect(rep.skus[0].outflowSource).toBe("none");
  });
});
