import { describe, expect, it } from "vitest";
import { auditPricingAt, correctFulfilmentFee, type RealMeasurement } from "@platform/calc";
import { auditChargedFees, pricingsInMonth, type ChargedMonth } from "./chargedFees";

const IN = 2.54;
const box: RealMeasurement = {
  sku: "BOX",
  lengthCm: 10 * IN,
  widthCm: 8 * IN,
  heightCm: 3 * IN,
  weightKg: 1.2 * 0.453592,
};
const june = auditPricingAt(new Date("2026-06-15T12:00:00Z"));
const correct = correctFulfilmentFee(box, 20, june).fee;

const month = (m: string, units: number, perUnit: number, price = 20): ChargedMonth => ({
  month: m,
  bySku: {
    BOX: {
      units_sold: units,
      units_refunded: 0,
      sales: price * units,
      refunds: 0,
      fees: { FBAPerUnitFulfillmentFee: perUnit * units },
    },
  },
});
const all = () => true;

describe("pricingsInMonth", () => {
  it("has one pricing in an ordinary month and two where the rates change mid-month", () => {
    expect(pricingsInMonth("2026-06")).toHaveLength(1);
    expect(pricingsInMonth("2026-10").map((p) => p.peakSeason)).toEqual([false, true]);
    expect(pricingsInMonth("2027-01").map((p) => p.scheduleId)).toEqual(["us-2026", "us-2027"]);
  });
});

describe("auditChargedFees", () => {
  it("matches when Amazon charged the correct fee", () => {
    const r = auditChargedFees([month("2026-06", 500, correct)], [box], all);
    expect(r.skus[0].months[0].kind).toBe("match");
    expect(r.totalOver).toBe(0);
  });

  it("flags a month charged well above the correct fee as a spike, in dollars", () => {
    const r = auditChargedFees([month("2026-06", 400, correct + 0.72)], [box], all);
    const row = r.skus[0].months[0];
    expect(row.kind).toBe("spike");
    expect(row.overPerUnit).toBeCloseTo(0.72, 2);
    expect(r.totalSpikes).toBeCloseTo(288, 0);
  });

  it("calls a few cents over drift, not a spike", () => {
    const r = auditChargedFees([month("2026-06", 9000, correct + 0.03)], [box], all);
    expect(r.skus[0].months[0].kind).toBe("drift");
    expect(r.totalSpikes).toBe(0);
  });

  it("judges a month that straddles the peak start against the dearer rate", () => {
    // October: some orders at peak rates. Charging the peak fee all month is
    // not an overcharge.
    const peak = correctFulfilmentFee(box, 20, auditPricingAt(new Date("2026-10-20T12:00:00Z"))).fee;
    const r = auditChargedFees([month("2026-10", 300, peak)], [box], all);
    expect(r.skus[0].months[0].kind).not.toBe("spike");
    expect(r.skus[0].months[0].overPerUnit).toBe(0);
  });

  it("doesn't count months before SIPP certification as a missing discount", () => {
    const certified = { ...box, sippCertified: true };
    const full = correctFulfilmentFee({ ...box, sippCertified: undefined }, 20, june).fee;
    const r = auditChargedFees([month("2026-06", 300, full)], [certified], all, { box: "2026-09-01" });
    expect(r.skus[0].months[0].overPerUnit).toBe(0);
  });

  it("names SKUs with fees but no box measurement instead of skipping them silently", () => {
    const r = auditChargedFees([month("2026-06", 10, 5)], [], all);
    expect(r.unmeasured).toEqual(["BOX"]);
    expect(r.skus).toHaveLength(0);
  });
});
